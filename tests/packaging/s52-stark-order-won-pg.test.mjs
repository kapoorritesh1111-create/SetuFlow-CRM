import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const modulePath = process.env.S52_PGLITE_MODULE;
const migration = '20261208082629_s52_stark_order_lead_won.sql';
const org = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const other = '3327b9a7-aadb-44b0-9793-30c4045d3c92';
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const actor = id(1), pipeline = id(2), open = id(3), won = id(4), lost = id(5), otherPipeline = id(6), otherOpen = id(7), otherWon = id(8);
const orderTime = '2026-10-15T10:18:04.507Z';
const priorTime = '2026-10-01T10:00:00.000Z';
const manualTime = '2026-10-21T06:23:04.365Z';

test('Stark order conversion is an atomic, scope-bound CRM win and historical evidence is not duplicated', { skip: !modulePath }, async () => {
  const { PGlite } = await import(modulePath);
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
      create table public.organization_members(organization_id uuid, user_id uuid);
      create table public.pipelines(id uuid primary key, organization_id uuid, lead_type text);
      create table public.pipeline_stages(id uuid primary key, pipeline_id uuid, is_closed boolean, is_won boolean, is_lost boolean);
      create table public.leads(id uuid primary key, organization_id uuid, lead_type text, pipeline_id uuid, stage_id uuid, created_at timestamptz);
      create table public.lead_stage_history(organization_id uuid, lead_id uuid, from_stage_id uuid, to_stage_id uuid, changed_at timestamptz, changed_by uuid, note text);
      create table public.quotes(id uuid primary key, organization_id uuid, lead_id uuid, accepted_version_id uuid, status text);
      create table public.contracts(id uuid primary key, organization_id uuid, lead_id uuid, quote_id uuid, accepted_quote_version_id uuid, status text, commercial_handoff_at timestamptz);
      create table public.orders(id uuid primary key, organization_id uuid, lead_id uuid, source_quote_id uuid, source_quote_version_id uuid, legacy_contract_id uuid,
        status text, order_lifecycle_status text, cancelled_at timestamptz, created_at timestamptz, created_by uuid);
    `);
    await db.query('insert into organization_members values($1,$3),($2,$3)', [org, other, actor]);
    await db.query("insert into pipelines values($1,$2,'buyer'),($3,$4,'buyer')",[pipeline,org,otherPipeline,other]);
    await db.query('insert into pipeline_stages values($1,$4,false,false,false),($2,$4,true,true,false),($3,$4,true,false,true),($5,$7,false,false,false),($6,$7,true,true,false)',[open,won,lost,pipeline,otherOpen,otherWon,otherPipeline]);
    const oid = n => id(n*100+3);
    async function seed(n, options={}) {
      const { tenant=org, stage=tenant===org?open:otherOpen, status='active', quoteStatus='accepted', badLineage=false, cancelled=false } = options;
      const lead=id(n*100), quote=id(n*100+1), contract=id(n*100+2), order=oid(n), revision=id(n*100+4), otherRevision=id(n*100+5);
      await db.query("insert into leads values($1,$2,'buyer',$3,$4,$5)",[lead,tenant,tenant===org?pipeline:otherPipeline,stage,priorTime]);
      await db.query('insert into quotes values($1,$2,$3,$4,$5)',[quote,tenant,lead,revision,quoteStatus]);
      await db.query("insert into contracts values($1,$2,$3,$4,$5,'signed',$6)",[contract,tenant,lead,quote,revision,orderTime]);
      await db.query("insert into orders values($1,$2,$3,$4,$5,$6,$7,'order_created',$8,$9,$10)",[order,tenant,lead,quote,badLineage?otherRevision:revision,contract,status,cancelled?orderTime:null,orderTime,actor]);
      return lead;
    }
    const stage = async lead => (await db.query('select stage_id from leads where id=$1',[lead])).rows[0].stage_id;
    const history = async lead => (await db.query('select * from lead_stage_history where lead_id=$1 order by changed_at',[lead])).rows;
    const oldWon = await seed(10,{stage:won});
    await db.query("insert into lead_stage_history values($1,$2,$3,$4,$5,$6,'Existing manual win')",[org,oldWon,open,won,manualTime,actor]);
    const oldOpen = await seed(11), oldLost = await seed(12,{stage:lost}), otherLead = await seed(13,{tenant:other});
    const historicalDraft = await seed(14,{status:'draft'});
    await db.exec(readFileSync('supabase/migrations/'+migration,'utf8'));
    assert.equal(await stage(oldOpen), won);
    assert.equal(new Date((await history(oldOpen))[0].changed_at).toISOString(),orderTime);
    assert.equal((await history(oldWon)).length,1);
    assert.equal(new Date((await history(oldWon))[0].changed_at).toISOString(),manualTime);
    assert.equal(await stage(oldLost),lost);
    assert.equal(await stage(otherLead),otherOpen);
    assert.equal(await stage(historicalDraft),open);

    const active = await seed(15);
    assert.equal(await stage(active),won);
    assert.equal((await history(active)).length,1);
    const draft = await seed(16,{status:'draft'});
    assert.equal(await stage(draft),open);
    await db.query("update orders set status='active' where id=$1",[oid(16)]);
    assert.equal(await stage(draft),won);
    await db.query("update orders set status='completed' where id=$1",[oid(16)]);
    assert.equal((await history(draft)).length,1);
    const wrongQuote = await seed(17,{quoteStatus:'sent'});
    const wrongRevision = await seed(18,{badLineage:true});
    const cancelled = await seed(19,{cancelled:true});
    assert.deepEqual(await Promise.all([wrongQuote,wrongRevision,cancelled].map(stage)),[open,open,open]);
    const negated = await seed(20,{status:'draft'});
    await db.exec('begin');
    await db.query("update orders set status='active' where id=$1",[oid(20)]);
    await db.query("update orders set status='cancelled',cancelled_at=now() where id=$1",[oid(20)]);
    await db.exec('commit');
    assert.equal(await stage(negated),open);
    const reverted = await seed(21,{status:'draft'});
    await db.exec('begin');
    await db.query("update orders set status='active' where id=$1",[oid(21)]);
    await db.exec('set constraints all immediate');
    assert.equal(await stage(reverted),won);
    await db.exec('rollback');
    assert.equal(await stage(reverted),open);
    assert.equal((await history(reverted)).length,0);

    const { rows } = await db.query("select has_function_privilege('authenticated','public.stark_record_order_lead_win(uuid,boolean)','execute') as authenticated, has_function_privilege('anon','public.stark_record_order_lead_win(uuid,boolean)','execute') as anon");
    assert.deepEqual(rows[0],{authenticated:false,anon:false});
    await db.exec(readFileSync('supabase/rollbacks/'+migration,'utf8'));
    assert.equal(await stage(await seed(22)),open);
    assert.equal((await history(active)).length,1);
  } finally { await db.close(); }
});
