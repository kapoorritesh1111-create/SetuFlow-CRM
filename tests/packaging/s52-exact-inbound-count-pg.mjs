import assert from 'node:assert/strict';
import { readFileSync as read } from 'node:fs';
import { resolve, join } from 'node:path';

// Run from the repository root: S52_PGLITE_MODULE=/absolute/pglite/dist/index.js node tests/packaging/s52-exact-inbound-count-pg.mjs
const modulePath = process.env.S52_PGLITE_MODULE;
if (!modulePath) throw new Error('Set S52_PGLITE_MODULE to the installed PGlite module path.');
const { PGlite } = await import(modulePath);

const db = new PGlite();
const org = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const other = '3327b9a7-aadb-44b0-9793-30c4045d3c92';
const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const peer = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const mig = resolve('supabase/migrations');
const candidateName = '20261208202800_s52_inbound_count_exact_fast_path.sql';
const candidatePath = process.env.S52_INBOUND_COUNT_MIGRATION ?? join(mig,candidateName);
const rollbackPath = process.env.S52_INBOUND_COUNT_ROLLBACK ?? resolve('supabase/rollbacks',candidateName);
const baseHarness = read('tests/packaging/s52-global-inbound-queues-pg.test.ts','utf8');
const schema = baseHarness.split('const schema = `')[1].split('`;')[0];
const exactUnique = 'lead_intake_messages_organization_id_provider_external_mess_key';
try {
  await db.exec(schema);
  await db.exec(`alter table lead_intake_staging add column interakt_assignee_name text, add column setu_assigned_invitation_id uuid;
    alter table lead_intake_messages add column message_text text, add column created_at timestamptz default now();
    alter table lead_intake_messages add constraint ${exactUnique} unique (organization_id, provider, external_message_id)`);
  for (const file of ['20261205144928_s52_global_inbound_action_queues.sql','20261205171019_s52_inbound_set_based_counts.sql','20261207173700_s52_inbound_compact_message_facts.sql','20261208072806_s52_inbox_facets.sql']) {
    await db.exec(read(join(mig,file),'utf8'));
  }
  await db.exec(`
    set work_mem = '3500kB';
    insert into lead_intake_staging(id,organization_id,source_provider,intake_status,setu_assigned_user_id,source_created_at,contact_name,
      full_phone_number,setu_assigned_name,needs_reply,sales_queue_suppressed,browsing_only,action_review_at,action_review_reason,last_inbound_at,last_outbound_at)
    select md5('inquiry-'||n)::uuid,'${org}'::uuid,
      case when n%7=0 then 'indiamart' else 'interakt' end,
      case when n%53=0 then 'qualified' when n%89=0 then 'unclassified' when n%11=0 then 'reviewing' when n%7=0 then 'needs_info' else 'new' end,
      case when n%8=0 then null when n%11=0 then '${peer}'::uuid else '${owner}'::uuid end,
      now()-interval '4 days','Fixture '||lpad(n::text,5,'0')||repeat('x', n%60),
      '+911234'||lpad(n::text,6,'0'),
      case when n%8=0 then null when n%11=0 then 'Queue peer' else 'Queue owner' end,
      n%6=0,n%109=0,n%57=0,case when n%103=0 then now()-interval '1 day' end,
      case when n%103=0 then 'QA reason' end,now(),now()-interval '1 day'
    from generate_series(1,8413) as n;

    insert into lead_intake_messages(id,organization_id,intake_id,provider,event_type,direction,actor_type,
      message_type,status,received_at,sent_at,updated_at,external_message_id,callback_data,message_text)
    select md5('message-'||n||'-'||m)::uuid,'${org}'::uuid,md5('inquiry-'||n)::uuid,
      case when n%7=0 and m%3=0 then 'indiamart' else 'interakt' end,
      case when n%7=0 and m%3=0 then 'indiamart_enquiry' when m%3=0 then 'message_received' when m%2=0 then 'message_api_sent' else 'workflow_prompt' end,
      case when m%3=0 then 'inbound' else 'outbound' end,
      case when m%3=0 then 'customer' when m%2=0 then 'agent' else 'bot' end,
      case when n%4=0 then 'interactive' else 'text' end,
      case when n%59=0 then 'failed' when m%3=0 then 'received' else 'sent' end,
      case when m%3=0 and n%67<>0 then now()+((m-9)*3600-n%100000)*interval '1 second' end,
      case when m%3<>0 and n%83<>0 then now()+((m-9)*3600-n%100000)*interval '1 second' end,
      case when n%93<>0 then now() end,'external-'||n||'-'||m,
      case when m%3<>0 and n%3=0 then jsonb_build_object('source','setu_flow_lead_detail','intake_id',md5('inquiry-'||n)::uuid,'actor_user_id','${owner}')::text end,
      'Synthetic text '||repeat(md5((n*m)::text),(n+m)%32)
    from generate_series(1,8413) as n join generate_series(1,7) as m on m<=6+(n%5<3)::int;

    insert into inbound_follow_ups
    select md5('followup-'||n)::uuid,'${org}'::uuid,md5('inquiry-'||n)::uuid,
      case when n%17<>0 then now()+(n%100-50)*interval '1 hour' end,'QA notes','scheduled','${owner}'::uuid
    from generate_series(1,8413) n where n%97=0;
    insert into lead_intake_staging(id,organization_id,source_provider,intake_status,contact_name) values(md5('foreign')::uuid,'${other}','interakt','new','QA alternate tenant');
    analyze lead_intake_messages; analyze lead_intake_staging; analyze inbound_follow_ups;`);
  const extended = ['all', 'all','all',null,'recent',15,0,'all',null,false];
  const signature='select public.stark_inbound_workspace_action_page($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) as result';
  const call=(args = [org, null, null,...extended])=>db.query(signature,args).then(r=>r.rows[0].result);
  const countArgs=[org,null,null,'all','all','all',null,'recent',1,0,'all',null,true];
  const cases=[
    countArgs,[org, owner, null, ...extended], [org, peer, null,...extended],
    [org,null,null,'all','all','all','@unassigned','recent',12,25,'all','review',false],
    [org,null,null,'all','all','all',null,'name',10,10,'all','reconnect',false],
    [org,null,null,'all','all','all',null,'score',20,0,'all','follow_up_work',false],
    [org,null,null,'due_today','all','all',null,'recent',25,0,'all',null,true],
    [org,null,'+91 1234-001456','all','all','all',null,'oldest',10,0,'all',null,false],
    [org,owner,null,'all','all','all',null,'name',15,0,'indiamart',null,true],
    [other,null,null,...extended],
  ];
  const before=[];
  const timings={base:[],candidate:[]};
  await db.exec('begin read only; set local role service_role');
  for(let i=0;i<3;i++) {const t=performance.now(); await call(countArgs); timings.base.push(Math.round(performance.now()-t));}
  for(const args of cases) before.push(await call(args));
  await db.exec('rollback');
  await db.exec(read(candidatePath,'utf8'));
  await db.exec('begin read only; set local role service_role');
  for(let i=0;i<3;i++) {const t=performance.now(); await call(countArgs); timings.candidate.push(Math.round(performance.now()-t));}
  for(let i=0;i<cases.length;i++) assert.deepEqual(await call(cases[i]),before[i],JSON.stringify(cases[i]));
  await db.exec('rollback');
  console.log('Canonical data full payload parity, 10 RPC shapes with counts, page, role, tenant, sort, phone query, facets',timings);

  const adversarial=String.raw`
    insert into lead_intake_staging(id,organization_id,source_provider,intake_status,contact_name,last_inbound_at)
    select md5('adverse-'||x)::uuid,'ORG','interakt','new','Adverse QA '||x,now() from generate_series(1,5) x;
    insert into lead_intake_messages(id,organization_id,intake_id,provider,event_type,direction,actor_type,message_type,
      status,received_at,sent_at,updated_at,external_message_id)
    select md5('adverse-msg-'||x)::uuid,'ORG',md5('adverse-'||i)::uuid,p,event,direction,actor,media,status,
      case when direction='inbound' and h is not null then date_trunc('hour',now())+h*interval '1 hour' end,
      case when direction='outbound' and h is not null then date_trunc('hour',now())+h*interval '1 hour' end,
      case when rev is not null then date_trunc('hour',now())+rev*interval '1 hour' end,external
    from (values
      (1,1,'interakt','message_received','inbound','customer','text','received',-3,0,'alias1'),
      (2,1,' INTERAKT ','message_received','inbound','customer','text','received',-4,0,'alias1'),
      (3,2,'interakt','message_received','inbound','customer','text','received',-3,-1,'trim2'),
      (4,2,'interakt','message_received','inbound','customer','text','received',2,0,' trim2 '),
      (5,3,'interakt','message_received','inbound','customer','text','received',-3,null,'concat:provider-id:x'),
      (6,3,'interakt:provider-id:concat','message_received','inbound','customer','text','received',null,null,'x'),
      (7,4,'interakt','message_received','inbound','customer','text','received',-25,0,''),
      (8,4,'interakt','message_received','inbound','customer','text','received',-23,0,null),
      (9,5,'interakt','message_received','inbound','customer','text','received',-3,-1,'same-evidence'),
      (10,5,'Interakt','message_received','inbound','customer','text','received',-3,-1,'same-evidence')
    ) v(x,i,p,event,direction,actor,media,status,h,rev,external);
  `.replaceAll('ORG',org);
  await db.exec(adversarial);
  const adverseArgs=[org,null,'Adverse QA','all','all','all',null,'name',50,0,'all',null,false];
  // Compare in the same transaction so no clock can cross a queue threshold.
  await db.exec('begin');
  const optimized=(await call(adverseArgs));
  await db.exec(read(rollbackPath,'utf8'));
  const original=(await call(adverseArgs));
  assert.deepEqual(optimized,original);
  assert.equal(optimized.rows[0].next_action.reason,'chronology_uncertain');
  assert.equal(optimized.rows[1].next_action.reason,'no_customer_message');
  await db.exec('rollback');
  console.log('Aliases, trimmed IDs, conflicting and exact ties, blank IDs, future and undated rows retained exact parity.');
  await db.exec(`alter table lead_intake_messages drop constraint ${exactUnique}`);
  await db.exec(`insert into lead_intake_messages(id,organization_id,intake_id,provider,event_type,direction,actor_type,message_type,
    status,received_at,updated_at,external_message_id)
    select md5('adverse-duplicate')::uuid,organization_id,intake_id,provider,event_type,direction,actor_type,message_type,
      status,received_at-interval '1 hour',updated_at,external_message_id from lead_intake_messages where external_message_id='same-evidence' and provider='interakt'`);
  await db.exec('begin');
  const noConstraint=await call(adverseArgs);
  assert.equal(noConstraint.rows[4].next_action.reason,'chronology_uncertain');
  await db.exec(read(rollbackPath,'utf8'));
  assert.deepEqual(noConstraint,await call(adverseArgs));
  const meta=await db.query("select md5(prosrc) hash,prosecdef,has_function_privilege('anon',oid,'EXECUTE') anon,has_function_privilege('authenticated',oid,'EXECUTE') auth,has_function_privilege('service_role',oid,'EXECUTE') service from pg_proc where proname='stark_inbound_workspace_action_page'");
  assert.deepEqual(meta.rows,[{hash:'1b33709ee335c3824650830aacf4e1aa',prosecdef:false,anon:false,auth:false,service:true}]);
  await db.exec('rollback');
  console.log('Dropping unique constraint activates full safe rank/dedupe. Exact rollback hash and grants passed.');
} finally { await db.close(); }
