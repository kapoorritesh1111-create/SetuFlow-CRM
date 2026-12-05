import { resolvePackagingDateRange, type PackagingDateWindow } from './packaging-dates';

export type PackagingTrendInterval = {
  startUtc: string;
  endUtc: string;
  startDate: string;
  endDate: string;
  label: string;
  isPartial: boolean;
};

export type PackagingTrendBucket = {
  label: string;
  granularity: 'hour' | 'day' | 'week' | 'month';
  current: PackagingTrendInterval;
  comparison: PackagingTrendInterval | null;
};

const HOUR = 3_600_000;
const CIVIL_DAY_MS = 24 * HOUR;

function civilDateKey(utcDate: number): string { return new Date(utcDate).toISOString().slice(0, 10); }
function civilDateMs(date: string): number { return Date.parse(date + 'T00:00:00Z'); }
function datePlusMonths(date: string, months: number): string {
  const origin = new Date(civilDateMs(date));
  const target = new Date(origin);
  target.setUTCDate(1);
  target.setUTCMonth(origin.getUTCMonth() + months);
  const monthEnd = new Date(target);
  monthEnd.setUTCMonth(target.getUTCMonth() + 1, 0);
  target.setUTCDate(Math.min(origin.getUTCDate(), monthEnd.getUTCDate()));
  return civilDateKey(target.getTime());
}
function monthIndex(date: string): number {
  const d = new Date(civilDateMs(date));
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
}

type Bounds = { start: number; end: number; firstDate: string; lastDate: string; isPartial: boolean };
function bounded(window: PackagingDateWindow | null): Bounds | null {
  if (!window?.startUtc || !window.startDate) return null;
  const start = Date.parse(window.startUtc);
  const end = Date.parse(window.endUtc);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) {
    throw new RangeError('Invalid trend window boundaries');
  }
  if (start === end) return null;
  return { start, end, firstDate: window.startDate, lastDate: window.endDate, isPartial: window.isPartial };
}

export function buildPackagingTrendBuckets(
  current: PackagingDateWindow,
  comparison: PackagingDateWindow | null,
  timeZone: string,
  maxBuckets = 12,
): PackagingTrendBucket[] {
  if (!Number.isInteger(maxBuckets) || maxBuckets < 1 || maxBuckets > 48) throw new RangeError('Choose 1 to 48 reporting buckets');
  const active = bounded(current);
  if (!active) return [];
  const prior = bounded(comparison);
  const civilFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone, calendar: 'iso8601', numberingSystem: 'latn', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3,
  });
  const dateLabel = new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric' });
  const timeLabel = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const offsetLabel = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'shortOffset' });
  const midnights = new Map<string, number>();

  function localFields(utc: number) {
    const parts = Object.fromEntries(civilFormatter.formatToParts(utc).map(p => [p.type, p.value]));
    return {
      date: [parts.year.padStart(4, '0'), parts.month, parts.day].join('-'),
      time: parts.hour + ':' + parts.minute + ':' + parts.second + '.' + parts.fractionalSecond,
    };
  }
  function wallTime(utc: number): number {
    const parts = localFields(utc);
    return Date.parse(parts.date + 'T' + parts.time + 'Z');
  }
  function midnight(date: string): number {
    const cached = midnights.get(date);
    if (cached !== undefined) return cached;
    const { current: day } = resolvePackagingDateRange({
      timeZone, preset: 'custom', customStart: date, customEnd: date, comparison: 'none',
      // Well after the selected local date even in zones with large UTC offsets.
      now: new Date(civilDateMs(date) + 2 * CIVIL_DAY_MS),
    });
    const value = Date.parse(day.startUtc!);
    midnights.set(date, value);
    return value;
  }
  function instantForWall(civil: number): number {
    const date = civilDateKey(civil);
    const a = midnight(date);
    const b = midnight(civilDateKey(civilDateMs(date) + CIVIL_DAY_MS));
    const options = new Set([wallTime(a) - a, wallTime(b) - b]);
    let earliest = Infinity;
    let shifted = Infinity;
    let shiftedWall = Infinity;
    for (const offset of options) {
      const utc = civil - offset;
      const wall = wallTime(utc);
      if (wall === civil) earliest = Math.min(earliest, utc);
      else if (wall > civil && (wall < shiftedWall || (wall === shiftedWall && utc < shifted))) {
        shifted = utc;
        shiftedWall = wall;
      }
    }
    // A repeated time always picks an exact match, not a shifted candidate.
    if (Number.isFinite(earliest)) return earliest;
    if (Number.isFinite(shifted)) return shifted;
    throw new RangeError('Cannot align a trend comparison in the organization time zone');
  }
  function interval(lo: number, hi: number, isPartial: boolean, hourly: boolean): PackagingTrendInterval {
    const first = localFields(lo).date;
    const last = localFields(hi - 1).date;
    const label = hourly ? timeLabel.format(lo)
      : first === last ? dateLabel.format(lo)
        : dateLabel.format(lo) + ' – ' + dateLabel.format(hi - 1);
    return { startUtc: new Date(lo).toISOString(), endUtc: new Date(hi).toISOString(), startDate: first, endDate: last, label, isPartial };
  }

  const days = Math.round((civilDateMs(active.lastDate) - civilDateMs(active.firstDate)) / CIVIL_DAY_MS) + 1;
  if (!Number.isFinite(days) || days < 1) throw new RangeError('Invalid trend calendar dates');
  const granularity = days === 1 ? 'hour' : days <= maxBuckets ? 'day' : days <= 84 ? 'week' : 'month';
  const step = granularity === 'hour' ? Math.max(1, Math.ceil((active.end - active.start) / HOUR / maxBuckets))
    : granularity === 'day' ? 1
      : granularity === 'week' ? 7 * Math.ceil(days / 7 / maxBuckets)
        : Math.ceil((monthIndex(active.lastDate) - monthIndex(active.firstDate) + 1) / maxBuckets);

  function boundary(range: Bounds, index: number): number {
    if (index === 0) return range.start;
    if (granularity === 'hour') return range.start + index * step * HOUR;
    const date = granularity === 'month' ? datePlusMonths(range.firstDate, index * step)
      : civilDateKey(civilDateMs(range.firstDate) + index * step * CIVIL_DAY_MS);
    return midnight(date);
  }

  const buckets: PackagingTrendBucket[] = [];
  for (let index = 0; index < maxBuckets; index++) {
    const lo = boundary(active, index);
    if (lo >= active.end) break;
    const naturalHi = boundary(active, index + 1);
    const hi = Math.min(active.end, naturalHi);
    // Some time zones have skipped an entire civil date. Never emit an empty bucket.
    if (hi <= lo) continue;
    const truncated = hi < naturalHi;
    const slice = interval(lo, hi, truncated || (hi === active.end && active.isPartial), granularity === 'hour');
    let paired: PackagingTrendInterval | null = null;
    if (prior) {
      const priorLo = boundary(prior, index);
      if (priorLo < prior.end) {
        const priorNaturalHi = boundary(prior, index + 1);
        let priorHi = Math.min(priorNaturalHi, prior.end);
        if (truncated) {
          const alignedHi = granularity === 'hour' ? priorLo + hi - lo
            : instantForWall(wallTime(priorLo) + wallTime(hi) - wallTime(lo));
          priorHi = Math.min(priorHi, alignedHi);
        }
        if (priorHi > priorLo) paired = interval(
          priorLo, priorHi, priorHi < priorNaturalHi || (priorHi === prior.end && prior.isPartial), granularity === 'hour',
        );
      }
    }
    buckets.push({ label: slice.label, granularity, current: slice, comparison: paired });
  }

  if (granularity === 'hour') {
    // Fall-back repeats an hour. Distinguish those local labels by UTC offset.
    for (const key of ['current', 'comparison'] as const) {
      const counts = new Map<string, number>();
      for (const bucket of buckets) {
        const item = bucket[key];
        if (item) counts.set(item.label, (counts.get(item.label) ?? 0) + 1);
      }
      for (const bucket of buckets) {
        const item = bucket[key];
        if (!item || counts.get(item.label) === 1) continue;
        item.label = offsetLabel.format(Date.parse(item.startUtc));
        if (key === 'current') bucket.label = item.label;
      }
    }
  }
  return buckets;
}

