// Synthetic local PostgreSQL fixture. No hosted database or outbound calls.
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

if (!process.env.S52_PGLITE_MODULE) throw new Error('Set S52_PGLITE_MODULE to an out-of-tree PGlite installation.');
const { PGlite } = await import(pathToFileURL(process.env.S52_PGLITE_MODULE).href);
const db = await PGlite.create();
try {
  const id = n => '10000000-0000-4000-8000-' + String(n).padStart(12,'0');
  const org = id(1), other = id(2), sales = id(3), peer = id(4), row = id(5), crm = id(6);
  await db.exec(`
    create role authenticated; create role anon; create role service_role bypassrls;
    create table public.lead_intake_staging (
      id uuid primary key, organization_id uuid, source_provider text, setu_assigned_user_id uuid,
      qualified_lead_id uuid, bad_inquiry_at timestamptz, sales_queue_suppressed boolean, intake_status text
    );
    create table public.leads (id uuid primary key, organization_id uuid);
    create table public.lead_intake_messages (
      id uuid primary key default gen_random_uuid(), organization_id uuid, intake_id uuid, provider text,
      external_message_id text,event_type text,direction text,actor_type text,actor_name text,
      message_type text,message_text text,message_payload jsonb,sent_at timestamptz,status text,updated_at timestamptz
    );
    create table public.lead_activities (
      organization_id uuid, lead_id uuid, actor_user_id uuid, kind text,message text check(message <> 'Force linked-note failure'), occurred_at timestamptz
    );
    grant select,update,insert on all tables in schema public to service_role;
  `);
  await db.query("insert into public.lead_intake_staging values ($1,$2,'indiamart',$3,null,null,false,'reviewing')",[row,org,sales]);
  await db.query('insert into public.leads values ($1,$2)',[crm,org]);
  const migration = name => readFileSync(new URL('../../supabase/'+name+'/20261205101018_s52_inbound_internal_actions.sql',import.meta.url),'utf8');
  await db.exec(migration('migrations'));
  const handle = async (action, body, actor=sales, organization=org, manager=false) =>
    (await db.query('select public.record_stark_inbound_internal_action($1,$2,$3,$4,$5,$6,$7) id',
      [organization,row,actor,'Fictional Sales',action,body,manager])).rows[0].id;
  await db.exec('set role authenticated');
  await assert.rejects(handle('note','Forbidden direct call'), e=>e.code==='42501');
  await db.exec('set role service_role');
  await assert.rejects(handle('note','Not assigned',peer),e=>e.code==='42501');
  await assert.rejects(handle('review','Outside organization',sales,other,true),e=>e.code==='P0002');
  await assert.rejects(handle('review','No active review reason'.repeat(100)),e=>e.code==='22023');
  assert.ok(await handle('review','Read the fixture before replying'));
  assert.equal((await db.query('select action_review_reason as reason from public.lead_intake_staging')).rows[0].reason,'Read the fixture before replying');
  assert.ok(await handle('clear_review','',peer,org,true));
  assert.equal(await handle('clear_review',''),null);
  await db.query("update public.lead_intake_staging set qualified_lead_id=$1,intake_status='qualified'",[crm]);
  await assert.rejects(handle('review','Converted inquiries cannot re-enter review'),e=>e.code==='22023');
  await assert.rejects(handle('note','Force linked-note failure'),e=>e.code==='23514');
  assert.equal((await db.query("select count(*)::int n from public.lead_intake_messages where event_type='internal_note'")).rows[0].n,0);
  assert.ok(await handle('note','Internal CRM note'));
  assert.deepEqual((await db.query('select event_type from public.lead_intake_messages order by message_type')).rows.map(r=>r.event_type),
    ['internal_note','inbound_manual_review','inbound_manual_review_cleared']);
  assert.deepEqual((await db.query('select message from public.lead_activities')).rows,[{message:'Internal CRM note'}]);
  await db.exec('reset role');
  await db.exec(migration('rollbacks'));
  assert.equal((await db.query('select count(*)::int n from public.lead_intake_messages')).rows[0].n,3);
  await assert.rejects(handle('note','Function removed'),e=>e.code==='42883');
  console.log('PASS service-only permissions, assigned/manager access, cross-tenant denial, durable review and clear, audit-preserving rollback, and linked CRM notes.');
} finally { await db.close(); }
