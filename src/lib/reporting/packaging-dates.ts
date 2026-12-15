/**
 * Civil-date reporting windows. Convert to UTC only at the query boundary:
 * SQL filters are >= startUtc and < endUtc. A null start means no lower bound.
 */
export const PACKAGING_DATE_PRESETS = [
  'today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month',
  'this_quarter', 'last_quarter', 'this_year', 'last_year', 'ytd', 'fiscal_ytd',
  'this_fiscal_year', 'last_fiscal_year', 'rolling_7', 'rolling_14', 'rolling_28',
  'rolling_30', 'rolling_60', 'rolling_90', 'all_time', 'custom',
] as const;
export type PackagingDatePreset = (typeof PACKAGING_DATE_PRESETS)[number];
export const PACKAGING_COMPARISONS = ['none', 'previous', 'wow', 'mom', 'qoq', 'yoy', 'custom'] as const;
export type PackagingComparison = (typeof PACKAGING_COMPARISONS)[number];

export type PackagingDateWindow = {
  startUtc: string | null;
  endUtc: string;
  startDate: string | null;
  endDate: string;
  label: string;
  isPartial: boolean;
};
export type PackagingDateOptions = {
  preset: PackagingDatePreset;
  timeZone: string;
  now?: string | Date;
  customStart?: string;
  customEnd?: string;
  fiscalYearStartMonth?: number;
  comparison?: PackagingComparison;
  comparisonStart?: string;
  comparisonEnd?: string;
  allTimeStart?: string;
};

type Civil = { year: number; month: number; day: number; hour: number; minute: number; second: number; millisecond: number };
type Window = { start: Civil | null; naturalEnd: Civil; endMs: number; isPartial: boolean };
type Step = { days: number } | { months: number };
const DAY = 86_400_000;
const zero = { hour: 0, minute: 0, second: 0, millisecond: 0 };
const display = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const rollingDays = { rolling_7: 7, rolling_14: 14, rolling_28: 28, rolling_30: 30, rolling_60: 60, rolling_90: 90 } as const;

function epoch(c: Civil): number {
  // Date.UTC treats years 0..99 as 1900..1999; explicitly set the full year.
  const d = new Date(0);
  d.setUTCFullYear(c.year, c.month - 1, c.day);
  d.setUTCHours(c.hour, c.minute, c.second, c.millisecond);
  return d.getTime();
}
function utcFields(ms: number): Civil {
  const d = new Date(ms);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds(), millisecond: d.getUTCMilliseconds() };
}
function atMidnight(c: Civil): Civil { return { ...c, ...zero }; }
function onDate(year: number, month: number, day = 1): Civil { return { year, month, day, ...zero }; }
function addDays(c: Civil, days: number): Civil { return utcFields(epoch(c) + days * DAY); }
function addMonths(c: Civil, months: number): Civil {
  const index = c.year * 12 + c.month - 1 + months;
  const year = Math.floor(index / 12);
  const month = ((index % 12) + 12) % 12 + 1;
  const lastDay = utcFields(epoch(onDate(year, month + 1, 0))).day;
  return { ...c, year, month, day: Math.min(c.day, lastDay) };
}
function shift(c: Civil, step: Step): Civil { return 'days' in step ? addDays(c, step.days) : addMonths(c, step.months); }

function isoDate(c: Civil): string {
  return [String(c.year).padStart(4, '0'), String(c.month).padStart(2, '0'), String(c.day).padStart(2, '0')].join('-');
}
function parseDate(value: string | undefined, field: string): Civil {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new RangeError(field + ' must be YYYY-MM-DD');
  const [year, month, day] = value.split('-').map(Number);
  const c = onDate(year, month, day);
  if (year < 1 || isoDate(utcFields(epoch(c))) !== value) throw new RangeError(field + ' is not a valid calendar date');
  return c;
}
function createClock(timeZone: string) {
  if (!timeZone) throw new RangeError('An organization time zone is required');
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    fractionalSecondDigits: 3,
  });
  function toLocal(ms: number): Civil {
    const parts = Object.fromEntries(f.formatToParts(ms).map((part) => [part.type, Number(part.value)]));
    return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour, minute: parts.minute, second: parts.second, millisecond: parts.fractionalSecond };
  }
  function toInstant(c: Civil): number {
    const target = epoch(c);
    // Sample either side of a change, then round-trip candidate offsets. For
    // repeated times use the earlier instant; for missing times move forward.
    const offsets = new Set([-2, -1, 0, 1, 2].map((delta) => {
      const sample = target + delta * DAY;
      return epoch(toLocal(sample)) - sample;
    }));
    let earliest = Infinity;
    let next = { instant: Infinity, local: Infinity };
    for (const offset of offsets) {
      const instant = target - offset;
      const local = epoch(toLocal(instant));
      if (local === target) earliest = Math.min(earliest, instant);
      if (local > target && (local < next.local || (local === next.local && instant < next.instant))) next = { instant, local };
    }
    if (Number.isFinite(earliest)) return earliest;
    if (Number.isFinite(next.instant)) return next.instant;
    throw new RangeError('Cannot resolve reporting time in the organization time zone');
  }
  return { toLocal, toInstant };
}

/** Upcoming window includes the rest of today and six more local calendar days. */
export function packagingCalendarQueueHorizon(timeZone: string, now: Date) {
  const instant = now.getTime();
  if (!Number.isFinite(instant)) throw new RangeError('A valid queue timestamp is required');
  const clock = createClock(timeZone);
  const today = atMidnight(clock.toLocal(instant));
  return {
    todayEndUtc: new Date(clock.toInstant(addDays(today, 1))).toISOString(),
    nextSevenEndUtc: new Date(clock.toInstant(addDays(today, 7))).toISOString(),
  };
}

export function resolvePackagingDateRange(options: PackagingDateOptions): { current: PackagingDateWindow; comparison: PackagingDateWindow | null } {
  const clock = createClock(options.timeZone);
  if (typeof options.now === 'string' && !/(?:Z|[+-]\d{2}:\d{2})$/i.test(options.now)) {
    throw new RangeError('Now must be an absolute timestamp with a time zone');
  }
  const now = options.now === undefined ? Date.now() : typeof options.now === 'string' ? Date.parse(options.now) : options.now.getTime();
  if (!Number.isFinite(now)) throw new RangeError('Now is not a valid instant');
  const fiscalMonth = options.fiscalYearStartMonth ?? 1;
  if (!Number.isInteger(fiscalMonth) || fiscalMonth < 1 || fiscalMonth > 12) {
    throw new RangeError('Fiscal start month must be a whole number from 1 to 12');
  }
  const localNow = clock.toLocal(now);
  const today = atMidnight(localNow);
  const tomorrow = addDays(today, 1);
  const weekdaysSinceMonday = (new Date(epoch(today)).getUTCDay() + 6) % 7;
  const week = addDays(today, -weekdaysSinceMonday);
  const month = onDate(today.year, today.month);
  const quarter = onDate(today.year, 3 * Math.floor((today.month - 1) / 3) + 1);
  const year = onDate(today.year, 1);
  const fiscal = onDate(today.year - (today.month < fiscalMonth ? 1 : 0), fiscalMonth);

  function window(start: Civil | null, naturalEnd: Civil): Window {
    const naturalMs = clock.toInstant(naturalEnd);
    const endMs = Math.min(naturalMs, now);
    if (start && clock.toInstant(start) > endMs) throw new RangeError('Report start is after the available end');
    return { start, naturalEnd, endMs, isPartial: naturalMs > now };
  }
  function custom(startValue: string | undefined, endValue: string | undefined, field: string): Window {
    const start = parseDate(startValue, field + ' start');
    const end = parseDate(endValue, field + ' end');
    if (epoch(start) > epoch(end)) throw new RangeError(field + ' end must not precede start');
    return window(start, addDays(end, 1));
  }

  let current: Window;
  let back: Step | null = null;
  switch (options.preset) {
    case 'today': current = window(today, tomorrow); back = { days: -1 }; break;
    case 'yesterday': current = window(addDays(today, -1), today); back = { days: -1 }; break;
    case 'this_week': current = window(week, addDays(week, 7)); back = { days: -7 }; break;
    case 'last_week': current = window(addDays(week, -7), week); back = { days: -7 }; break;
    case 'this_month': current = window(month, addMonths(month, 1)); back = { months: -1 }; break;
    case 'last_month': current = window(addMonths(month, -1), month); back = { months: -1 }; break;
    case 'this_quarter': current = window(quarter, addMonths(quarter, 3)); back = { months: -3 }; break;
    case 'last_quarter': current = window(addMonths(quarter, -3), quarter); back = { months: -3 }; break;
    case 'this_year':
    case 'ytd': current = window(year, addMonths(year, 12)); back = { months: -12 }; break;
    case 'last_year': current = window(addMonths(year, -12), year); back = { months: -12 }; break;
    case 'fiscal_ytd':
    case 'this_fiscal_year': current = window(fiscal, addMonths(fiscal, 12)); back = { months: -12 }; break;
    case 'last_fiscal_year': current = window(addMonths(fiscal, -12), fiscal); back = { months: -12 }; break;
    case 'all_time': current = window(options.allTimeStart ? parseDate(options.allTimeStart, 'All-time start') : null, tomorrow); break;
    case 'custom': {
      current = custom(options.customStart, options.customEnd, 'Report range');
      back = { days: -(epoch(current.naturalEnd) - epoch(current.start!)) / DAY };
      break;
    }
    default: {
      const days = rollingDays[options.preset];
      if (!days) throw new RangeError('Unknown report date preset');
      current = window(addDays(today, 1 - days), tomorrow);
      back = { days: -days };
    }
  }

  function serialize(w: Window): PackagingDateWindow {
    const startMs = w.start ? clock.toInstant(w.start) : null;
    const lastInstant = startMs === null ? w.endMs - 1 : Math.max(startMs, w.endMs - 1);
    const end = clock.toLocal(lastInstant);
    const startDate = w.start ? isoDate(w.start) : null;
    const endDate = isoDate(end);
    const endLabel = display.format(epoch(end));
    const label = !w.start ? 'All time through ' + endLabel
      : startDate === endDate ? endLabel : display.format(epoch(w.start)) + ' – ' + endLabel;
    return { startUtc: startMs === null ? null : new Date(startMs).toISOString(), endUtc: new Date(w.endMs).toISOString(), startDate, endDate, label, isPartial: w.isPartial };
  }

  let compare: Window | null = null;
  const comparison = options.comparison ?? 'previous';
  if (comparison === 'custom') compare = custom(options.comparisonStart, options.comparisonEnd, 'Comparison range');
  else if (comparison !== 'none' && current.start && back) {
    const step = comparison === 'previous' ? back : comparison === 'wow' ? { days: -7 }
      : comparison === 'mom' ? { months: -1 } : comparison === 'qoq' ? { months: -3 }
        : comparison === 'yoy' ? { months: -12 } : null;
    if (!step) throw new RangeError('Unknown report comparison');
    const start = shift(current.start, step);
    let naturalEnd = shift(current.naturalEnd, step);
    // Month shifts can clamp both boundaries onto the same date.
    if (epoch(naturalEnd) <= epoch(start)) naturalEnd = addDays(start, 1);
    compare = window(start, naturalEnd);
    if (current.isPartial) {
      // Match the time elapsed within the period on the wall clock, rather
      // than treating 23- and 25-hour days as anomalous across DST changes.
      const elapsed = epoch(clock.toLocal(current.endMs)) - epoch(current.start);
      const alignedEnd = clock.toInstant(utcFields(epoch(start) + elapsed));
      const endMs = Math.min(compare.endMs, Math.max(clock.toInstant(start), alignedEnd));
      compare = { ...compare, endMs, isPartial: compare.isPartial || endMs < clock.toInstant(naturalEnd) };
    }
  }
  return { current: serialize(current), comparison: compare ? serialize(compare) : null };
}

/** A zero or missing baseline has no meaningful percentage change. */
export function comparePackagingValues(current: number, baseline: number | null): {
  absoluteChange: number | null; percentageChange: number | null; baselineIsZero: boolean;
} {
  if (!Number.isFinite(current) || (baseline !== null && !Number.isFinite(baseline))) throw new RangeError('Report values must be finite');
  const absoluteChange = baseline === null ? null : current - baseline;
  return {
    absoluteChange,
    percentageChange: baseline !== null && baseline !== 0 ? (current - baseline) / Math.abs(baseline) * 100 : null,
    baselineIsZero: baseline === 0,
  };
}

