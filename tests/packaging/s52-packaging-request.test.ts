import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePackagingReportRequest } from '../../src/lib/reporting/packaging-request';

const config = { timeZone: 'Asia/Kolkata' };
const now = new Date('2026-12-05T08:00:00Z');

test('validates custom windows, independent of extra request keys', () => {
  const result = parsePackagingReportRequest({ biPeriod: 'custom', biStart: '2026-11-06', biEnd: '2026-12-03', biCompare: 'none', organizationId: 'not-used', timeZone: 'not-used' }, config, now);
  assert.equal(result.current.startUtc, '2026-11-05T18:30:00.000Z');
  assert.equal(result.current.endUtc, '2026-12-03T18:30:00.000Z');
  assert.equal(result.comparison, null);
  assert.equal(result.error, null);
});

test('does not run broken custom ranges as broad unbounded queries', () => {
  const result = parsePackagingReportRequest({ biPeriod: 'custom', biStart: 'invalid', biEnd: '2026-11-30' }, config, now);
  assert.equal(result.preset, 'rolling_28');
  assert.notEqual(result.current.startUtc, null);
  assert.match(result.error ?? '', /could not be applied/);
});

test('separates app-specific and legacy query controls', () => {
  const result = parsePackagingReportRequest({ range: '90d', mode: 'suppliers' }, config, now);
  assert.equal(result.preset, 'rolling_28');
});
