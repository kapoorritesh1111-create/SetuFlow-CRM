import assert from 'node:assert/strict';
import test from 'node:test';
import { packagingKpiCsv } from '../../src/lib/reporting/packaging-csv';
import { countPackagingKpis, type PackagingKpiFacts } from '../../src/lib/reporting/packaging-kpis';

test('aggregate CSV preserves true zero, missing status and suppresses formulas', () => {
  const period = { startUtc: '2026-11-05T18:30:00Z', endUtc: '2026-12-03T18:30:00Z' };
  const facts: PackagingKpiFacts = { inquiriesStarted: [], opportunitiesCreated: [], quotesCreated: null, inboundQualified: [], salesWon: [], inboundSalesWon: [] };
  const csv = packagingKpiCsv({ current: countPackagingKpis(facts, period), comparison: null, periodLabel: '=Test "label"', comparisonLabel: null });
  assert.match(csv, /"Inbound inquiries","'=Test ""label""",0,"available",,,/);
  assert.match(csv, /"Quotations created","'=Test ""label""",,"unavailable",,,/);
  assert.equal(csv.trimEnd().split('\r\n').length, 7);
});
