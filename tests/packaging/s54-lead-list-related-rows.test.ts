import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLeadListRelatedReader } from '../../src/lib/queries/lead-list-related-rows';
import { createScopedIdBatchReader } from '../../src/lib/queries/scoped-id-batches';
const org = 'test-organization';
const ids = Array.from({length: 918}, (_, i) => 'lead-' + String(i).padStart(4, '0'));
const fixture = (count: number) => Array.from({length: count}, (_, i) => ({
  id: 'row-' + String(i).padStart(5, '0'),
  lead_id: ids[i % ids.length],
  created_at: new Date(i * 1000).toISOString(),
  status: 'draft',
  parent: { id: ids[i % ids.length] },
}));
type Row = ReturnType<typeof fixture>[number];
type Call = {table:string; columns:string; filters: Record<string, unknown>; order:string; after:string|null; limit:number; ids:string[]|null};
function mock(rows: Record<string, Row[]>, errorAfter?: string) {
  const calls: Call[] = [];
  let inFlight = 0, max = 0;
  const client = {
    from(table:string) {
      const state: Call = { table, columns:'', filters:{}, order:'', after:null, limit:1000, ids:null };
      const builder = {
        select(s:string) {state.columns=s; return builder;},
        eq(k:string,v:unknown) {state.filters[k]=v; return builder;},
        order(k:string) {state.order=k;return builder;},
        limit(v:number) {state.limit=v;return builder;},
        gt(k:string,v:string) {assert.equal(k,'id');state.after=v;return builder;},
        in(k:string,v:string[]) {assert.equal(k,'lead_id');state.ids=v;return builder;},
        then(resolve:any,reject:any) {
          calls.push(state);
          max=Math.max(max,++inFlight);
          return Promise.resolve().then(() => {
            inFlight--;
            if (errorAfter && state.after === errorAfter) return {data:null,error:{message:'timeout'}};
            const data=(rows[table] ?? []).filter(row => (!state.ids || state.ids.includes(row.lead_id)) && (!state.after || row.id > state.after));
            data.sort((a,b) => state.order==='id' ? a.id.localeCompare(b.id) : b.created_at.localeCompare(a.created_at));
            return {data:data.slice(0,state.limit),error:null};
          }).then(resolve,reject);
        },
      };
      return builder;
    },
  };
  return {client:client as never,calls,max:()=>max};
}

test('918-lead sparse reads reduce 75 batched requests to 8 with exact row and order parity', async () => {
  const source = { lead_follow_ups:fixture(615), lead_stage_history:fixture(90), rfqs:fixture(0), quotes:fixture(1082), lead_compliance_items:fixture(0) };
  // Simulate an otherwise RLS-visible row outside this exact list (e.g. rows
  // beyond the leads page bound). It must never leak into the response.
  source.quotes[700] = {...source.quotes[700],lead_id:'not-in-scope'};
  const {client,calls,max}=mock(source);
  const limiter=createScopedIdBatchReader(64,2);
  const read=createLeadListRelatedReader(client,org,ids,limiter);
  const tables=Object.keys(source) as (keyof typeof source)[];
  const results=await Promise.all(tables.map(table=>read(table,'id,lead_id,created_at,status','created_at')));
  assert.equal(calls.length,8);
  assert.ok(75/calls.length>9);
  assert.equal(max(),2);
  for (const call of calls) {
    assert.equal(call.filters['parent.organization_id'],org);
    assert.ok(call.columns.includes(`parent:leads!${call.table}_lead_id_fkey!inner(id)`));
    assert.equal(call.filters.organization_id, call.table==='lead_compliance_items' ? undefined : org);
    assert.equal(call.order,'id'); assert.equal(call.limit,500); assert.equal(call.ids,null);
  }
  for (let i=0;i<tables.length;i++) {
    const expected=source[tables[i]].filter(r=>ids.includes(r.lead_id)).map(({parent,...row})=>row).sort((a,b)=>b.created_at.localeCompare(a.created_at));
    assert.deepEqual(results[i], {data:expected,error:null});
  }
});

test('small and empty cohorts retain exact SQL IN filters; cap and sort unchanged', async () => {
  const {client,calls}=mock({quotes:fixture(300)});
  const read=createLeadListRelatedReader(client,org,ids.slice(0,150),createScopedIdBatchReader());
  const result=await read('quotes','id,lead_id,created_at','created_at');
  assert.equal(calls.length,3);
  assert.ok(calls.every(c=>c.ids!.length<=64 && c.filters.organization_id===org && c.order==='created_at'));
  assert.deepEqual(result.data.map(r=>r.id),fixture(150).map(r=>r.id).reverse());
  const empty=createLeadListRelatedReader(client,org,[],createScopedIdBatchReader());
  assert.deepEqual(await empty('quotes','id','created_at'),{data:[],error:null});
  assert.equal(calls.length,3);
});

test('page error remains visible and no subsequent pages are attempted', async()=>{
  const {client,calls}=mock({quotes:fixture(1082)},'row-00499');
  const read=createLeadListRelatedReader(client,org,ids,createScopedIdBatchReader());
  const result=await read('quotes','id,lead_id,created_at','created_at');
  assert.equal(result.data.length,500);
  assert.deepEqual(result.error,{message:'timeout'});
  assert.equal(calls.length,2);
});
