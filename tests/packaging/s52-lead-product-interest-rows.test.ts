import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { readLeadProductInterestRows } from '../../src/lib/queries/lead-product-interest-rows';
import type { Database } from '../../src/types/database';

const id = (value: number) => `10000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const org = id(9001);
const foreignLeadId = id(9002);
const projected = (n: number, leadId: string) => ({ id: id(n), lead_id: leadId, product_id: null, family_id: id(9999), interest_type: 'captured_requirement' });
const ok = (data: unknown) => Response.json(data);

function fixture(fetch: (url: URL) => Promise<Response>) {
  return createClient<Database>('https://fixture.invalid', 'fictional-anon-key', {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: input => fetch(new URL(input instanceof Request ? input.url : input)) },
  });
}

test('interest reads use database-side authorized ID batches, parent RLS and cursor paging', async () => {
  const leadIds = Array.from({ length: 663 }, (_, index) => id(index + 1));
  const source = [
    ...Array.from({ length: 180 }, (_, index) => projected(index + 1000, leadIds[0])),
    ...leadIds.slice(1).map((leadId, index) => projected(index + 2000, leadId)),
    projected(3000, foreignLeadId),
  ];
  let active = 0;
  let peak = 0;
  let requests = 0;
  const requestedIds = new Set<string>();
  const caller = fixture(async url => {
    const params = url.searchParams;
    assert.equal(url.pathname, '/rest/v1/lead_product_interests');
    assert.equal(params.get('organization_id'), `eq.${org}`);
    assert.equal(params.get('parent.organization_id'), `eq.${org}`);
    assert.match(params.get('select') ?? '', /parent:leads!lead_product_interests_lead_id_fkey!inner\(id\)/);
    assert.match(params.get('select') ?? '', /family_id:source_context->>family_id/);
    assert.equal(params.get('limit'), '128');
    assert.equal(params.get('order'), 'id.asc');
    const targetIds = new Set(params.get('lead_id')?.slice(4, -1).split(','));
    assert.ok(targetIds.size > 0 && targetIds.size <= 48);
    for (const target of targetIds) {
      assert.ok(leadIds.includes(target));
      requestedIds.add(target);
    }
    requests++;
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 1));
    active--;
    const cursor = params.get('id')?.slice(3);
    return ok(source.filter(row => targetIds.has(row.lead_id) && (!cursor || row.id > cursor)).slice(0, 128));
  });

  const result = await readLeadProductInterestRows(caller, org, [...leadIds, leadIds[0]], true);
  assert.equal(result.error, null);
  assert.equal(result.data.length, 842);
  assert.equal(new Set(result.data.map(row => row.id)).size, 842);
  assert.equal(result.data.some(row => row.lead_id === foreignLeadId), false);
  assert.equal(requestedIds.size, 663);
  assert.equal(requests, 15);
  assert.equal(peak, 2);
});

test('an interest-page timeout surfaces as partial data, not as a successful empty set', async () => {
  const lead = id(1);
  const firstPage = Array.from({ length: 128 }, (_, index) => projected(index + 1000, lead));
  let requests = 0;
  const caller = fixture(async url => {
    requests++;
    assert.doesNotMatch(url.searchParams.get('select') ?? '', /source_context/);
    if (!url.searchParams.has('id')) return ok(firstPage);
    return Response.json({ message: 'canceling statement due to statement timeout', code: '57014' }, { status: 500 });
  });
  assert.deepEqual(await readLeadProductInterestRows(caller, org, [], false), { data: [], error: null });
  assert.equal(requests, 0);
  const result = await readLeadProductInterestRows(caller, org, [lead], false);
  assert.equal(requests, 2);
  assert.equal(result.data.length, 128);
  assert.match(result.error?.message ?? '', /statement timeout/);
});
