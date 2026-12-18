import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const pglite = process.env.S52_PGLITE_MODULE;
const org = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const other = 'b97913cb-3b95-4247-8ced-ffdc0d392d2b';
const lead = '90bd199e-c952-488f-96d1-20ee79fc70ed';
const rep = 'bb3a58d8-7320-4363-b1f1-fd49c6dd2386';
const support = 'bb3a58d8-7320-4363-b1f1-fd49c6dd238a';
const request = 'c9b2ce75-aee9-4b4e-9db7-c8ef672ec3ea';
const secondRequest = 'c9b2ce75-aee9-4b4e-9db7-c8ef672ec3eb';
const payload = {
  name: 'Synthetic proof fixture', designOptions: 2, samplesPerOption: 4,
  paymentTerms: 'On written confirmation', leadTime: 'Two days', dispatch: 'Courier',
  poTerms: 'PO required', validityDays: 10,
  rows: [
    { kind: 'proof_a2', product: 'A2 proof', unit: 'sheet', detail: 'Proof artwork', quantity: 2, ratePaise: 1000, gstBasisPoints: 1800 },
    { kind: 'mockup', product: 'Mock-up making', unit: 'pc', detail: 'Billed copies', quantity: 9, ratePaise: 250, gstBasisPoints: 1800 },
    { kind: 'courier', product: 'Courier', unit: 'shipment', detail: '', quantity: 1, ratePaise: 570, gstBasisPoints: 0 },
  ],
};
const fixture = `
create role anon; create role authenticated; create role service_role;
create table organization_members (id uuid primary key default gen_random_uuid(), organization_id uuid not null,
  user_id uuid not null, is_active boolean not null, is_internal_support boolean not null default false);
create table roles (id uuid primary key default gen_random_uuid(), name text not null);
create table user_roles (organization_member_id uuid not null, role_id uuid not null);
create table leads (id uuid primary key, organization_id uuid not null, lead_type text,
  company_name text, notes text);
create table quotes (id uuid primary key default gen_random_uuid(), organization_id uuid not null, lead_id uuid not null,
  created_by uuid not null, status text not null, currency text not null, display_currency text not null,
  pricing_basis text not null, source_type text not null, quote_creation_request_key text not null,
  valid_until date, approval_required boolean, notes text, industry_metadata jsonb,
  current_version_id uuid, sent_version_id uuid, accepted_version_id uuid, unique(organization_id,quote_creation_request_key));
create table quote_versions (id uuid primary key default gen_random_uuid(), quote_id uuid not null references quotes(id),
  version_no int not null, status text not null, pricing_basis text not null, display_currency text not null,
  created_by uuid not null, valid_until date, internal_notes text, customer_message text, total_line_count integer);
create table quote_line_items (id uuid primary key default gen_random_uuid(), quote_id uuid not null references quotes(id),
  line_type text not null, input_snapshot_json jsonb, pricing_breakdown_json jsonb, quantity numeric not null,
  unit_price numeric not null, currency text not null, catalog_price_amount numeric, catalog_price_currency text,
  notes text, is_price_overridden boolean);
create table quote_version_line_items (
  quote_version_id uuid not null references quote_versions(id), line_type text not null, sku_code text not null,
  product_name text not null, category_type text not null, pack_label text, basis_applied text not null, pricing_mode text not null,
  moq numeric, final_unit_price numeric, final_case_price numeric, display_currency text not null,
  is_overridden boolean, line_notes text, sort_order int, calculation_meta jsonb, catalog_price_snapshot jsonb);
create table stark_quote_issuances (quote_id uuid not null references quotes(id), organization_id uuid not null);
create table lead_activities (organization_id uuid, lead_id uuid, actor_user_id uuid, kind text, message text);
create table audit_logs (organization_id uuid, actor_user_id uuid, entity_type text, entity_id uuid, action text, payload jsonb);
grant usage on schema public to authenticated,service_role;
grant select,insert,update,delete on all tables in schema public to service_role;
`;
const rpc = 'select public.app_s52_stark_create_proof_draft_tx($1,$2,$3,$4,$5) as id';

test('executes the proof draft migration in an isolated local PostgreSQL engine', {skip:!pglite}, async () => {
  const { PGlite } = await import(pathToFileURL(pglite).href);
  const db = new PGlite();
  try {
    await db.exec(fixture);
    await db.exec(readFileSync('supabase/migrations/20261218131500_s52_stark_proof_estimate_drafts.sql','utf8'));
    await db.query("insert into roles(name) values ('field_sales')");
    await db.query('insert into organization_members(organization_id,user_id,is_active,is_internal_support) values($1,$2,true,false),($1,$3,true,true)',[org,rep,support]);
    await db.query('insert into user_roles select m.id,r.id from organization_members m cross join roles r');
    await db.query("insert into leads values($1,$2,'buyer','Synthetic buyer',null)",[lead,org]);

    const grants = await db.query(`select has_function_privilege('authenticated','public.app_s52_stark_create_proof_draft_tx(uuid,uuid,uuid,uuid,jsonb)','EXECUTE') as auth,
      has_function_privilege('service_role','public.app_s52_stark_create_proof_draft_tx(uuid,uuid,uuid,uuid,jsonb)','EXECUTE') as service`);
    assert.deepEqual(grants.rows,[{auth:false,service:true}]);

    await db.exec('set role service_role');
    await assert.rejects(db.query(rpc,[other,lead,rep,request,payload]),/Stark sales or owner role required/);
    await assert.rejects(db.query(rpc,[org,lead,support,request,payload]),/Stark sales or owner role required/);
    const first = (await db.query(rpc,[org,lead,rep,request,payload])).rows[0].id;
    assert.equal((await db.query(rpc,[org,lead,rep,request,payload])).rows[0].id,first);
    await assert.rejects(db.query(rpc,[org,lead,rep,request,{...payload,name:'Changed after retry'}]),/Draft already saved/);

    const state = (await db.query(`select q.status, q.industry_metadata->>'estimate_kind' as kind,
      v.total_line_count, v.customer_message from quotes q join quote_versions v on v.id=q.current_version_id where q.id=$1`,[first])).rows[0];
    assert.equal(state.status,'draft');
    assert.equal(state.kind,'stark_proof_estimate');
    assert.equal(state.total_line_count,3);
    assert.match(state.customer_message,/Payment terms: On written confirmation[\s\S]*PO required/);
    const lines = (await db.query(`select l.quantity::integer as quantity,
      l.input_snapshot_json->>'service_unit' as unit, (l.pricing_breakdown_json->'selling_price'->>'gst')::numeric(9,2)::text as gst
      from quote_line_items l join quote_version_line_items v on v.calculation_meta->>'source_quote_line_id'=l.id::text
      where l.quote_id=$1 order by v.sort_order`,[first])).rows;
    assert.deepEqual(lines,[
      {quantity:2,unit:'sheet',gst:'3.60'},{quantity:9,unit:'pc',gst:'4.05'},{quantity:1,unit:'shipment',gst:'0.00'},
    ]);

    const bad = {...payload,rows:[payload.rows[0],{...payload.rows[1],ratePaise:0}]};
    await assert.rejects(db.query(rpc,[org,lead,rep,secondRequest,bad]),/Invalid proofing service/);
    assert.equal((await db.query('select count(*)::integer as n from quotes')).rows[0].n,1);
    assert.equal((await db.query('select count(*)::integer as n from quote_line_items')).rows[0].n,3);
    assert.equal((await db.query('select count(*)::integer as n from audit_logs')).rows[0].n,1);
    assert.equal((await db.query('select count(*)::integer as n from lead_activities')).rows[0].n,1);

    await assert.rejects(db.query("update quotes set status='sent' where id=$1",[first]),/production-order handoff is disabled/);
    await assert.rejects(db.query("update quotes set industry_metadata='{}' where id=$1",[first]),/production-order handoff is disabled/);
    await assert.rejects(db.query('insert into stark_quote_issuances values($1,$2)',[first,org]),/customer packages are not enabled/);
    await db.query(`insert into quotes(organization_id,lead_id,created_by,status,currency,display_currency,pricing_basis,source_type,
      quote_creation_request_key,industry_metadata) values ($1,$2,$3,'draft','INR','INR','ex_factory','lead','unrelated-packaging','{}')`,[org,lead,rep]);
    await db.query("update quotes set status='sent' where quote_creation_request_key='unrelated-packaging'");
  } finally { await db.close(); }
});
