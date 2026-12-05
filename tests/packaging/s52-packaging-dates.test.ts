import { packagingCalendarQueueHorizon } from '../../src/lib/reporting/packaging-dates';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PACKAGING_COMPARISONS, PACKAGING_DATE_PRESETS, comparePackagingValues, resolvePackagingDateRange } from '../../src/lib/reporting/packaging-dates';

const resolve = (preset: Parameters<typeof resolvePackagingDateRange>[0]['preset'],
  others: Partial<Parameters<typeof resolvePackagingDateRange>[0]> = {}) =>
  resolvePackagingDateRange({ preset, timeZone: 'Asia/Kolkata', now: '2026-12-05T06:00:00Z', ...others });

test('Indian reporting day uses local midnight, actual time, and equal elapsed comparison', () => {
  const { current, comparison } = resolve('today');
  assert.deepEqual(current, {
    startUtc: '2026-12-04T18:30:00.000Z', endUtc: '2026-12-05T06:00:00.000Z',
    startDate: '2026-12-05', endDate: '2026-12-05', label: '5 Dec 2026', isPartial: true,
  });
  assert.equal(comparison?.startUtc, '2026-12-03T18:30:00.000Z');
  assert.equal(comparison?.endUtc, '2026-12-04T06:00:00.000Z');
  assert.equal(comparison?.label, '4 Dec 2026');
  assert.equal(comparison?.isPartial, true);
});

test('weeks begin on Monday and keep whole previous calendar weeks', () => {
  const { current, comparison } = resolve('last_week');
  assert.equal(current.startDate, '2026-11-23');
  assert.equal(current.endDate, '2026-11-29');
  assert.equal(current.endUtc, '2026-11-29T18:30:00.000Z');
  assert.equal(comparison?.startDate, '2026-11-16');
  assert.equal(comparison?.endDate, '2026-11-22');
  const partial = resolve('this_week', { comparison: 'wow' });
  assert.equal(partial.current.startDate, '2026-11-30');
  assert.equal(partial.comparison?.endUtc, '2026-11-28T06:00:00.000Z');
});

test('calendar months and quarters use leap/month-end boundaries', () => {
  const prev = resolve('last_month', { now: '2024-03-10T06:00:00Z' });
  assert.equal(prev.current.label, '1 Feb 2024 – 29 Feb 2024');
  assert.equal(prev.current.endUtc, '2024-02-29T18:30:00.000Z');
  assert.equal(prev.comparison?.label, '1 Jan 2024 – 31 Jan 2024');
  const partial = resolve('this_month', { now: '2023-03-31T12:00:00Z', comparison: 'mom' });
  assert.equal(partial.comparison?.endDate, '2023-02-28');
  assert.equal(partial.comparison?.isPartial, false);
  const q = resolve('last_quarter', { now: '2025-01-02T10:00:00Z', comparison: 'qoq' });
  assert.equal(q.current.label, '1 Oct 2024 – 31 Dec 2024');
  assert.equal(q.comparison?.label, '1 Jul 2024 – 30 Sept 2024');
});

test('rolling windows include the current partial day and use previous local dates', () => {
  for (const days of [7, 14, 28, 30, 60, 90] as const) {
    const { current, comparison } = resolve('rolling_' + days as 'rolling_7');
    assert.equal((Date.parse(current.endDate) - Date.parse(current.startDate!)) / 86_400_000 + 1, days);
    assert.equal((Date.parse(current.startDate!) - Date.parse(comparison!.startDate!)) / 86_400_000, days);
    assert.equal(current.endUtc, '2026-12-05T06:00:00.000Z');
    assert.equal(comparison?.isPartial, true);
  }
});

test('DST boundaries produce a 23/25-hour day without moving day labels', () => {
  for (const [now, hours] of [['2026-03-09T15:00:00Z', 23], ['2026-11-02T15:00:00Z', 25]] as const) {
    const { current, comparison } = resolve('yesterday', { now, timeZone: 'America/New_York' });
    assert.equal((Date.parse(current.endUtc) - Date.parse(current.startUtc!)) / 3_600_000, hours);
    assert.equal((Date.parse(comparison!.endUtc) - Date.parse(comparison!.startUtc!)) / 3_600_000, 24);
  }
  const { comparison } = resolve('today', { now: '2026-03-09T06:30:00Z', timeZone: 'America/New_York' });
  // 02:30 on the prior local day falls in the spring-forward gap.
  assert.equal(comparison?.endUtc, '2026-03-08T07:30:00.000Z');
});

test('fiscal starts are configurable, prior periods match elapsed days, year presets exist', () => {
  const range = resolve('fiscal_ytd', { now: '2026-02-15T06:00:00Z', fiscalYearStartMonth: 4 });
  assert.equal(range.current.startDate, '2025-04-01');
  assert.equal(range.comparison?.startDate, '2024-04-01');
  assert.equal(range.comparison?.endUtc, '2025-02-15T06:00:00.000Z');
  assert.equal(resolve('ytd', { comparison: 'yoy' }).comparison?.startDate, '2025-01-01');
  assert.equal(resolve('last_year').current.label, '1 Jan 2025 – 31 Dec 2025');
  assert.throws(() => resolve('fiscal_ytd', { fiscalYearStartMonth: 0 }), RangeError);
});

test('custom dates use inclusive date inputs but exclusive UTC query edges', () => {
  const result = resolve('custom', {
    customStart: '2026-11-06', customEnd: '2026-12-03',
    comparison: 'custom', comparisonStart: '2026-10-09', comparisonEnd: '2026-11-05',
  });
  assert.equal(result.current.startUtc, '2026-11-05T18:30:00.000Z');
  assert.equal(result.current.endUtc, '2026-12-03T18:30:00.000Z');
  assert.equal(result.comparison?.endUtc, result.current.startUtc);
  assert.equal(result.current.isPartial, false);
  for (const fields of [
    { customStart: '2026-02-29', customEnd: '2026-03-01' },
    { customStart: '2026-04-31', customEnd: '2026-05-03' },
    { customStart: '2026-11-30', customEnd: '2026-11-01' },
    { customStart: '2026-12-10', customEnd: '2026-12-14' },
    { customStart: '2026-12-01T12:00', customEnd: '2026-12-03' },
  ]) assert.throws(() => resolve('custom', fields), RangeError);
  assert.throws(() => resolve('today', { timeZone: 'Not/AZone' }), RangeError);
  assert.throws(() => resolve('today', { now: '2026-12-05T12:00' }), RangeError);
});

test('all-time omits the lower bound and has no automatic comparison', () => {
  const { current, comparison } = resolve('all_time');
  assert.equal(current.startUtc, null);
  assert.equal(current.endUtc, '2026-12-05T06:00:00.000Z');
  assert.equal(comparison, null);
  assert.equal(resolve('all_time', { allTimeStart: '2024-01-01' }).current.startUtc, '2023-12-31T18:30:00.000Z');
});

test('midnight current period is empty without showing the previous day', () => {
  const { current, comparison } = resolve('today', { now: '2026-12-04T18:30:00Z' });
  assert.equal(current.startUtc, current.endUtc);
  assert.equal(current.startDate, current.endDate);
  assert.equal(comparison?.startUtc, comparison?.endUtc);
});

test('every defined preset and comparison builds a valid window', () => {
  for (const preset of PACKAGING_DATE_PRESETS) for (const comparison of PACKAGING_COMPARISONS) {
    const range = resolve(preset, {
      comparison, customStart: '2026-11-01', customEnd: '2026-11-30',
      comparisonStart: '2026-10-01', comparisonEnd: '2026-10-31',
    });
    for (const { startUtc, endUtc } of [range.current, range.comparison].filter((w): w is NonNullable<typeof w> => w !== null)) {
      assert.ok(!startUtc || Date.parse(endUtc) >= Date.parse(startUtc));
    }
  }
});

test('deltas retain absolute direction and never emit a fake percent for zero baselines', () => {
  assert.deepEqual(comparePackagingValues(10, 4), { absoluteChange: 6, percentageChange: 150, baselineIsZero: false });
  assert.deepEqual(comparePackagingValues(3, 10), { absoluteChange: -7, percentageChange: -70, baselineIsZero: false });
  assert.deepEqual(comparePackagingValues(4, 0), { absoluteChange: 4, percentageChange: null, baselineIsZero: true });
  assert.deepEqual(comparePackagingValues(0, 0), { absoluteChange: 0, percentageChange: null, baselineIsZero: true });
  assert.deepEqual(comparePackagingValues(4, null), { absoluteChange: null, percentageChange: null, baselineIsZero: false });
});


test('upcoming queue horizon uses local date boundaries across midnight and DST', () => {
  assert.deepEqual(packagingCalendarQueueHorizon('Asia/Kolkata', new Date('2026-12-05T18:30:00.000Z')), {
    todayEndUtc: '2026-12-06T18:30:00.000Z', nextSevenEndUtc: '2026-12-12T18:30:00.000Z',
  });
  assert.deepEqual(packagingCalendarQueueHorizon('America/New_York', new Date('2026-03-08T05:30:00.000Z')), {
    todayEndUtc: '2026-03-09T04:00:00.000Z', nextSevenEndUtc: '2026-03-15T04:00:00.000Z',
  });
});
