export type IcsPartStat = 'NEEDS-ACTION' | 'ACCEPTED' | 'TENTATIVE' | 'DECLINED';
export type IcsAttendee = {
  email: string;
  name?: string | null;
  role?: 'REQ-PARTICIPANT' | 'OPT-PARTICIPANT';
  partstat?: IcsPartStat;
};

export type IcsEvent = {
  uid: string;
  title: string;
  description?: string | null;
  location?: string | null;
  startsAt: string;
  endsAt: string;
  timezone?: string | null;
  isAllDay?: boolean;
  organizerEmail: string;
  organizerName: string;
  attendees: IcsAttendee[];
  meetingUrl?: string | null;
  sequence?: number;
  /** Server-owned event revision time for retry-stable invitation updates. */
  revisionTimestamp?: string;
  showAs?: string | null;
  recurrenceRule?: string | null;
  recurrenceId?: string | null;
};

const esc = (value: string) => value
  .replace(/\\/g, '\\\\')
  .replace(/\r?\n/g, '\\n')
  .replace(/,/g, '\\,')
  .replace(/;/g, '\\;');

const param = (value: string) => `"${value.replace(/(["\\])/g, '\\$1')}"`;
const utc = (value: string) => new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

function dateInZone(value: string, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(value));
  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value ?? '';
  return `${read('year')}${read('month')}${read('day')}`;
}

function nextDateValue(value: string) {
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return `${next.getUTCFullYear()}${String(next.getUTCMonth() + 1).padStart(2, '0')}${String(next.getUTCDate()).padStart(2, '0')}`;
}

function fold(line: string) {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let part = '', bytes = 0;
  for (const codepoint of line) {
    const width = encoder.encode(codepoint).length;
    if (bytes + width > 75) {
      parts.push(part);
      part = ' ';
      bytes = 1;
    }
    part += codepoint;
    bytes += width;
  }
  parts.push(part);
  return parts.join('\r\n');
}

function attendeeLine(attendee: IcsAttendee) {
  const role = attendee.role ?? 'REQ-PARTICIPANT';
  const partstat = attendee.partstat ?? 'NEEDS-ACTION';
  const cn = attendee.name?.trim() ? `;CN=${param(attendee.name.trim())}` : '';
  return `ATTENDEE${cn};ROLE=${role};RSVP=TRUE;PARTSTAT=${partstat}:mailto:${attendee.email.trim().toLowerCase()}`;
}

function outlookBusyStatus(showAs: string | null | undefined) {
  if (showAs === 'free') return 'FREE';
  if (showAs === 'tentative') return 'TENTATIVE';
  if (showAs === 'out_of_office') return 'OOF';
  return 'BUSY';
}

export function buildIcs(event: IcsEvent, method: 'REQUEST' | 'CANCEL' = 'REQUEST') {
  const timezone = event.timezone || 'UTC';
  const description = [event.description, event.meetingUrl ? `Join meeting: ${event.meetingUrl}` : null]
    .filter(Boolean)
    .join('\n\n');
  const isCancelled = method === 'CANCEL';
  const startDate = event.isAllDay ? dateInZone(event.startsAt, timezone) : '';
  const requestedEndDate = event.isAllDay ? dateInZone(event.endsAt, timezone) : '';
  const allDayEndDate = event.isAllDay && requestedEndDate > startDate ? requestedEndDate : nextDateValue(startDate);
  const dateLines = event.isAllDay
    ? [
        `DTSTART;VALUE=DATE:${startDate}`,
        `DTEND;VALUE=DATE:${allDayEndDate}`,
      ]
    : [`DTSTART:${utc(event.startsAt)}`, `DTEND:${utc(event.endsAt)}`];
  const recurrenceIdLine = event.recurrenceId
    ? event.isAllDay
      ? `RECURRENCE-ID;VALUE=DATE:${dateInZone(event.recurrenceId, timezone)}`
      : `RECURRENCE-ID:${utc(event.recurrenceId)}`
    : '';
  const recurrenceRuleLine = event.recurrenceRule && !event.recurrenceId
    ? `RRULE:${String(event.recurrenceRule).replace(/^RRULE:/i, '')}`
    : '';
  const transparent = event.showAs === 'free' ? 'TRANSPARENT' : 'OPAQUE';
  const now = event.revisionTimestamp ?? new Date().toISOString();

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Setu Flow//Setu Communications//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${method}`,
    `X-WR-TIMEZONE:${esc(timezone)}`,
    'BEGIN:VEVENT',
    `UID:${event.uid}@setuflowcrm.com`,
    recurrenceIdLine,
    recurrenceRuleLine,
    `SEQUENCE:${Math.max(0, Number(event.sequence ?? 0))}`,
    `DTSTAMP:${utc(now)}`,
    `LAST-MODIFIED:${utc(now)}`,
    ...dateLines,
    `SUMMARY:${esc(event.title)}`,
    `DESCRIPTION:${esc(description)}`,
    event.location ? `LOCATION:${esc(event.location)}` : '',
    event.meetingUrl ? `URL:${event.meetingUrl}` : '',
    `ORGANIZER;CN=${param(event.organizerName)}:mailto:${event.organizerEmail.trim().toLowerCase()}`,
    ...event.attendees.map(attendeeLine),
    `STATUS:${isCancelled ? 'CANCELLED' : 'CONFIRMED'}`,
    `TRANSP:${transparent}`,
    `X-MICROSOFT-CDO-BUSYSTATUS:${outlookBusyStatus(event.showAs)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].filter(Boolean);

  return `${lines.map(fold).join('\r\n')}\r\n`;
}
