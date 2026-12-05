import assert from 'node:assert/strict';
import test from 'node:test';
import { countPackagingKpis, firstPackagingWinFacts, readPackagingKpiPages, type PackagingKpiFacts } from '../../src/lib/reporting/packaging-kpis';

const period = { startUtc: '2026-11-05T18:30:00.000Z', endUtc: '2026-12-03T18:30:00.000Z' };
const fact = (id: string, occurredAt: string) => ({ id, occurredAt });
function blankFacts(): PackagingKpiFacts {
  return { inquiriesStarted: [], opportunitiesCreated: [], quotesCreated: [], inboundQualified: [], salesWon: [], inboundSalesWon: [] };
}

test('counts separate facts; inclusive start, exclusive end; missing is not zero', () => {
  const facts = blankFacts();
  facts.inquiriesStarted = [
    fact('i1', period.startUtc), fact('i1', period.startUtc),
    fact('i2', '2026-11-12T00:00:00Z'), fact('i3', period.endUtc),
    fact('i4', '2026-11-05T18:29:59.999Z'),
  ];
  facts.inboundQualified = [fact('crm1', '2026-11-15T00:00:00Z'), fact('crm1', '2026-11-16T00:00:00Z')];
  facts.quotesCreated = null;
  const out = countPackagingKpis(facts, period);
  assert.deepEqual(out.inquiriesStarted, { status: 'available', count: 2 });
  assert.deepEqual(out.inboundQualified, { status: 'available', count: 1 });
  assert.deepEqual(out.quotesCreated, { status: 'unavailable', reason: 'source' });
  assert.deepEqual(out.opportunitiesCreated, { status: 'available', count: 0 });
  assert.throws(() => countPackagingKpis(facts, { startUtc: period.endUtc, endUtc: period.startUtc }));
});

test('earliest win must be selected before period filtering', () => {
  const facts = blankFacts();
  facts.salesWon = firstPackagingWinFacts([
    { id: 'h3', lead_id: 'a', changed_at: '2026-11-12T00:00:00Z' },
    { id: 'h1', lead_id: 'a', changed_at: '2026-11-01T00:00:00Z' },
    { id: 'h2', lead_id: 'b', changed_at: '2026-11-11T00:00:00Z' },
    { id: 'h4', lead_id: 'b', changed_at: '2026-11-13T00:00:00Z' },
  ]);
  assert.deepEqual(countPackagingKpis(facts, period).salesWon, { status: 'available', count: 1 });
});

test('short pages are not assumed exhausted', async () => {
  const ids = ['a','b','c','d','e'];
  assert.deepEqual(await readPackagingKpiPages(async after => ids.filter(id => !after || id > after).slice(0, 2).map(id => ({ id })), { size: 3 }), ids.map(id => ({ id })));
});

test('duplicate/regressed cursor, exhausted query budget, and source failure reject partial result', async () => {
  await assert.rejects(readPackagingKpiPages(async () => [{ id: 'a' }]), /cursor/);
  await assert.rejects(readPackagingKpiPages(async () => [{ id: 'a' }], { maxPages: 1 }), /budget/);
  await assert.rejects(readPackagingKpiPages(async () => { throw new Error('source unavailable'); }), /source unavailable/);
});
