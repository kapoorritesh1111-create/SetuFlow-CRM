import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { classifyInboundAction, type InboundActionMessage } from '../../src/features/integrations/interakt/actionable-queue';

const modulePath = process.env.S52_PGLITE_MODULE;
const org = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const other = '3327b9a7-aadb-44b0-9793-30c4045d3c92';
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const owner = uuid(70), peer = uuid(71);
const schema = `
  create role anon; create role authenticated; create role service_role;
  create table lead_intake_staging(
    id uuid primary key, organization_id uuid not null, source_provider text, intake_status text,
    sales_queue_suppressed boolean default false, last_inbound_at timestamptz, last_outbound_at timestamptz,
    bad_inquiry_at timestamptz, source_created_at timestamptz, source_modified_at timestamptz,
    contact_name text, person_name text, company_name text, brand_name text, full_phone_number text,
    guru_evaluation_status text, needs_reply boolean, acquisition_type text, ad_platform text, channel_source text,
    setu_assigned_name text, setu_assigned_user_id uuid, qualification_score integer, qualified_lead_id uuid,
    browsing_only boolean, action_review_at timestamptz, action_review_reason text
  );
  create table inbound_follow_ups(id uuid primary key, organization_id uuid not null, inbound_staging_id uuid,
    scheduled_at timestamptz, notes text, status text, assigned_user_id uuid);
  create index follow_up_fixture_idx on inbound_follow_ups(organization_id,inbound_staging_id,status,scheduled_at);
  create table lead_intake_messages(id uuid primary key, organization_id uuid not null, intake_id uuid not null,
    provider text, event_type text, direction text, actor_type text, message_type text, status text,
    received_at timestamptz,sent_at timestamptz,updated_at timestamptz,external_message_id text,callback_data text);
  create index messages_fixture_idx on lead_intake_messages(organization_id,intake_id);
  grant usage on schema public to service_role, authenticated;
  grant select on all tables in schema public to service_role;`;

test('Postgres queue totals and filtered pages share evidence, filters and role scope', { skip: !modulePath }, async () => {
  const { PGlite } = await import(modulePath!);
  const db = new PGlite();
  try {
    await db.exec(schema);
    await db.exec(await readFile('supabase/migrations/20261205144928_s52_global_inbound_action_queues.sql', 'utf8'));
    await db.exec(await readFile('supabase/migrations/20261205171019_s52_inbound_set_based_counts.sql', 'utf8'));
    await db.exec('begin');
    const now = new Date((await db.query('select now() as n')).rows[0].n).toISOString();
    const at = (hours: number) => new Date(Date.parse(now) + hours * 3_600_000).toISOString();
    type Fixture = { n: number; assignee?: string; provider?: string; status?: string; tenant?: string;
      suppressed?: boolean; browse?: boolean; review?: boolean; qualified?: boolean; follow?: number; messages?: Partial<InboundActionMessage>[]; };
    const incoming = (extra: Partial<InboundActionMessage> = {}) => ({
      provider: 'interakt', event_type: 'message_received', direction: 'inbound', actor_type: 'customer',
      message_type: 'text', status: 'received', received_at: at(-2), external_message_id: 'customer', ...extra,
    });
    const outgoing = (extra: Partial<InboundActionMessage> = {}) => ({
      provider: 'interakt', event_type: 'message_api_sent', direction: 'outbound', actor_type: 'agent',
      message_type: 'text', status: 'sent', sent_at: at(-1), external_message_id: 'outbound', ...extra,
    });
    const fixtures: Fixture[] = [
      { n: 1 }, { n: 2, assignee: peer, messages: [incoming()] },
      { n: 3, messages: [incoming()] }, // Third in name sort, beyond page one without classification.
      { n: 4, messages: [incoming({ received_at: at(-26) })] },
      { n: 5, provider: 'indiamart', messages: [incoming({ provider: 'indiamart', event_type: 'indiamart_enquiry' })] },
      { n: 6, review: true, messages: [incoming()] },
      { n: 7, follow: 2 }, { n: 8, follow: -2 }, { n: 9, suppressed: true }, { n: 10, status: 'archived' },
      { n: 11, qualified: true }, { n: 12, tenant: other, messages: [incoming()] },
      { n: 13, messages: [incoming(), outgoing()] },
      { n: 14, messages: [incoming({ message_type: 'interactive' })] },
      { n: 15, browse: true, messages: [incoming()] },
      { n: 16, messages: [incoming(), outgoing({ callback_data: {source:'setu_flow_inbound_sales',intake_id:uuid(16),actor_user_id:owner} })] },
      { n: 17, messages: [incoming(), outgoing({ updated_at: at(-1) }), outgoing({ status: 'failed', updated_at: at(-1) })] },
      { n: 18, messages: [incoming({ received_at: at(1) })] },
      { n: 19, messages: [incoming({ received_at: at(-24) })] },
      { n: 20, messages: [incoming({ received_at: null, message_type: 'unknown' })] },
      { n: 21, status: 'unclassified' },
    ];
    let mid = 1000;
    const expected = new Map<string, ReturnType<typeof classifyInboundAction>>();
    for (const f of fixtures) {
      const id = uuid(f.n), tenant = f.tenant ?? org;
      const intake = { id, organization_id: tenant, intake_status: f.status ?? 'new', qualified_lead_id: f.qualified ? uuid(999) : null,
        sales_queue_suppressed: f.suppressed ?? false, browsing_only: f.browse ?? false };
      await db.query(`insert into lead_intake_staging(id,organization_id,source_provider,intake_status,sales_queue_suppressed,qualified_lead_id,browsing_only,
        action_review_at,action_review_reason,setu_assigned_user_id,contact_name,full_phone_number)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [id,tenant,f.provider??'interakt',intake.intake_status,
        intake.sales_queue_suppressed,intake.qualified_lead_id,intake.browsing_only,f.review ? at(-1) : null,f.review ? 'QA review' : null,
        f.assignee ?? owner, `Fixture ${String(f.n).padStart(2,'0')}`, f.n===5?'+91123456789':null]);
      const messages: InboundActionMessage[] = [];
      for (const m of f.messages ?? []) {
        const msg = { ...m, id: uuid(mid++), organization_id: tenant, intake_id: id };
        messages.push(msg);
        await db.query('insert into lead_intake_messages values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',
          [msg.id,tenant,id,msg.provider,msg.event_type,msg.direction,msg.actor_type,msg.message_type,msg.status,
            msg.received_at??null,msg.sent_at??null,msg.updated_at??null,msg.external_message_id??null,
            msg.callback_data == null ? null : JSON.stringify(msg.callback_data)]);
      }
      const followUp = f.follow === undefined ? null : {scheduled_at:at(f.follow),status:'scheduled'};
      if (followUp) await db.query('insert into inbound_follow_ups values($1,$2,$3,$4,$5,$6,$7)',
        [uuid(mid++),tenant,id,followUp.scheduled_at,'Synthetic QA',followUp.status,owner]);
      if (tenant === org && !f.suppressed && !f.qualified && f.status !== 'archived') {
        expected.set(id,classifyInboundAction({nowUtc:now,organizationId:org,intake,messages,coverage:'complete',
          followUp,manualReview:f.review?{active:true,reason:'QA review',markedAt:at(-1)}:null}));
      }
    }
    const read = async (opts: { tenant?: string; assigned?: string; q?: string; provider?: string; queue?: string; countOnly?: boolean; limit?: number; offset?: number; status?: string; ownerFilter?: string } = {}) =>
      (await db.query('select public.stark_inbound_workspace_action_page($1,$2,$3,$9,\'all\',\'all\',$10,\'name\',$4,$5,$6,$7,$8) as result',
        [opts.tenant??org,opts.assigned??null,opts.q??null,opts.limit??50,opts.offset??0,opts.provider??'all',opts.queue??null,opts.countOnly??false,opts.status??'all',opts.ownerFilter??null])).rows[0].result;
    await db.exec('set local role service_role');
    const all = await read();
    assert.equal(all.rows.length, expected.size);
    for (const row of all.rows) {
      const a = row.next_action;
      for (const name of ['latestCustomerMessageAt','latestHumanReplyAt']) if (a[name]) a[name] = new Date(a[name]).toISOString();
      assert.deepEqual(a, expected.get(row.id), row.contact_name);
    }
    const filter = { assigned: owner, queue:'reply_now', limit:1 };
    assert.equal((await read({ assigned: owner, limit: 1 })).rows[0].id,uuid(1));
    assert.equal((await read(filter)).rows[0].id,uuid(3));
    assert.equal((await read(filter)).stats.filteredCount,1);
    assert.equal((await read(filter)).stats.actionCounts.reply_now,1);
    assert.equal((await read({...filter,offset:1})).rows.length,0);
    assert.equal((await read({countOnly:true})).stats.actionCounts.reply_now,2);
    assert.equal((await read({countOnly:true})).rows.length,0);
    const india = await read({ q:'+91 123-456-789', provider:'indiamart', queue:'follow_up' });
    assert.equal(india.rows[0].id,uuid(5));
    assert.equal(india.stats.actionTotal,1);
    assert.equal((await read({tenant:other})).stats.actionTotal,0);

    const calls = [{}, { countOnly: true }, { status: 'overdue' }, { status: 'overdue', countOnly: true },
      { assigned: owner, queue: 'review' }, filter, { ...filter, offset: 1 },
      { q: '+91 123-456-789', provider: 'indiamart', queue: 'follow_up' }, { tenant: other }];
    const baseline = [];
    for (const opts of calls) baseline.push(await read(opts));
    await db.exec('reset role');
    await db.exec(await readFile('supabase/migrations/20261207173700_s52_inbound_compact_message_facts.sql', 'utf8'));
    await db.exec('set local role service_role');
    for (const [index, opts] of calls.entries()) assert.deepEqual(await read(opts), baseline[index], JSON.stringify(opts));
    await db.exec('reset role');
    await db.exec("alter table lead_intake_staging add column interakt_assignee_name text, add column setu_assigned_invitation_id uuid; alter table lead_intake_messages add column message_text text, add column created_at timestamptz default now()");
    await db.query("update lead_intake_messages set message_text='A real test snippet' where intake_id=$1 and direction='inbound'", [uuid(4)]);
    await db.query("insert into lead_intake_messages(id,organization_id,intake_id,provider,event_type,direction,actor_type,message_type,status,message_text,received_at,external_message_id) values ($1,$2,$3,'interakt','message_received','inbound','customer','text','received','{raw json}',now()-interval '25 hours','raw-qa')", [uuid(7777),org,uuid(4)]);
    const baselineWithColumns = await read({countOnly:true});
    await db.query("insert into lead_intake_staging(id,organization_id,source_provider,intake_status,contact_name,interakt_assignee_name) values ($1,$2,'interakt','new','Unowned sample',null),($3,$2,'interakt','new','Unowned sample','External agent'),($4,$5,'interakt','new','Unowned sample',null)", [uuid(72),org,uuid(73),uuid(74),other]);
    await db.query("insert into lead_intake_staging(id,organization_id,source_provider,intake_status,contact_name,setu_assigned_invitation_id) values ($1,$2,'interakt','new','Unowned sample',$3)", [uuid(75),org,uuid(876)]);
    const expandedBaseline = await read({countOnly:true});
    await db.exec(await readFile('supabase/migrations/20261208072806_s52_inbox_facets.sql', 'utf8'));
    await db.exec('set local role service_role');
    const unknownOwner = await read({ownerFilter:'@unassigned',q:'Unowned sample'});
    assert.deepEqual(unknownOwner.rows.map((r:any)=>r.id), [uuid(72)]);
    assert.deepEqual((await read({ownerFilter:'@unassigned',q:'Unowned sample',assigned:owner})).rows, []);
    const reconnect = await read({queue:'reconnect',q:'Fixture 04',limit:1});
    assert.equal(reconnect.rows[0].id, uuid(4));
    assert.equal(reconnect.rows[0].next_action.reason,'customer_waiting_closed_window');
    assert.equal(reconnect.rows[0].inbox_message_preview,'A real test snippet');
    assert.equal(reconnect.stats.filteredCount,reconnect.stats.inboxFacets.reconnect);
    const follow = await read({queue:'follow_up_work'});
    assert.ok(follow.rows.length > 0);
    assert.ok(follow.rows.every((r:any)=>r.next_action.reason!=='customer_waiting_closed_window'));
    assert.equal(follow.stats.inboxFacets.follow_up_work + follow.stats.inboxFacets.reconnect,follow.stats.actionCounts.follow_up);
    const { inboxFacets, ...afterStats } = (await read({countOnly:true})).stats;
    assert.deepEqual(afterStats, expandedBaseline.stats, 'existing dashboard/report totals retain their original meanings');
    await db.exec('reset role');
    await db.exec(await readFile('supabase/rollbacks/20261208072806_s52_inbox_facets.sql', 'utf8'));
    assert.deepEqual((await read({countOnly:true})).stats, expandedBaseline.stats);
    await db.query("delete from lead_intake_staging where id in ($1,$2,$3,$4)", [uuid(72),uuid(73),uuid(74),uuid(75)]);
    await db.query("delete from lead_intake_messages where id=$1",[uuid(7777)]);
    assert.deepEqual((await read({countOnly:true})).stats, baselineWithColumns.stats);
    await db.exec(await readFile('supabase/rollbacks/20261207173700_s52_inbound_compact_message_facts.sql', 'utf8'));
    await db.exec('set local role service_role');
    assert.deepEqual(await read({ countOnly: true }), baseline[1]);
    await db.exec('rollback');
    assert.equal((await db.query(`select has_function_privilege('authenticated', 'public.stark_inbound_workspace_action_page(uuid,uuid,text,text,text,text,text,text,integer,integer,text,text,boolean)', 'execute') as allowed`)).rows[0].allowed,false);
    await db.exec(await readFile('supabase/rollbacks/20261205144928_s52_global_inbound_action_queues.sql','utf8'));
  } finally { await db.close(); }
});

test('whole-inbox count remains bounded on an inbox-sized data set', { skip: !modulePath || !process.env.S52_QUEUE_BENCH }, async () => {
  const { PGlite } = await import(modulePath!);
  const db = new PGlite();
  try {
    await db.exec(schema);
    await db.exec(await readFile('supabase/migrations/20261205144928_s52_global_inbound_action_queues.sql','utf8'));
    await db.exec(`
      insert into lead_intake_staging(id,organization_id,source_provider,intake_status,setu_assigned_user_id)
      select md5(n::text)::uuid,'${org}'::uuid,'interakt','new','${owner}'::uuid from generate_series(1,8192) as n;
      insert into lead_intake_messages(id,organization_id,intake_id,provider,event_type,direction,actor_type,
        message_type,status,received_at,updated_at,external_message_id)
      select md5('message-'||n||'-'||m)::uuid,'${org}'::uuid,md5(n::text)::uuid,'interakt','message_received','inbound',
        'customer','text','received',now()-interval '1 hour',now(),'fixture-'||m
      from generate_series(1,8192) as n join generate_series(1,6) as m on true;
      analyze lead_intake_messages; analyze lead_intake_staging;
    `);
    console.log('Synthetic inbox rows loaded');
    await db.exec('set statement_timeout to 20000');
    const started = performance.now();
    const row = (await db.query('select public.stark_inbound_workspace_action_page($1,p_action_queue := $2,p_limit := 15) as result', [org,'reply_now'])).rows[0].result;
    const elapsed = Math.round(performance.now()-started);
    assert.equal(row.stats.actionCounts.reply_now,8192);
    assert.equal(row.stats.filteredCount,8192);
    assert.equal(row.rows.length,15);
    console.log(`Synthetic 8,192 inquiries / 49,152 messages, counted and paged in ${elapsed} ms in embedded PostgreSQL`);
  } finally { await db.close(); }
});
