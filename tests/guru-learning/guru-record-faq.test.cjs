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
  issued = {[id(5)]:{issuanceId:id(5),quoteVersionId:id(4),bytes:'saved INR'}}, fail,
} = {}) {
  const trace = [], pdfCalls = [];
  const data = {leads, quotes, communications:comms, quote_versions:versions};
  const db = {
    from(table) {
      assert(Object.hasOwn(data, table));
      trace.push([table,'from']);
      const query = Object.fromEntries(['select','eq','or','ilike','order','limit','abortSignal','in'].map(method => [method, (...args) => { trace.push([table,method,...args]); return query; }]));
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
