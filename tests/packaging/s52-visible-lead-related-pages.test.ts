import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readVisibleLeadRelatedPages } from '../../src/lib/queries/visible-lead-related-pages';

test('paged related reads preserve the exact authorized lead set and avoid one request per ID batch', async () => {
  const ids = Array.from({ length: 740 }, (_, i) => 'lead-'+i);
  const rows = Array.from({ length: 537 }, (_, i) => ({ id: String(i).padStart(4,'0'), lead_id: i === 20 ? 'outside' : ids[i] }));
  const cursors: (string | null)[] = [];
  const result = await readVisibleLeadRelatedPages(ids, async (cursor, limit) => {
    cursors.push(cursor);
    return { data: rows.filter(r => cursor === null || r.id > cursor).slice(0, limit), error: null };
  });
  assert.deepEqual(cursors, [null,'0399']);
  assert.equal(result.error, null);
  assert.equal(result.data.length, 536);
  assert.ok(!result.data.some(r => r.lead_id === 'outside'));
});

test('empty scope needs no query; a timeout or invalid cursor cannot become a successful empty result', async () => {
  assert.deepEqual(await readVisibleLeadRelatedPages([], async () => { throw new Error('must not be called'); }), { data: [], error: null });
  const first = { id:'a',lead_id:'allowed' };
  const timeout = await readVisibleLeadRelatedPages(['allowed'],async after => after
    ? { data:null,error:'deadline' } : { data:[first],error:null },1);
  assert.deepEqual(timeout,{data:[first],error:'deadline'});
  const stuck = await readVisibleLeadRelatedPages(['allowed'],async () => ({ data:[first],error:null }),1);
  assert.equal(stuck.data.length,1);
  assert.match(String(stuck.error), /did not advance/);
});
