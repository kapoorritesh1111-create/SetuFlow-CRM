// Ephemeral PostgreSQL/RLS fixture only. Run from repo root:
// S52_PGLITE_MODULE=/tmp/s52-savedviews/node_modules/@electric-sql/pglite/dist/index.js node tests/packaging/s52-packaging-saved-views-rls.mjs
import { pathToFileURL } from 'node:url';
if (!process.env.S52_PGLITE_MODULE) throw new Error('Set S52_PGLITE_MODULE to an out-of-tree PGlite installation.');
const { PGlite } = await import(pathToFileURL(process.env.S52_PGLITE_MODULE).href);
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = await PGlite.create();
const ids = { a: '10000000-0000-0000-0000-000000000001', b: '10000000-0000-0000-0000-000000000002',
  alice: '20000000-0000-0000-0000-000000000001', bob: '20000000-0000-0000-0000-000000000002',
  support: '20000000-0000-0000-0000-000000000003', analyst: '20000000-0000-0000-0000-000000000004',
  outsider: '20000000-0000-0000-0000-000000000005', memberInactive: '20000000-0000-0000-0000-000000000006' };
const q = s => "'" + s + "'::uuid";
await db.exec(`
  create role authenticated; create role anon; create role service_role bypassrls;
  create schema auth; grant usage on schema auth to public;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid stable language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  create table public.organizations (id uuid primary key);
  create table public.organization_members (id uuid primary key, organization_id uuid not null, user_id uuid not null, is_active boolean, is_internal_support boolean);
  create table public.roles (id uuid primary key, organization_id uuid, name text not null);
  create table public.user_roles (organization_member_id uuid, role_id uuid);
  create table public.client_entitlement_profiles (organization_id uuid, vertical_key text, trial_template_key text);
  create table public.org_module_grants (organization_id uuid, module_key text, enabled boolean);
  grant usage on schema public to authenticated, anon;
  grant select on public.organization_members, public.roles, public.user_roles, public.client_entitlement_profiles, public.org_module_grants to authenticated;
  alter table public.organization_members enable row level security;
  create policy read_self on public.organization_members for select to authenticated using (user_id = auth.uid());
  alter table public.user_roles enable row level security;
  create policy role_self on public.user_roles for select to authenticated using (organization_member_id in (select id from public.organization_members));
  insert into auth.users values ${Object.values(ids).slice(2).map(value => '(' + q(value) + ')').join(',')};
  insert into public.organizations values (${q(ids.a)}),(${q(ids.b)});
  insert into public.organization_members values
  ('30000000-0000-0000-0000-000000000001',${q(ids.a)},${q(ids.alice)},true,false),
  ('30000000-0000-0000-0000-000000000002',${q(ids.a)},${q(ids.bob)},true,false),
  ('30000000-0000-0000-0000-000000000003',${q(ids.a)},${q(ids.support)},true,true),
  ('30000000-0000-0000-0000-000000000004',${q(ids.a)},${q(ids.analyst)},true,false),
  ('30000000-0000-0000-0000-000000000005',${q(ids.b)},${q(ids.outsider)},true,false),
  ('30000000-0000-0000-0000-000000000006',${q(ids.a)},${q(ids.memberInactive)},false,true);
  insert into public.roles values
    ('40000000-0000-0000-0000-000000000001',null,'owner'),
    ('40000000-0000-0000-0000-000000000002',${q(ids.a)},'admin'),
    ('40000000-0000-0000-0000-000000000003',${q(ids.a)},'manager');
  insert into public.user_roles values
    ('30000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001'),
    ('30000000-0000-0000-0000-000000000002','40000000-0000-0000-0000-000000000002'),
    ('30000000-0000-0000-0000-000000000004','40000000-0000-0000-0000-000000000003'),
    ('30000000-0000-0000-0000-000000000005','40000000-0000-0000-0000-000000000001'),
    ('30000000-0000-0000-0000-000000000006','40000000-0000-0000-0000-000000000001');
  insert into public.client_entitlement_profiles values
    (${q(ids.a)},'packaging',null),(${q(ids.b)},'packaging',null);
  insert into public.org_module_grants values
    (${q(ids.a)},'analytics',true),(${q(ids.a)},'full_crm',true),(${q(ids.a)},'orders_compliance',false),
    (${q(ids.b)},'analytics',true),(${q(ids.b)},'full_crm',true);
`);
const migration = '20261205065415_s52_pbi_014_packaging_saved_views.sql';
await db.exec(readFileSync('supabase/migrations/' + migration, 'utf8'));
const filterMigration = '20261205144936_s52_packaging_saved_view_safe_filters.sql';
await db.exec(readFileSync('supabase/migrations/' + filterMigration, 'utf8'));
let currentUser = null;
const use = async user => { currentUser = user; await db.exec('reset role;'); await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]); await db.exec('set role authenticated'); };
const list = () => db.query('select id, label_key, visibility from public.packaging_report_saved_views order by label_key,id');
const put = (org, label, visibility, section=null, period='rolling_7', start=null, end=null, owner=visibility==='private' ? currentUser : null) => db.query(
  "insert into public.packaging_report_saved_views(organization_id,label_key,visibility,route,period_key,comparison_key,section_key,custom_start,custom_end,owner_user_id) values ($1,$2,$3,'/reports',$5,'wow',$4,$6,$7,$8) returning id",
  [org,label,visibility,section,period,start,end,owner]);
await use(ids.alice);
const a = (await put(ids.a,'weekly_review','private')).rows[0].id;
const putFiltered = (org, provider, status) => db.query(
  "insert into public.packaging_report_saved_views(organization_id,label_key,visibility,route,period_key,comparison_key,provider_key,report_status_key) values($1,'weekly_review','organization','/reports','rolling_7','wow',$2,$3) returning id", [org,provider,status]);
await assert.rejects(putFiltered(ids.a,'bad-provider','inquiry:new'),error=>error.code==='23514');
await assert.rejects(putFiltered(ids.a,'indiamart','crm:fictional'),error=>error.code==='23514');
await assert.rejects(putFiltered(ids.b,'indiamart','inquiry:qualified'),error=>error.code==='42501');
const shared = (await putFiltered(ids.a,'indiamart','inquiry:qualified')).rows[0].id;
assert.equal((await list()).rows.length,2);
await assert.rejects(put(ids.a,'weekly_review','organization'), error => error.code === '23505');
await assert.rejects(put(ids.a,'operations','organization','operations'), error => error.code === '42501');
await assert.rejects(put(ids.b,'pipeline','private'), error => error.code === '42501');
await assert.rejects(put(ids.a,'pipeline','private',null,'rolling_7',null,null,ids.bob), error => error.code === '42501');
await assert.rejects(put(ids.a,'person@example.test','private'), error => error.code === '23514');
await assert.rejects(put(ids.a,'monthly_review','private',null,'custom','2024-02-01',null), error => error.code === '23514');
await assert.rejects(db.query('select owner_user_id from public.packaging_report_saved_views'), error => error.code === '42501');
await assert.rejects(db.query("update public.packaging_report_saved_views set visibility='organization' where id=$1",[a]), error=>error.code==='42501');
await use(ids.bob);
assert.deepEqual((await list()).rows.map(x=>x.id), [shared]);
assert.deepEqual((await db.query('select provider_key,report_status_key from public.packaging_report_saved_views')).rows,
  [{provider_key:'indiamart',report_status_key:'inquiry:qualified'}]);
assert.equal((await db.query('delete from public.packaging_report_saved_views where id=$1 returning id',[a])).rows.length, 0);
assert.equal((await db.query('delete from public.packaging_report_saved_views where id=$1 returning id',[shared])).rows.length, 1);
await use(ids.support);
assert.equal((await list()).rows.length, 0);
await put(ids.a,'monthly_review','private',null,'custom','2024-02-28','2024-02-29');
assert.equal((await list()).rows.length, 1);
await assert.rejects(put(ids.a,'inbound','organization'), error => error.code === '42501');
await assert.rejects(put(ids.a,'inbound','private','evidence'), error => error.code === '42501');
await use(ids.outsider); assert.equal((await list()).rows.length, 0);
await use(ids.analyst); assert.equal((await list()).rows.length, 0);
await use(ids.memberInactive); assert.equal((await list()).rows.length, 0);
await db.exec("reset role; set role anon");
await assert.rejects(list(), error=>error.code==='42501');
await db.exec("reset role; set role service_role");
await assert.rejects(list(), error=>error.code==='42501');
await use(ids.alice);
const surviving = (await put(ids.a,'pipeline','organization')).rows[0].id;
await db.exec(`reset role; delete from auth.users where id=${q(ids.alice)};`);
await use(ids.bob); assert.deepEqual((await list()).rows.map(row => row.id), [surviving]);
await db.exec(`reset role; update org_module_grants set enabled=false where organization_id=${q(ids.a)} and module_key='analytics';`);
await use(ids.bob); assert.equal((await list()).rows.length,0);
await db.exec("reset role");
await db.exec(readFileSync('supabase/rollbacks/' + filterMigration, 'utf8'));
await assert.rejects(db.exec(readFileSync('supabase/rollbacks/' + migration, 'utf8')), /Cannot roll back packaging saved views while saved data exists/);
await db.exec("rollback; delete from public.packaging_report_saved_views");
await db.exec(readFileSync('supabase/rollbacks/' + migration, 'utf8'));
console.log('Ephemeral PostgreSQL passed: migration, owner/private/shared, cross-org/assigned/revoked access, PII/date constraints, duplicate labels, grants and non-destructive rollback.');
await db.close();
