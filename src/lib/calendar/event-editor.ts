import { roundCalendarInstant } from './display-timezone';
import { dateTimeLocalValue } from './recurrence';

export const CALENDAR_EVENT_DEFAULT_DURATION_MS = 30 * 60_000;
const MEET_MAX_DURATION_MS = 4 * 60 * 60_000;

// A toolbar click (or opening a past grid slot) should not prefill a time the
// organizer cannot use for a new Meet. Keep intentional future selections.
export function newCalendarEventStart(requested: Date, timezone: string, now = Date.now()) {
  if (+requested >= now + 60_000) return requested;
  const safe = new Date(now + 60_000);
  safe.setUTCSeconds(0, 0);
  if (+safe < now + 60_000) safe.setUTCMinutes(safe.getUTCMinutes() + 1);
  return roundCalendarInstant(safe, timezone);
}

export function calendarEventDuration(start: Date | null, end: Date | null) {
  return start && end && +end > +start ? +end - +start : CALENDAR_EVENT_DEFAULT_DURATION_MS;
}

export function nativeMeetingTimeError(start: Date | null, end: Date | null, reference?: { now: number; timezone: string }) {
  if (!start || !end || !Number.isFinite(+start) || !Number.isFinite(+end)) {
    return 'Enter a valid start and end time in the meeting time zone.';
  }
  if (+end <= +start) return 'End time must be after start time.';
  if (reference) {
    // Compare organizer-local clock hours rather than UTC hour buckets. This also
    // works in half-hour/quarter-hour zones; parsed dates already reject DST gaps.
    const { now, timezone } = reference;
    if (dateTimeLocalValue(start, timezone).slice(0, 13) < dateTimeLocalValue(new Date(now), timezone).slice(0, 13)) {
      return 'Start in the current hour or later in the meeting time zone.';
    }
    if (+end <= now) return 'End time must be in the future.';
  }
  if (+end - +start > MEET_MAX_DURATION_MS) return 'SETU meetings can last up to four hours. Choose an earlier end time.';
  return null;
}
