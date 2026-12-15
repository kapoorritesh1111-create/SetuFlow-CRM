import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolvePackagingDateRange, type PackagingDateWindow } from '../../src/lib/reporting/packaging-dates';
import { buildPackagingTrendBuckets, type PackagingTrendBucket } from '../../src/lib/reporting/packaging-trends';

const PRECISION = 3_600_000;
const opts = { timeZone: 'Asia/Kolkata', now: '2026-12-05T06:00:00Z' };
function contiguous(result: PackagingTrendBucket[], window: PackagingDateWindow) {
  assert.equal(result[0].current.startUtc, window.startUtc);
  assert.equal(result.at(-1)?.current.endUtc, window.endUtc);
  for (let i = 1; i < result.length; i++) assert.equal(result[i - 1].current.endUtc, result[i].current.startUtc);
}

test('rolling 28 days produce four aligned seven-day buckets with a partial trailing bucket', () => {
  const { current, comparison } = resolvePackagingDateRange({ ...opts, preset: 'rolling_28' });
  const result = buildPackagingTrendBuckets(current, comparison, opts.timeZone);
  assert.equal(result.length, 4);
  assert.equal(result[0].granularity, 'week');
  assert.equal(result[0].current.startDate, '2026-11-08');
  assert.equal(result[0].current.endDate, '2026-11-14');
  assert.equal(result[0].comparison?.startDate, '2026-10-11');
  assert.equal(result[0].comparison?.endDate, '2026-10-17');
  assert.equal(result.at(-1)?.current.isPartial, true);
  assert.equal(result.at(-1)?.comparison?.isPartial, true);
  assert.equal(result.at(-1)?.comparison?.endUtc, comparison?.endUtc);
  contiguous(result, current);
});

test('seven-day trends are calendar days, not 24-hour UTC slices', () => {
  const timeZone = 'America/New_York';
  const { current, comparison } = resolvePackagingDateRange({ timeZone, preset: 'rolling_7', now: '2026-03-10T15:00:00Z' });
  const result = buildPackagingTrendBuckets(current, comparison, timeZone);
  assert.equal(result.length, 7);
  const springDay = result.find(bucket => bucket.current.startDate === '2026-03-08')!;
  assert.equal(springDay.granularity, 'day');
  assert.equal((Date.parse(springDay.current.endUtc) - Date.parse(springDay.current.startUtc)) / PRECISION, 23);
  assert.equal(springDay.current.isPartial, false);
  assert.equal((Date.parse(springDay.comparison!.endUtc) - Date.parse(springDay.comparison!.startUtc)) / PRECISION, 24);
  contiguous(result, current);
});

test('one-day timeline shows actual elapsed hours and disambiguates a repeated local hour', () => {
  const timeZone = 'America/New_York';
  const { current, comparison } = resolvePackagingDateRange({ timeZone, preset: 'today', now: '2026-11-01T06:30:00Z' });
  const result = buildPackagingTrendBuckets(current, comparison, timeZone);
  assert.equal(result.length, 3);
  assert.equal(result[0].granularity, 'hour');
  assert.match(result[1].label, /^01:00.*GMT-4/);
  assert.match(result[2].label, /^01:00.*GMT-5/);
  assert.equal(result[2].comparison, null);
  assert.equal(result[2].current.isPartial, true);
  contiguous(result, current);
});

test('a whole one-day DST range stays within the bucket limit and retains the full 25 hours', () => {
  const timeZone = 'America/New_York';
  const { current, comparison } = resolvePackagingDateRange({ timeZone, preset: 'yesterday', now: '2026-11-02T15:00:00Z' });
  const result = buildPackagingTrendBuckets(current, comparison, timeZone);
  assert.ok(result.length <= 12);
  assert.equal((Date.parse(result.at(-1)!.current.endUtc) - Date.parse(result[0].current.startUtc)) / PRECISION, 25);
  assert.equal(result.at(-1)?.comparison, null);
  contiguous(result, current);
});

test('a shorter explicit comparison leaves unavailable slots null rather than creating values', () => {
  const { current, comparison } = resolvePackagingDateRange({
    ...opts, preset: 'custom', customStart: '2026-11-01', customEnd: '2026-11-10',
    comparison: 'custom', comparisonStart: '2026-10-01', comparisonEnd: '2026-10-02',
  });
  const result = buildPackagingTrendBuckets(current, comparison, opts.timeZone);
  assert.equal(result.length, 10);
  assert.equal(result[0].comparison?.startDate, '2026-10-01');
  assert.equal(result[1].comparison?.endDate, '2026-10-02');
  assert.ok(result.slice(2).every(bucket => bucket.comparison === null));
  contiguous(result, current);
});

test('a longer custom comparator is clipped to the elapsed portion of the last current bucket', () => {
  const { current, comparison } = resolvePackagingDateRange({
    timeZone: 'America/New_York', now: '2026-03-08T15:30:00Z', preset: 'custom',
    customStart: '2026-02-22', customEnd: '2026-03-08', comparison: 'custom',
    comparisonStart: '2026-01-01', comparisonEnd: '2026-01-31',
  });
  const result = buildPackagingTrendBuckets(current, comparison, 'America/New_York');
  assert.equal(result.length, 3);
  assert.equal(result[2].current.startUtc, '2026-03-08T05:00:00.000Z');
  assert.equal(result[2].current.endUtc, '2026-03-08T15:30:00.000Z');
  assert.equal(result[2].comparison?.startUtc, '2026-01-15T05:00:00.000Z');
  assert.equal(result[2].comparison?.endUtc, '2026-01-15T16:30:00.000Z');
  assert.equal(result[2].comparison?.isPartial, true);
  contiguous(result, current);
});

test('long and all-time windows require known starts and use at most the requested number of month buckets', () => {
  const unbounded = resolvePackagingDateRange({ ...opts, preset: 'all_time' });
  assert.deepEqual(buildPackagingTrendBuckets(unbounded.current, unbounded.comparison, opts.timeZone), []);
  const { current, comparison } = resolvePackagingDateRange({ ...opts, preset: 'all_time', allTimeStart: '2024-01-31' });
  const result = buildPackagingTrendBuckets(current, comparison, opts.timeZone, 12);
  assert.ok(result.length > 1 && result.length <= 12);
  assert.ok(result.every(bucket => bucket.granularity === 'month' && bucket.comparison === null));
  contiguous(result, current);
});

test('calendar month buckets use the original anchor when a short month clamps it', () => {
  const result = resolvePackagingDateRange({
    ...opts, preset: 'custom', customStart: '2024-01-31', customEnd: '2024-06-08', comparison: 'none',
  });
  const buckets = buildPackagingTrendBuckets(result.current, result.comparison, opts.timeZone);
  assert.deepEqual(buckets.map(bucket => bucket.current.startDate), [
    '2024-01-31', '2024-02-29', '2024-03-31', '2024-04-30', '2024-05-31',
  ]);
  contiguous(buckets, result.current);
});

test('an empty current period returns no fabricated buckets and a single bucket is permitted', () => {
  const empty = resolvePackagingDateRange({ ...opts, preset: 'today', now: '2026-12-04T18:30:00Z' });
  assert.deepEqual(buildPackagingTrendBuckets(empty.current, empty.comparison, opts.timeZone), []);
  const rolling = resolvePackagingDateRange({ ...opts, preset: 'rolling_90' });
  const one = buildPackagingTrendBuckets(rolling.current, rolling.comparison, opts.timeZone, 1);
  assert.equal(one.length, 1);
  contiguous(one, rolling.current);
  assert.throws(() => buildPackagingTrendBuckets(rolling.current, null, opts.timeZone, 0), RangeError);
});

