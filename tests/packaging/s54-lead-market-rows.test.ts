import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { readLeadMarketRows } from '../../src/lib/queries/lead-market-rows';
import type { Database } from '../../src/types/database';

const id = (value: number) => `10000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const org = id(9001);
const foreignLead = id(9002);
const row = (n: number, lead: string) => ({ id: id(n), lead_id: lead, market_id: id(9999), parent: { id: lead } });
const client = (fetch: (url: URL) => Promise<Response>) =>
  createClient<Database>('https://fixture.invalid', 'fictional-anon-key', {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: input => fetch(new URL(input instanceof Request ? input.url : input)) },
  });

test('scope small cohorts to authenticated parent IDs, retain both tenant filters and keyset pagination', async () => {
  const leads = Array.from({ length: 96 }, (_, i) => id(i+1));
  // Deliberately reverse the row ID order relative to lead IDs across batches.
  const source = [
    ...Array.from({ length: 180 }, (_, i) => row(i+1000, leads[0])),
    ...leads.slice(1).map((lead, i) => row(2500-i, lead)),
    row(3000, foreignLead),
  ].sort((a,b) => a.id.localeCompare(b.id));
  const requested = new Set<string>();
  let active = 0, peak = 0, calls = 0;
  const caller = client(async url => {
    const p = url.searchParams;
    assert.equal(url.pathname, '/rest/v1/lead_markets');
    assert.equal(p.get('organization_id'), `eq.${org}`);
    assert.equal(p.get('parent.organization_id'), `eq.${org}`);
    assert.match(p.get('select')!, /parent:leads!lead_markets_lead_id_fkey!inner\(id\)/);
    assert.equal(p.get('order'), 'id.asc');
    assert.equal(p.get('limit'), '128');
    const scoped = new Set(p.get('lead_id')!.slice(4,-1).split(','));
    assert.ok(scoped.size > 0 && scoped.size <= 48);
    for (const lead of scoped) {
      assert.ok(leads.includes(lead));
      requested.add(lead);
    }
    calls++;
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 1));
    active--;
    const cursor = p.get('id')?.slice(3);
    return Response.json(source.filter(r => scoped.has(r.lead_id) && (!cursor || r.id > cursor)).slice(0,128));
  });
  const result = await readLeadMarketRows(caller, org, [...leads, leads[0]]);
  assert.equal(result.error, null);
  assert.deepEqual(result.data.map(r => r.id), source.filter(r => r.lead_id !== foreignLead).map(r => r.id));
  assert.equal(requested.size, 96);
  assert.equal(calls, 3);
  assert.equal(peak, 2);
});

test('single lead issues exactly one ID-scoped request; empty input avoids requests; timeout is surfaced', async () => {
  const lead = id(1);
  let calls = 0;
  const caller = client(async url => {
    calls++;
    assert.equal(url.searchParams.get('lead_id'), `in.(${lead})`);
    return Response.json({ message: 'canceling statement due to statement timeout', code: '57014' }, { status: 500 });
  });
  assert.deepEqual(await readLeadMarketRows(caller, org, []), {data: [], error: null});
  assert.equal(calls, 0);
  const result = await readLeadMarketRows(caller, org, [lead]);
  assert.equal(calls, 1);
  assert.match(result.error?.message ?? '', /statement timeout/);
});

test('large owner cohort uses bounded organization cursor reads rather than 20 ID batches', async () => {
  const leads = Array.from({length:918}, (_, i) => id(i+1));
  const source = [...leads.slice(0,463).map((lead,i) => row(1000+i, lead)), row(2000, foreignLead)];
  let calls = 0;
  const caller = client(async url => {
    calls++;
    const p = url.searchParams;
    assert.equal(p.get('organization_id'), `eq.${org}`);
    assert.equal(p.get('parent.organization_id'), `eq.${org}`);
    assert.match(p.get('select')!, /parent:leads!lead_markets_lead_id_fkey!inner\(id\)/);
    assert.equal(p.has('lead_id'), false);
    assert.equal(p.get('limit'), '256');
    const cursor = p.get('id')?.slice(3);
    return Response.json(source.filter(r => !cursor || r.id > cursor).slice(0,256));
  });
  const result = await readLeadMarketRows(caller, org, leads);
  assert.equal(result.error, null);
  assert.equal(calls, 2);
  assert.deepEqual(result.data.map(r => r.id), source.filter(r => r.lead_id !== foreignLead).map(r => r.id));
});
