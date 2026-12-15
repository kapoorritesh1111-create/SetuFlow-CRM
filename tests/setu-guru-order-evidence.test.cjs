const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { require: load } = require('tsx/cjs/api');

const org = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const order = { id: 'd86797ad-f4f5-4e8c-a7ab-8b36dc7c3a67', organization_id: org,
  order_number: 'SF-O-260701-001', current_stage: 'approved_for_dispatch', approval_state:'approved',
  payment_status:'approved', fulfillment_status:'ready', dispatch_status:'ready' };
const tables = {
  orders: [order],
  order_approval_gates: [{id:'gate', stage_key:'dispatch', gate_type:'review', status:'blocked'}],
  order_stage_events: [], order_documents: [{id:'doc'}], trade_requirements: [], packing_plans: [],
  freight_rate_requests: [{id:'freight',status:'approved'}], shipments: [],
  finance_sync_records: [{id:'finance',sync_status:'complete'}], order_processing_checks: [], freight_rate_quotes: [],
};
let failTable;
const queries = [];
const client = {
  from(table) {
    const filters = {};
    function reply(single) {
      assert.equal(filters.organization_id, org);
      assert.ok(table in tables, table);
      if (table !== 'orders' && table !== 'freight_rate_quotes') assert.equal(filters.order_id, order.id);
      queries.push(table);
      if (table === failTable) return { data:null, error:new Error('Confidential synthetic failure') };
      return { data: single ? tables[table][0] ?? null : tables[table] };
    }
    const builder = { select(){return builder;}, eq(field,value){filters[field]=value;return builder;},
      order(){return builder;}, limit(){return builder;}, in(){return builder;},
      async maybeSingle(){return reply(true);},
      then(resolve,reject){return Promise.resolve().then(()=>reply(false)).then(resolve,reject);},
    };
    return builder;
  },
};

const original = Module._load;
Module._load = function(name, ...args) {
  if(name === 'server-only') return {};
  if(name === '@/lib/supabase/server') return {createClient:async()=>client};
  if(name === '@/lib/workspace/auth') return {getWorkspaceAccess:async()=>({user:{id:'fixture'},organization:{id:org,name:'Fixture'}})};
  if(name === '@/lib/env') return {hasSupabaseEnv:true};
  if(name === '@/lib/setu-guru/trial-coach') return {resolveTrialCoachContext:async()=>null};
  if(name === '@/lib/reporting/packaging-kpi-source' || name === '@/lib/queries/products' || name === '@/lib/setu-guru/telemetry') return {};
  return original.call(this,name,...args);
};
let POST;
try { ({ POST } = load('../src/app/api/setu-guru/org-search-v2/route.ts', __filename)); }
finally { Module._load = original; }

async function ask() {
  const r=await POST(new Request('https://setu-fixture.invalid/api/setu-guru/org-search-v2',{
    method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify({question:'Check order status for SF-O-260701-001',organizationId:'foreign fixture'}),
  }));
  assert.equal(r.status,200);
  return r.json();
}

test('live order workflow renders the authorized record with one actual blocker, not a duplicated count',async()=>{
  queries.length=0;failTable=undefined;
  const result=await ask();
  assert.equal(result.metrics.blockers,1);
  assert.match(result.answer,/dispatch gate review is blocked/);
  assert.equal(result.confidence,'high');
  assert.equal(result.actionHref,'/orders/'+order.id);
});
test('a failed order evidence source is not a confirmed blocker or an all-clear',async()=>{
  for (failTable of ['order_approval_gates','order_documents','freight_rate_quotes']) {
    const result=await ask();
    assert.equal(result.metrics,undefined);
    assert.equal(result.confidence,'low');
    assert.match(result.answer,/could not verify all of its workflow records/);
    assert.doesNotMatch(result.answer,/Confidential synthetic failure|No blocker found/);
    assert.equal(result.actionHref,'/orders/'+order.id);
  }
});
