import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createScopedIdBatchReader } from '../../src/lib/queries/scoped-id-batches';

test('large related-record loads preserve exact scoped IDs and bound both URL size and concurrency', async () => {
  const read = createScopedIdBatchReader(64,3);
  const ids = Array.from({length:240},(_,i)=>`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`);
  let active = 0, max = 0;
  const results = await Promise.all([1,2,3].map(() => read([...ids,ids[0]],async batch=>{
    assert.ok(batch.length<=64);
    assert.ok(batch.every(id=>ids.includes(id)));
    max=Math.max(max,++active);
    await new Promise(resolve=>setTimeout(resolve,5));
    active--;
    return { data:batch.map(id=>({id,created_at: new Date(Number(id.slice(-12))*1000).toISOString()})),error:null };
  },'created_at')));
  assert.equal(max,3);
  for(const result of results)assert.deepEqual(result.data.map(row=>row.id),[...ids].reverse());
});

test('empty authorized cohort does not fetch; a batch error remains visible', async ()=>{
  const read=createScopedIdBatchReader(1,1);
  assert.deepEqual(await read([],async()=>{throw Error('must not query');}),{data:[],error:null});
  assert.deepEqual(await read(['one','two'],async ([id])=>id==='two'
    ?{data:null,error:'Service failed'}:{data:[{id}],error:null}),{data:[{id:'one'}],error:'Service failed'});
});
