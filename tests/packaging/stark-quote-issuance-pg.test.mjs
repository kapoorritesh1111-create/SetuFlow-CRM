import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const modulePath = process.env.S52_PGLITE_MODULE;
test('Postgres persists one exact quote PDF and approves or rejects its pinned commercial snapshot atomically', { skip: !modulePath }, async () => {
  const { PGlite } = await import(modulePath);
  const db = new PGlite();
  try {
  const org = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
  const actor = '00000000-0000-0000-0000-000000000001';
  const lead = '00000000-0000-0000-0000-000000000002';
  const path = 'supabase/migrations/20261207094000_s52_stark_quote_issuance_artifacts.sql';
  const rollback = 'supabase/rollbacks/20261207094000_s52_stark_quote_issuance_artifacts.sql';
  await db.exec(readFileSync('tests/packaging/fixtures/stark-quote-issuance-schema.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20260607204500_s24_quote_accept_rpc_auth_and_handoff_fix.sql','utf8'));
  // The 092 definition predates the alias/sent_version_id patch applied to the live DB
  // and described (not recopied as complete body) in mitigation patches 153 / 157.
  const sendSql = readFileSync('mitigation/supabase/sql/092_send_quote_version_with_fanout_tx.sql','utf8')
    .replace('update public.quote_versions\n  set status = \'superseded\'','update public.quote_versions qv\n  set status = \'superseded\'')
    .replace('where quote_id = v_quote_id\n    and id <> p_quote_version_id\n    and status in', 'where qv.quote_id = v_quote_id\n    and qv.id <> p_quote_version_id\n    and qv.status in')
    .replace('set current_version_id = p_quote_version_id,','set current_version_id = p_quote_version_id,\n      sent_version_id = p_quote_version_id,');
  await db.exec(sendSql);
  const versionLock = readFileSync('supabase/migrations/20260624170500_s37_task_002_quote_version_integrity.sql','utf8').split('create or replace function public.app_prevent_locked_quote_version_mutation()')[1].split('create or replace function public.app_supersede_prior_quote_versions_on_send()')[0];
  await db.exec("create function public.app_quote_version_is_immutable(text) returns boolean language sql immutable as $$ select lower(coalesce($1,'')) in ('sent','approved','accepted','rejected','expired') $$");
  await db.exec('create or replace function public.app_prevent_locked_quote_version_mutation()'+versionLock);
  await db.exec('create trigger trg_prevent_locked_quote_version_mutation before update or delete on public.quote_versions for each row execute function public.app_prevent_locked_quote_version_mutation()');

  const previousOrderSeed = readFileSync(rollback,'utf8').split('CREATE OR REPLACE FUNCTION public.app_seed_order_lines_from_contract_lines()')[1].split('drop table public.stark_quote_issued_transitions;')[0];
  await db.exec('CREATE OR REPLACE FUNCTION public.app_seed_order_lines_from_contract_lines()'+previousOrderSeed);
  await db.exec('create trigger trg_seed_order_lines_from_contract_lines after insert or update of legacy_contract_id on public.orders for each row execute function public.app_seed_order_lines_from_contract_lines()');
  await db.exec(readFileSync(path,'utf8'));
  await db.exec(readFileSync(rollback,'utf8'));
  await db.exec(readFileSync(path,'utf8'));
  await db.query('insert into organizations values ($1)',[org]);
  await db.query('insert into organization_members values ($1,$2,true)',[org,actor]);
  const pipeline = '00000000-0000-0000-0000-000000000020';
  const openStage = '00000000-0000-0000-0000-000000000021';
  const wonStage = '00000000-0000-0000-0000-000000000022';
  await db.exec(`
    alter table public.orders add column created_at timestamptz not null default now(),
      add column order_lifecycle_status text not null default 'order_created',
      add column cancelled_at timestamptz;
    create table public.pipelines(id uuid primary key, organization_id uuid, lead_type text);
    create table public.pipeline_stages(id uuid primary key, pipeline_id uuid, is_closed boolean, is_won boolean, is_lost boolean);
    create table public.leads(id uuid primary key, organization_id uuid, lead_type text, pipeline_id uuid, stage_id uuid, created_at timestamptz);
    create table public.lead_stage_history(organization_id uuid, lead_id uuid, from_stage_id uuid, to_stage_id uuid, changed_at timestamptz, changed_by uuid, note text);
  `);
  await db.query("insert into pipelines values($1,$2,'buyer')",[pipeline,org]);
  await db.query("insert into pipeline_stages values($1,$3,false,false,false),($2,$3,true,true,false)",[openStage,wonStage,pipeline]);
  await db.query("insert into leads values($1,$2,'buyer',$3,$4,now()-interval '1 day')",[lead,org,pipeline,openStage]);
  await db.exec(readFileSync('supabase/migrations/20261208082629_s52_stark_order_lead_won.sql','utf8'));
  const leadStage = async () => (await db.query('select stage_id from leads where id=$1',[lead])).rows[0].stage_id;
  const leadWins = async () => (await db.query('select count(*)::int as n from lead_stage_history where lead_id=$1 and to_stage_id=$2',[lead,wonStage])).rows[0].n;

  const ids = n => [6,7,8,9].map(x => '00000000-0000-0000-000'+n+'-00000000000'+x);
  const key = c => 'starkq1_'+c.repeat(43);
  const bytes = hex => Buffer.from('%PDF-1.4\n'+hex+'\n%%EOF');
  async function seed(n, status='draft', meta='{}') {
    let [quote,version,line,versionLine] = ids(n);
    await db.query('insert into quotes (id,organization_id,lead_id,status,current_version_id,approval_required,valid_until,quote_number,created_by,created_at,currency,industry_metadata) values ($1,$2,$3,$4,$5,false,current_date+30,$6,$7,now(),$8,$9)',[quote,org,lead,status,version,'Q'+n,actor,'INR',meta]);
    await db.query("insert into quote_versions (id,quote_id,status,version_no,created_at,display_currency) values ($1,$2,$3,1,now(),'INR')",[version,quote,status]);
    await db.query("insert into quote_version_line_items (id,quote_version_id,final_unit_price,moq,calculation_meta,sort_order,display_currency) values ($1,$2,3.25,75,'{}',1,'INR')",[versionLine,version]);
    await db.query("insert into quote_line_items (id,quote_id,created_at,quantity,unit_price,currency,input_snapshot_json) values ($1,$2, now(),75,3.25,'INR','{}')",[line,quote]);
    return { quote,version,line,versionLine };
  }
  const context = async ({quote}) => (await db.query('select * from app_s52_stark_quote_issue_context($1,$2,$3)',[org,quote,lead])).rows[0];
  const issue = async ({quote,version},ctx,c) => (await db.query('select * from app_s52_stark_quote_issue_pdf($1,$2,$3,$4,$5,$6,$7,$8,$9)',[org,quote,lead,actor,version,ctx.source_fingerprint,'p1',key(c),bytes(c)])).rows[0];
  const review = async c => (await db.query('select * from app_s52_stark_quote_issued_review($1)',[key(c)])).rows[0];
  const decide = async (c,d='approved',name='Buyer',comment=null) => (await db.query('select * from app_s52_stark_quote_record_decision($1,$2,$3,$4,$5)',[key(c),d,name,d==='approved',comment])).rows[0];
  const qa=await seed(1,'draft', JSON.stringify({billing_address:['Exact QA address'],private:'must not appear'}));
  const ctx=await context(qa);
  assert.equal(ctx.source_snapshot.quote.industry_metadata.billing_address[0], 'Exact QA address');
  assert.equal(ctx.source_snapshot.quote.industry_metadata.private, undefined);
  const first=await issue(qa,ctx,'A');
  assert.equal((await issue(qa,ctx,'B')).issuance_id,first.issuance_id);
  assert.equal((await review('A')).state,'open');
  assert.equal((await db.query('select status from quotes where id=$1',[qa.quote])).rows[0].status,'draft');
  assert.equal((await db.query('select * from app_s52_stark_quote_read_issued_pdf($1,$2)',[qa.quote,key('A')])).rows[0].pdf_hex,bytes('A').toString('hex'));
  assert.equal((await db.query('select * from app_s52_stark_quote_read_issued_pdf($1,null,$2,$3)',[qa.quote,org,first.issuance_id])).rows[0].pdf_sha256,first.pdf_sha256);
  await db.query('select * from app_s52_stark_quote_record_email($1,$2,$3,$4,$5)',[qa.quote,first.issuance_id,actor,'fixture@example.invalid','email-provider-id']);
  assert.equal((await db.query('select industry_metadata from quotes where id=$1',[qa.quote])).rows[0].industry_metadata.customer_review_sent_issuance_id,first.issuance_id);
  assert.equal((await review('A')).state,'open');
  await db.query('update quote_line_items set quantity=120 where id=$1',[qa.line]);
  assert.equal((await review('A')).state,'superseded');
  await assert.rejects(decide('A'),/expired or was replaced/);
  await assert.rejects(issue(qa,ctx,'C'),/changed or is not ready/);
  const second=await issue(qa,await context(qa),'C');
  assert.notEqual(second.issuance_id,first.issuance_id);
  const beforeArchive = await db.query('select * from app_s52_stark_quote_latest_issued_id($1,$2,$3)',[qa.quote,org,qa.version]);
  assert.equal(beforeArchive.rows.length,0);
  assert.equal(await leadStage(),openStage);
  assert.equal(await leadWins(),0);
  const outcome=await decide('C');
  assert.equal(outcome.created,true);
  assert.equal(outcome.quote_version_id,qa.version);
  assert.ok(outcome.order_id);
  assert.equal(await leadStage(),wonStage);
  assert.equal(await leadWins(),1);
  const archive = await db.query('select * from app_s52_stark_quote_latest_issued_id($1,$2,$3)',[qa.quote,org,qa.version]);
  assert.equal(archive.rows[0].issuance_id,second.issuance_id);
  assert.equal((await db.query('select * from app_s52_stark_quote_latest_issued_id($1,$2,$3)',[qa.quote,org,actor])).rows.length,0);
  assert.equal((await db.query("select count(*)::int as n from quote_lifecycle_events where quote_id=$1 and outcome='accepted_handoff'",[qa.quote])).rows[0].n,1);
  assert.equal((await review('C')).state,'approved');
  assert.equal((await decide('C')).created,false);
  assert.equal(await leadWins(),1);
  await assert.rejects(decide('C','approved','Different'),/already has a decision/);
  assert.equal(Number((await db.query('select total_order_value from orders where id=$1',[outcome.order_id])).rows[0].total_order_value),390);
  assert.equal((await db.query('select * from app_s52_stark_quote_read_issued_pdf($1,$2)',[qa.quote,key('A')])).rows[0].pdf_hex,bytes('A').toString('hex'));
  const qb=await seed(2); await issue(qb,await context(qb),'D');
  await decide('D','revision_requested',null,'Please update size');
  assert.equal((await review('D')).state,'revision_requested');
  assert.equal(await leadWins(),1);
  await assert.rejects(decide('D'),/already has a decision/);
  const qc=await seed(3,'draft',JSON.stringify({customer_review_token:'legacy'})); assert.equal(await context(qc), undefined);
  const qe=await seed(5);
  await db.query("update quote_line_items set line_type='packaging',calculation_version=5 where id=$1",[qe.line]);
  assert.equal(await context(qe),undefined);
  await db.query("update quote_version_line_items set calculation_meta=jsonb_build_object('source_quote_line_id',$1::text) where id=$2",[qe.line,qe.versionLine]);
  assert.ok(await context(qe));
  const qf=await seed(6); await issue(qf,await context(qf),'F');
  await db.exec("create function qa_changed_copy() returns trigger language plpgsql as $$ begin new.unit_price:=99; return new; end $$; create trigger qa_changed_copy before insert on contract_line_items for each row execute function qa_changed_copy();");
  await assert.rejects(decide('F'),/order line prices did not match/);
  assert.equal((await db.query('select status from quotes where id=$1',[qf.quote])).rows[0].status,'draft');
  assert.equal((await db.query('select id from orders where source_quote_id=$1',[qf.quote])).rows.length,0);
  assert.equal((await review('F')).state,'open');
  await db.exec('drop trigger qa_changed_copy on contract_line_items');
  const qg=await seed(7,'approved'); await issue(qg,await context(qg),'G');
  await db.exec('grant select,update on public.quote_versions to authenticated; set role authenticated');
  await assert.rejects(db.query("update quote_versions set status='sent',sent_at=now(),sent_by=$2 where id=$1",[qg.version,actor]),/Locked quote version/);
  await assert.rejects(db.query("update quote_versions set customer_message='Edited',status='sent' where id=$1",[qg.version]),/Locked quote version/);
  await assert.rejects(db.query("insert into stark_quote_issued_transitions (transaction_id,issuance_id,actor_id) values (txid_current(),$1,$2)",[first.issuance_id,actor]),/permission denied/);
  await assert.rejects(db.query('select * from app_s52_stark_quote_record_decision($1,$2,$3,$4,$5)',[key('G'),'approved','QA',true,null]),/permission denied/);
  await db.exec('reset role');
  const approvedHandoff=await decide('G');
  assert.equal(approvedHandoff.quote_version_id,qg.version);
  assert.ok(approvedHandoff.order_id);
  assert.equal((await db.query('select count(*)::int as n from stark_quote_issued_transitions')).rows[0].n,0);
  const qh=await seed(8);
  const sentArt=await issue(qh,await context(qh),'H');
  await db.query("select * from app_send_quote_version_with_fanout_tx($1,$2,'Fixture Seller',null,false,'none','fixture')",[qh.version,actor]);
  assert.equal((await db.query('select * from app_s52_stark_quote_latest_issued_id($1,$2,$3)',[qh.quote,org,qh.version])).rows[0].issuance_id,sentArt.issuance_id);
  const fromSent=await decide('H');
  assert.equal(fromSent.quote_version_id,qh.version);
  assert.ok(fromSent.order_id);


  const qi=await seed(9);
  await db.query("update quote_line_items set line_type='packaging',calculation_version=5 where id=$1",[qi.line]);
  await db.query("update quote_version_line_items set calculation_meta=jsonb_build_object('source_quote_line_id',$1::text) where id=$2",[qi.line,qi.versionLine]);
  const { rows: [extra] } = await db.query(
    "insert into quote_line_items (id,quote_id,created_at,quantity,unit_price,currency,input_snapshot_json,line_type,calculation_version) values (gen_random_uuid(),$1,now(),35,2,'INR','{}','packaging',5) returning id",
    [qi.quote],
  );
  const { rows: [sized] } = await db.query(
    "insert into quote_version_line_items (id,quote_version_id,final_unit_price,moq,calculation_meta,sort_order,display_currency) values (gen_random_uuid(),$1,2,35,jsonb_build_object('source_quote_line_id',$2::text),2,'INR') returning id",
    [qi.version,extra.id],
  );
  await db.query(
    "insert into quote_line_items (id,quote_id,created_at,quantity,unit_price,currency,input_snapshot_json) values (gen_random_uuid(),$1,now(),100,0,'INR','{\"source\":\"lead_requirement\"}')",
    [qi.quote],
  );
  await db.exec('create table auth.users(id uuid primary key)');
  await db.exec(readFileSync('supabase/migrations/20261207170000_stark_packaging_hsn_reviews.sql','utf8'));
  await db.exec(readFileSync('supabase/migrations/20261207180000_stark_structured_item_codes.sql','utf8'));
  const itemKeyA='a'.repeat(64),itemKeyB='b'.repeat(64);
  const allocate = async entries => (await db.query('select * from app_stark_allocate_packaging_item_codes($1)',[JSON.stringify(entries)])).rows;
  const numbers = await allocate({[itemKeyA]:'SUP-160X240',[itemKeyB]:'SUP-160X240'});
  assert.deepEqual(numbers.sort((a,b)=>a.identity_key.localeCompare(b.identity_key)),[
    {identity_key:itemKeyA,item_code:'SUP-160X240-01'},
    {identity_key:itemKeyB,item_code:'SUP-160X240-02'},
  ]);
  const again = await allocate({[itemKeyA]:'SUP-190X240'});
  assert.equal(again[0].item_code,'SUP-160X240-01','Existing allocations are immutable');
  await db.exec('set role authenticated');
  await assert.rejects(allocate({[itemKeyA]:'SUP-160X240'}),/permission denied/);
  await db.exec('reset role');
  const catalogId='00000000-0000-0000-0000-0000000000aa';
  await db.query("insert into products(id,organization_id,name,sku_code,hsn_code) values ($1,$2,'Fixture packaging','CATALOG-STALE','39239999')",[catalogId,org]);
  await db.query('update quote_line_items set product_id=$1 where id in ($2,$3)',[catalogId,qi.line,extra.id]);
  const multi = await context(qi);
  assert.equal(multi.source_snapshot.lines.length,2);
  const expectedCodes = {
    [qi.line]:{itemCode:'SP-SIZE-75',hsn:'39232100'},
    [extra.id]:{itemCode:'SP-SIZE-35',hsn:''},
  };
  const issueCoded = (c, codes) => db.query('select * from app_s52_stark_quote_issue_pdf_with_item_codes($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    [org,qi.quote,lead,actor,qi.version,multi.source_fingerprint,'p1',key(c),bytes(c),JSON.stringify(codes)]);
  await assert.rejects(issueCoded('J',{[catalogId]:expectedCodes[qi.line]}),/Unknown packaging line/);
  const issuedMulti = (await issueCoded('I',expectedCodes)).rows[0];
  assert.equal((await issueCoded('K',{[qi.line]:{itemCode:'WRONG',hsn:'39232900'}})).rows[0].issuance_id,issuedMulti.issuance_id);
  await db.query("update products set sku_code='CATALOG-CHANGED',hsn_code='39232200' where id=$1",[catalogId]);
  const multiOrder = await decide('I');
  const exactLines = (await db.query(
    'select source_quote_version_line_item_id, ordered_quantity::int, sku_code, hs_code, hsn_code from order_lines where order_id=$1 order by ordered_quantity',
    [multiOrder.order_id],
  )).rows;
  assert.deepEqual(exactLines,[
    {source_quote_version_line_item_id:sized.id,ordered_quantity:35,sku_code:'SP-SIZE-35',hs_code:null,hsn_code:null},
    {source_quote_version_line_item_id:qi.versionLine,ordered_quantity:75,sku_code:'SP-SIZE-75',hs_code:'39232100',hsn_code:'39232100'},
  ]);

  const qd=await seed(4,'sent'); assert.equal(await context(qd), undefined);
  await assert.rejects(db.exec(readFileSync(rollback,'utf8')),/Issued quote artifacts exist/);
  await db.exec('rollback');
  await db.exec('set role anon');
  await assert.rejects(db.query('select * from app_s52_stark_quote_issued_review($1)',[key('A')]),/permission denied/);
  await assert.rejects(db.query('select * from stark_quote_issuances'),/permission denied/);
  await db.exec('reset role');
  await db.exec('set role service_role');
  assert.equal((await review('C')).state,'approved');
  await assert.rejects(db.query('select * from stark_quote_issuances'),/permission denied/);
  await assert.rejects(db.query('select * from stark_quote_issued_transitions'),/permission denied/);
  await db.exec('reset role');
  } finally {
    await db.close();
  }
});
