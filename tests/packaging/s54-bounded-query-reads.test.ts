import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveBoundedQueryReads } from '../../src/lib/queries/bounded-query-reads';

test('23 lazy requests start at most eight concurrently and preserve tuple order', async () => {
  let active = 0, max = 0, calls = 0;
  const query = (index: number) => ({
    then: (resolve: (x: { index: number; error: string | null }) => void) => {
      calls++;
      max = Math.max(max, ++active);
      setTimeout(() => { active--; resolve({ index, error: index === 9 ? 'timeout' : null }); }, (23-index) % 4);
    },
  }) as PromiseLike<{index: number; error: string | null}>;
  const entries = Array.from({length: 23}, (_, i) => query(i));
  const rows = await resolveBoundedQueryReads(entries, 8);
  assert.equal(calls, 23);
  assert.equal(max, 8);
  assert.deepEqual(rows.map(r => r.index), [...Array(23).keys()]);
  assert.equal(rows[9].error, 'timeout');
});

test('empty and rejection behaviors remain explicit', async () => {
  assert.deepEqual(await resolveBoundedQueryReads([], 8), []);
  await assert.rejects(resolveBoundedQueryReads([Promise.reject(new Error('network down'))], 8), /network down/);
});

import fs from 'node:fs';
test('actual profile loader caps the 23-query batch, not just its two setup calls', () => { const src=fs.readFileSync(new URL('../../src/lib/queries/query-core.ts',import.meta.url),'utf8'); const block=src.slice(src.indexOf('export async function getLeadProfileData'),src.indexOf('// The lead viewer must remain available',src.indexOf('export async function getLeadProfileData'))); assert.match(block,/const \[\{ stages, pipelines \}, memberUserIds\] = await Promise\.all/); assert.match(block,/scheduledTasksResult,\s*\] = await resolveBoundedQueryReads\(\[[\s\S]*?\], 8\);/); });
