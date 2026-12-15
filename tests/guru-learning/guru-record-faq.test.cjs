const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const { require: loadTs } = require('tsx/cjs/api');

const intentModule = loadTs('../../src/lib/setu-guru/guru-record-faq-intent.ts', __filename);
const { readGuruRecordFaqIntent } = intentModule;
const quotePolicy = loadTs('../../src/features/quotes/logic/quote-work-state.ts', __filename);
const permissions = loadTs('../../src/lib/workspace/permissions.ts', __filename);
const starkMeetingQueue = loadTs('../../src/features/sales-meetings/stark-work-queue.ts', __filename);
const org = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const otherOrg = '09a335e8-7225-41df-b040-443da2551e31';
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const user = id(1);
const lead = {
  id: id(2), organization_id: org, contact_name: 'Dev Singh', company_name: 'Safe Pack', owner_user_id: user,
  coordinator_user_id: null, phone: '(98765) 43210', phone_country_code: '+91', phone_secondary: null,
  phone_secondary_country_code: null, whatsapp_number: null,
};
const quote = { id:id(3), organization_id:org, lead_id:lead.id, quote_number:'Q-3001' };
const quote2 = {...quote, id:id(33), quote_number:'Q-3002'};
const frozenVersion = { id:id(4), version_no:2, quote_id:quote.id, display_currency:'INR' };
const date1 = '2026-01-01T14:00:00.000Z';
const receipt = {
  organization_id:org, lead_id:lead.id, related_entity:'quote', related_id:quote.id, direction:'outbound',
  channel:'email', status:'sent', sent_at:date1, provider_id:'provider-id', package_type:'stark_issued_quote',
  issuance_id:id(5), version_id:frozenVersion.id,
};

function fixture({
  role='sales', organization=org, member=true,
  leads=[lead], quotes=[quote], comms=[receipt], versions=[frozenVersion],
  issued = {[id(5)]:{issuanceId:id(5),quoteVersionId:id(4),bytes:'saved INR'}}, fail, intakes=[], staff=[], meetings=[],
} = {}) {
  const trace = [], pdfCalls = [];
  const data = {leads, quotes, communications:comms, quote_versions:versions, lead_intake_staging:intakes, organization_members:staff, calendar_events:meetings};
  const db = {
    from(table) {
      assert(Object.hasOwn(data, table));
      trace.push([table,'from']);
      const query = Object.fromEntries(['select','eq','or','ilike','order','limit','abortSignal','in','is','gte'].map(method => [method, (...args) => { trace.push([table,method,...args]); return query; }]));
      query.then = (resolve,reject) => Promise.resolve(fail===table?{data:null,error:{message:'not for chat'}}:{data:data[table],error:null}).then(resolve,reject);
      return query;
    },
  };
  const mod = {};
  const raw = ts.transpileModule(readFileSync('src/lib/setu-guru/guru-record-faq.server.ts','utf8'), {
    compilerOptions:{ module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022 },
  }).outputText;
  const modules = {
    '@/lib/supabase/server':{createClient:async()=>db},
    '@/lib/supabase/admin':{createAdminSupabaseClient:()=>({})},
    '@/lib/workspace/auth':{getWorkspaceAccess:async()=>({user:{id:user},organization:{id:organization},membership:{is_active:member},currentRoles:[role]})},
    '@/lib/workspace/permissions':permissions,
    '@/lib/quotes/stark-quote-issuance':{readStarkQuotePdf:async(_,args)=>{pdfCalls.push(args);return issued[args.issuanceId] ?? null;}},
    '@/features/quotes/logic/quote-work-state':quotePolicy,
    '@/features/sales-meetings/stark-work-queue':starkMeetingQueue,
    './guru-record-faq-intent':intentModule,
    './guru-issued-pdf-total':{readGuruIssuedPdfTotal:bytes=>bytes==='saved INR'?{amount:'36,105.20',currency:'INR'}:bytes==='saved USD'?{amount:'98.00',currency:'USD'}:null},
  };
  vm.runInThisContext(`(function(require,exports){${raw}})`)(name=>{assert(Object.hasOwn(modules,name),name);return modules[name];},mod);
  return {trace,pdfCalls,ask:q=>mod.getGuruRecordFaqAnswer(readGuruRecordFaqIntent(q))};
}

test('recognizes natural personal CRM questions without taking over procedural and aggregate questions', () => {
  assert.deepEqual(readGuruRecordFaqIntent("What's the phone number for Dev Singh?"), {kind:'lead_phone',target:{kind:'name',value:'Dev Singh'}});
  assert.deepEqual(readGuruRecordFaqIntent('What is Dev Singh phone number?'), {kind:'lead_phone',target:{kind:'name',value:'Dev Singh'}});
  assert.equal(readGuruRecordFaqIntent("What's Dev Singh’s CRM lead ID?").kind, 'lead_id');
  assert.deepEqual(readGuruRecordFaqIntent('What is the total amount of the quote sent to lead with phone number +91 98765-43210?'), {kind:'sent_quote_total',target:{kind:'phone',value:'+919876543210'}});
  assert.equal(readGuruRecordFaqIntent('How much was the quote sent to Safe Pack?').target.value, 'Safe Pack');
  assert.equal(readGuruRecordFaqIntent('What is number for a lead by name?').target, null);
  assert.equal(readGuruRecordFaqIntent('What is the phone number for x%27?').target, null);
  for (const q of ['Where do I create a Quick Quote?', 'How many leads were sent a quote?', 'How do I tell whether a quote was sent?', 'Where do I edit the phone number of Dev Singh?']) {
    assert.equal(readGuruRecordFaqIntent(q),null,q);
  }
});

test('returns the authorized lead’s exact phone and ID, with record link and assignment filters', async () => {
  const f=fixture();
  const result=await f.ask('What is the phone number for Dev Singh?');
  assert.match(result.answer,/\+91 \(98765\) 43210/);
  assert.equal(result.recordHref,`/leads/${lead.id}`);
  assert.ok(f.trace.some(x=>x[0]==='leads' && x[1]==='eq' && x[2]==='organization_id' && x[3]===org));
  assert.ok(f.trace.some(x=>x[0]==='leads' && x[1]==='or' && x[2].includes(`coordinator_user_id.eq.${user}`)));
  const one = await f.ask('What is the lead ID for Safe Pack?');
  assert.match(one.answer,new RegExp(lead.id));
  assert.equal(f.pdfCalls.length,0);
});

test('duplicate names are disambiguated without returning phone numbers or trying to quote', async () => {
  const f=fixture({leads:[lead,{...lead,id:id(8),company_name:'Second Pack'}]});
  const out=await f.ask('What is the phone number for Dev Singh?');
  assert.match(out.answer,/more than one matching lead/);
  assert.equal(out.recordLinks.length,2);
  assert.doesNotMatch(out.answer,/98765/);
  assert.equal(f.pdfCalls.length,0);
});

test('active membership, Stark scope, role and app ownership boundaries are enforced even if raw rows arrive', async () => {
  for (const config of [{organization:otherOrg},{role:'viewer'},{member:false}]) {
    const f=fixture(config);
    assert.match((await f.ask('What is the phone number of Dev Singh?')).answer,/current workspace access/);
    assert.equal(f.trace.length,0);
  }
  for (const unexpected of [{...lead,organization_id:otherOrg},{...lead,owner_user_id:id(19)}]) {
    const f=fixture({leads:[unexpected]});
    assert.match((await f.ask('What is the phone number for Dev Singh?')).answer,/couldn’t find/);
    assert.equal(f.pdfCalls.length,0);
  }
  const delegated=fixture({leads:[{...lead,owner_user_id:id(12),coordinator_user_id:user}]});
  assert.match((await delegated.ask('What is the phone number for Dev Singh?')).answer,/98765/);
});

test('looks up phone or name, and binds the amount to the exact provider-issued version after scoped reads', async () => {
  const f=fixture({ versions:[{...frozenVersion,id:id(222),version_no:9},frozenVersion] });
  const out=await f.ask('What is the total amount of the quote sent to lead with phone number +91 98765-43210?');
  assert.match(out.answer,/Q-3001 v2 \(sent 1 Jan 2026\): INR 36,105\.20/);
  assert.equal(out.recordHref,`/api/quotes/${quote.id}/pdf?issuance=${receipt.issuance_id}`);
  assert.deepEqual(f.pdfCalls,[{quoteId:quote.id,organizationId:org,issuanceId:receipt.issuance_id}]);
  assert.ok(f.trace.some(x=>x[0]==='quotes' && x[1]==='eq' && x[2]==='lead_id' && x[3]===lead.id));
  assert.ok(f.trace.some(x=>x[0]==='quote_versions' && x[1]==='in' && x[2]==='quote_id' && x[3].includes(quote.id)));
  const byName=await f.ask('How much was the quote sent to Safe Pack?');
  assert.match(byName.answer,/INR 36,105\.20/);
  const country=await f.ask('How much was the quote sent to +1 98765 43210?');
  assert.match(country.answer,/couldn’t find/);
});

test('sorts historical confirmed sends; separate currencies and dedupe the same issuance', async() => {
  const version2 = {...frozenVersion, id:id(34),version_no:3,quote_id:quote2.id,display_currency:'USD'};
  const r2 = {...receipt,related_id:quote2.id,version_id:version2.id,issuance_id:id(35),sent_at:'2026-02-01T14:00:00.000Z'};
  const f=fixture({
    quotes:[{...quote,receipt_version:receipt.version_id,receipt_issuance:receipt.issuance_id,receipt_provider:receipt.provider_id,receipt_at:receipt.sent_at},quote2],
    versions:[frozenVersion,version2],comms:[receipt,r2],
    issued:{[id(5)]:{issuanceId:id(5),quoteVersionId:id(4),bytes:'saved INR'},[id(35)]:{issuanceId:id(35),quoteVersionId:id(34),bytes:'saved USD'}},
  });
  const out=await f.ask('How much was the quote sent to Dev Singh?');
  assert.match(out.answer,/Q-3002 v3 \(sent 1 Feb 2026\): USD 98\.00\.\nQ-3001 v2 \(sent 1 Jan 2026\): INR 36,105\.20/);
  assert.equal(f.pdfCalls.length,2);
  assert.equal(out.recordLinks.length,2);
  assert.ok(out.recordLinks.every(l=>/^\/api\/quotes\/.+\/pdf\?issuance=/.test(l.href)));
});

test('excludes manual, design proof, draft, cross-org and unpinned communication even with an apparent quote link', async() => {
  const f=fixture({comms:[
    {...receipt, channel:'whatsapp', delivery_mode:'manual_share'},
    {...receipt, package_type:'design_proof'},
    {...receipt, status:'draft'},
    {...receipt, organization_id:otherOrg},
    {...receipt, provider_id:null},
    {...receipt, related_id:id(90)},
    {...receipt, version_id:null},
  ]});
  const out=await f.ask('How much was the quote sent to Dev Singh?');
  assert.match(out.answer,/couldn’t verify a sent quote version/);
  assert.equal(f.pdfCalls.length,0);
  assert.doesNotMatch(out.answer,/36,105/);
});

test('missing or mismatched issuance, visible version, currency, or frozen amount never becomes a draft total', async () => {
  for (const config of [
    {issued:{[id(5)]:{issuanceId:id(6),quoteVersionId:id(4),bytes:'saved INR'}}},
    {issued:{[id(5)]:{issuanceId:id(5),quoteVersionId:id(7),bytes:'saved INR'}}},
    {issued:{[id(5)]:{issuanceId:id(5),quoteVersionId:id(4),bytes:'saved USD'}}},
    {issued:{}}, {versions:[]},
  ]) {
    const f=fixture(config);const out=await f.ask('How much was the quote sent to Dev Singh?');
    assert.match(out.answer,/exact total couldn’t be verified/);
    assert.doesNotMatch(out.answer,/36,105|USD 98/);
    assert.equal(out.recordHref,`/quotes?quoteId=${quote.id}`);
  }
  const f=fixture({fail:'communications'});
  assert.match((await f.ask('How much was the quote sent to Dev Singh?')).answer,/lookup didn’t finish/);
  assert.equal(f.pdfCalls.length,0);
});


const namedMeeting = 'When is the next meeting for Dev Singh?';
const type = 'lead';
const link = { organization_id:org, entity_type:type, entity_id:lead.id };
const scheduled = {
  id:id(52), organization_id:org, owner_user_id:user, starts_at:'2099-01-02T10:00:00.000Z',
  visibility:'organization', status:'confirmed', is_all_day:false, meeting_status:'scheduled',
  sales_meeting:'true', entity_type:type, entity_id:lead.id, calendar_event_links:[link],
  // An accidental overly broad selection must not leak this.
  meeting_url:'https://private-company.invalid/agenda', location:'Sensitive meeting address', title:'Confidential deal',
};
const staff = name => ({
  organization_id:org, user_id:id(89), is_active:true, is_internal_support:false, profiles:{full_name:name},
});

test('recognizes named next-meeting phrasing and the updated quote target article natural phrasing', () => {
  for (const q of [
    'When is the next meeting for Mayank Kumar?',
    'When is Mayank Kumar’s next meeting?',
    'What time is the upcoming meeting with Mayank Kumar?',
    'Show me the next customer meeting for Mayank Kumar.',
  ]) assert.deepEqual(readGuruRecordFaqIntent(q), {kind:'next_meeting',target:{kind:'name',value:'Mayank Kumar'}},q);
  assert.equal(readGuruRecordFaqIntent('When is the next meeting assigned to Dev Singh?').meetingSubject,'assignee');
  assert.equal(readGuruRecordFaqIntent('When is the next meeting on Dev Singh’s calendar?').meetingSubject,'assignee');
  assert.equal(readGuruRecordFaqIntent('When is the next meeting for CRM contact Dev Singh?').meetingSubject,'contact');
  assert.deepEqual(readGuruRecordFaqIntent('What was the total of the quote sent to the lead with phone number +91 98765-43210?'), {kind:'sent_quote_total',target:{kind:'phone',value:'+919876543210'}});
  for (const q of ['When is my next meeting?', 'How do I schedule a meeting for Dev Singh?', 'How many upcoming meetings for Dev Singh?', 'Can I reschedule the next meeting with Dev Singh?']) {
    assert.equal(readGuruRecordFaqIntent(q),null,q);
  }
});

test('returns the earliest confirmed future calendar slot for the exact contact, in IST and with a Tasks & Meetings link', async () => {
  const f=fixture({meetings:[
    scheduled,
    {...scheduled,id:id(53),starts_at:'2099-01-01T10:00:00.000Z',meeting_status:'rescheduled'},
  ]});
  const out=await f.ask(namedMeeting);
  assert.match(out.answer,/next customer meeting for Dev Singh \(Safe Pack\).*1 Jan 2099.*3:30 pm IST/i);
  assert.doesNotMatch(out.answer,/2 Jan|Confidential|private-company|Sensitive/);
  assert.equal(out.recordHref,`/leads/${lead.id}#tasks`);
  assert.equal(out.recordLinkLabel,'Open Tasks & Meetings');
  assert.equal(f.pdfCalls.length,0);
  for (const key of ['organization_id','calendar_event_links.organization_id','owner_user_id','visibility','status','meeting_metadata->>sales_meeting']) {
    assert.ok(f.trace.some(x=>x[0]==='calendar_events' && x[1]==='eq' && x[2]===key),key);
  }
  assert.ok(f.trace.some(x=>x[0]==='calendar_events' && x[1]==='gte' && x[2]==='starts_at'));
  assert.ok(f.trace.some(x=>x[0]==='calendar_events' && x[1]==='select' && !/attendees|location|title|meeting_url/.test(x[2])));
});

test('excludes cross-org, private, wrong-owner, unlinked, generic, no-show, completed, cancelled and past calendar rows', async () => {
  const forbidden=[
    {...scheduled,organization_id:otherOrg},
    {...scheduled,owner_user_id:id(19)},
    {...scheduled,visibility:'private'},
    {...scheduled,is_all_day:true},
    {...scheduled,sales_meeting:'false'},
    {...scheduled,meeting_status:'completed'},
    {...scheduled,meeting_status:'no_show'},
    {...scheduled,status:'cancelled'},
    {...scheduled,starts_at:'2000-01-01T10:00:00.000Z'},
    {...scheduled,entity_id:id(31)},
    {...scheduled,calendar_event_links:[]},
    {...scheduled,calendar_event_links:[{...link,organization_id:otherOrg}]},
  ];
  for (const meeting of forbidden) {
    const f=fixture({meetings:[meeting]});
    const out=await f.ask(namedMeeting);
    assert.match(out.answer,/no upcoming customer meeting .*that you can access/);
    assert.equal(out.recordHref,'/leads/meetings');
    assert.doesNotMatch(out.answer,/2099|IST/);
  }
});

test('an inherited meeting links to CRM; an authorized intake-only match stays in inbound', async () => {
  const intake = {
    id:id(44), organization_id:org, qualified_lead_id:lead.id, setu_assigned_user_id:user,
    person_name:'Dev Singh', company_name:null, contact_name:null, full_phone_number:'+919876543210',
  };
  const inbound = {
    ...scheduled, entity_type:'inbound_lead', entity_id:intake.id,
    calendar_event_links:[{organization_id:org,entity_type:'inbound_lead',entity_id:intake.id}],
  };
  const converted=fixture({intakes:[intake],meetings:[inbound]});
  const inCrm=await converted.ask(namedMeeting);
  assert.match(inCrm.answer,/3:30 pm IST/i);
  assert.equal(inCrm.recordHref,`/leads/${lead.id}#tasks`);
  const beforeConversion=fixture({leads:[],intakes:[{...intake,qualified_lead_id:null}],meetings:[inbound]});
  const inInbox=await beforeConversion.ask('When is the next meeting for the lead with phone number +91 98765 43210?');
  assert.match(inInbox.answer,/3:30 pm IST/i);
  assert.equal(inInbox.recordHref,`/leads/inbound?review=${intake.id}`);
  const noHandoff=fixture({intakes:[{...intake,qualified_lead_id:id(74)}],meetings:[inbound]});
  assert.match((await noHandoff.ask(namedMeeting)).answer,/no upcoming/);
  const notAssigned=fixture({leads:[],intakes:[{...intake,qualified_lead_id:null,setu_assigned_user_id:id(72)}],meetings:[inbound]});
  assert.match((await notAssigned.ask(namedMeeting)).answer,/couldn’t find an upcoming customer meeting/);
});

test('an exact staff/CRM overlap asks which one, and only eligible viewers can see a named staff member’s sales schedule', async () => {
  const ambiguous=fixture({role:'manager', staff:[staff('Dev Singh')], meetings:[scheduled]});
  const clarify=await ambiguous.ask(namedMeeting);
  assert.match(clarify.answer,/CRM contact.*assigned to the salesperson/i);
  assert.equal(clarify.recordHref,'/leads/meetings');
  assert.ok(!ambiguous.trace.some(x=>x[0]==='calendar_events' && x[1]==='eq' && x[2]==='owner_user_id'));
  const manager=fixture({role:'manager',staff:[staff('Dev Singh')],meetings:[{...scheduled,owner_user_id:id(89)}]});
  assert.match((await manager.ask('When is the next meeting assigned to Dev Singh?')).answer,/assigned to Dev Singh.*3:30 pm IST/i);
  const sales=fixture({staff:[staff('Dev Singh')],meetings:[{...scheduled,owner_user_id:id(89)}]});
  assert.match((await sales.ask('When is the next meeting assigned to Dev Singh?')).answer,/couldn’t find an accessible sales schedule/);
  assert.ok(!sales.trace.some(x=>x[0]==='calendar_events'));
  const staffOnly=fixture({role:'owner',leads:[],staff:[staff('Dev Singh')],meetings:[{...scheduled,owner_user_id:id(89),visibility:'private'}]});
  assert.match((await staffOnly.ask(namedMeeting)).answer,/no upcoming customer meeting assigned to Dev Singh/);
});

test('duplicate or absent contacts and calendar failures return a direct safe reply rather than guessing', async () => {
  const duplicate=fixture({leads:[lead,{...lead,id:id(892),company_name:'Second Pack'}],meetings:[scheduled]});
  const clarification=await duplicate.ask(namedMeeting);
  assert.match(clarification.answer,/more than one match/);
  assert.equal(clarification.recordHref,'/leads/meetings');
  assert.ok(!duplicate.trace.some(x=>x[0]==='calendar_events' && x[1]==='in' && x[2]==='calendar_event_links.entity_id'));
  const noContact=fixture({leads:[{...lead,contact_name:'Mayank Kumar Deep'}]});
  const absent=await noContact.ask('When is the next meeting for Mayank Kumar?');
  assert.match(absent.answer,/couldn’t find an upcoming customer meeting/);
  assert.equal(absent.recordHref,'/leads/meetings');
  assert.ok(!noContact.trace.some(x=>x[0]==='lead_intake_staging'));
  const failure=fixture({fail:'calendar_events'});
  const unavailable=await failure.ask(namedMeeting);
  assert.match(unavailable.answer,/couldn’t verify the next meeting/);
  assert.equal(unavailable.recordHref,'/leads/meetings');
  assert.doesNotMatch(unavailable.answer,/not for chat/);
});

test('an ordinary named lookup with no upcoming inbound meetings does not read or depend on the inbox', async () => {
  const f=fixture({leads:[], staff:[], fail:'lead_intake_staging'});
  const out=await f.ask('When is the next meeting for Mayank Kumar?');
  assert.match(out.answer,/couldn’t find an upcoming customer meeting/);
  assert.equal(out.recordHref,'/leads/meetings');
  assert.ok(!f.trace.some(x=>x[0]==='lead_intake_staging'));
  assert.ok(f.trace.some(x=>x[0]==='calendar_events' && x[1]==='gte' && x[2]==='starts_at'));
  assert.ok(f.trace.some(x=>x[0]==='calendar_events' && x[1]==='limit' && x[2]===81));
});

test('link-first inbound discovery uses only exact scoped intake IDs; a partial failure never claims no appointment', async () => {
  const intake={id:id(44),organization_id:org,qualified_lead_id:null,setu_assigned_user_id:user,person_name:'Dev Singh'};
  const inbound={...scheduled,entity_type:'inbound_lead',entity_id:intake.id,calendar_event_links:[{organization_id:org,entity_type:'inbound_lead',entity_id:intake.id}]};
  const success=fixture({leads:[], intakes:[intake], meetings:[inbound]});
  const valid=await success.ask(namedMeeting);
  assert.match(valid.answer,/3:30 pm IST/i);
  assert.ok(success.trace.some(x=>x[0]==='lead_intake_staging' && x[1]==='in' && x[2]==='id' && x[3].join()===intake.id));
  assert.ok(!success.trace.some(x=>x[0]==='lead_intake_staging' && x[1]==='ilike'));
  const fail=fixture({leads:[],meetings:[inbound],fail:'lead_intake_staging'});
  const incomplete=await fail.ask(namedMeeting);
  assert.match(incomplete.answer,/couldn’t verify the next meeting/);
  assert.doesNotMatch(incomplete.answer,/no upcoming|3:30/);
  const scoped=fixture({role:'manager',staff:[staff('Dev Singh')],meetings:[{...scheduled,owner_user_id:id(89)}],fail:'lead_intake_staging'});
  assert.match((await scoped.ask('When is the next meeting assigned to Dev Singh?')).answer,/assigned to Dev Singh.*3:30 pm IST/i);
  assert.ok(!scoped.trace.some(x=>x[0]==='lead_intake_staging' || x[0]==='leads'));
  const contact=fixture({role:'manager',staff:[staff('Dev Singh')],meetings:[scheduled],fail:'organization_members'});
  assert.match((await contact.ask('What time is the next meeting for CRM contact Dev Singh?')).answer,/for Dev Singh.*3:30 pm IST/i);
  assert.ok(!contact.trace.some(x=>x[0]==='organization_members'));
});
