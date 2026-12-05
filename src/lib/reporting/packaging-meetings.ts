/** S52-PBI-012: scoped sales-meeting evidence; no personal details are returned. */
export type PackagingMeetingHistoryEntry = {
  action?: string | null;
  at?: string | null;
  previous_starts_at?: string | null;
};
export type PackagingMeetingMetadata = {
  sales_meeting?: boolean | string | null;
  meeting_status?: string | null;
  booking_type?: string | null;
  completed_at?: string | null;
  status_updated_at?: string | null;
  reschedule_count?: number | null;
  history?: readonly PackagingMeetingHistoryEntry[] | null;
};
export type PackagingMeetingRow = {
  id: string;
  organization_id: string;
  status?: string | null;
  created_at?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  updated_at?: string | null;
  cancelled_at?: string | null;
  meeting_metadata?: PackagingMeetingMetadata | null;
};
export type PackagingMeetingLink = { organization_id: string; event_id: string; entity_type: string };
export type PackagingMeetingInput = {
  organizationId: string;
  events: readonly PackagingMeetingRow[];
  /** Pass null when the link source is unavailable rather than assume zero. */
  links: readonly PackagingMeetingLink[] | null;
  period: { startUtc: string | null; endUtc: string };
  nowUtc: string;
  /** Local midnight after today and after the seventh upcoming calendar day, in UTC. */
  todayEndUtc?: string | null;
  nextSevenEndUtc?: string | null;
};

export type PackagingMeetingRollup = {
  period: {
    created: number;
    booked: number;
    walkIn: number;
    unknownBookingType: number;
    /** Current start date falls in the period; includes records since cancelled. */
    scheduledStart: number;
    completed: number;
    cancelled: number;
    noShow: number;
    rescheduled: number;
    rescheduleActions: number;
  };
  queue: {
    total: number;
    upcoming: number;
    upcomingToday: number | null;
    upcomingNext7Days: number | null;
    outcomeOverdue: number;
    underway: number;
    completed: number;
    cancelled: number;
    noShow: number;
    missing: number;
  };
  evidence: {
    conflictingRows: number;
    undatedTerminalOutcome: number;
    incompleteRescheduleHistory: number;
  };
};

type TerminalStatus = 'completed' | 'cancelled' | 'no_show';
type MeetingStatus = TerminalStatus | 'scheduled' | 'unknown';

function instant(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function key(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase().replace(/[\s-]+/g, '_') : '';
}

function terminal(value: unknown): TerminalStatus | null {
  const status = key(value);
  if (status === 'completed') return 'completed';
  if (status === 'cancelled' || status === 'canceled') return 'cancelled';
  if (status === 'no_show') return 'no_show';
  return null;
}

function statusOf(event: PackagingMeetingRow): MeetingStatus {
  if (terminal(event.status) === 'cancelled') return 'cancelled';
  const status = key(event.meeting_metadata?.meeting_status);
  return terminal(status) ?? (status === 'scheduled' || status === 'rescheduled' ? 'scheduled' : 'unknown');
}

function readHistory(event: PackagingMeetingRow) {
  const raw = event.meeting_metadata?.history;
  return Array.isArray(raw) ? raw as readonly PackagingMeetingHistoryEntry[] : [];
}

function signature(event: PackagingMeetingRow): string {
  const meta = event.meeting_metadata;
  return JSON.stringify([
    statusOf(event), instant(event.starts_at), instant(event.ends_at), instant(event.created_at), instant(event.cancelled_at),
    key(meta?.booking_type), instant(meta?.completed_at), instant(meta?.status_updated_at), meta?.reschedule_count ?? null,
    readHistory(event).flatMap(entry => {
      if (!entry || typeof entry !== 'object') return [];
      const at = instant(entry.at);
      return at === null ? [] : [`${key(entry.action)}:${at}:${instant(entry.previous_starts_at) ?? ''}`];
    }).sort(),
  ]);
}

type UniqueMeeting = { id: string; event: PackagingMeetingRow; latest: number; conflict: boolean; signature: string };
function uniqueMeetings(input: PackagingMeetingInput): UniqueMeeting[] {
  const byId = new Map<string, UniqueMeeting>();
  for (const event of input.events) {
    const id = typeof event.id === 'string' ? event.id.trim() : '';
    if (!id || !input.organizationId || event.organization_id !== input.organizationId
      || ![true, 'true'].includes(event.meeting_metadata?.sales_meeting ?? false)) continue;
    const latest = instant(event.updated_at) ?? -Infinity;
    const prior = byId.get(id);
    if (prior && latest < prior.latest) continue;
    const evidenceSignature = signature(event);
    if (!prior || latest > prior.latest) byId.set(id, { id, event, latest, conflict: false, signature: evidenceSignature });
    else if (prior.signature !== evidenceSignature) prior.conflict = true;
  }
  return [...byId.values()];
}

function terminalDate(event: PackagingMeetingRow, status: TerminalStatus, asOf: number): number | null {
  const own = event.meeting_metadata;
  const direct = status === 'cancelled' ? instant(event.cancelled_at)
    : status === 'completed' ? instant(own?.completed_at) : null;
  if (direct !== null && direct <= asOf) return direct;
  let mostRecent: number | null = null;
  for (const entry of readHistory(event)) {
    if (terminal(entry?.action) !== status) continue;
    const at = instant(entry?.at);
    if (at !== null && at <= asOf && (mostRecent === null || at > mostRecent)) mostRecent = at;
  }
  if (mostRecent !== null) return mostRecent;
  // updated_at is not an outcome timestamp. Only trust status_updated_at for a matching terminal status.
  const stamped = terminal(own?.meeting_status) === status ? instant(own?.status_updated_at) : null;
  return stamped !== null && stamped <= asOf ? stamped : null;
}

export function summarizePackagingMeetings(input: PackagingMeetingInput): { all: PackagingMeetingRollup; inbound: PackagingMeetingRollup | null } {
  const now = instant(input.nowUtc);
  const start = input.period.startUtc === null ? -Infinity : instant(input.period.startUtc);
  const end = instant(input.period.endUtc);
  if (now === null || start === null || end === null || start > end) throw new Error('Invalid meeting report period.');
  const todayEnd = instant(input.todayEndUtc);
  const weekEnd = instant(input.nextSevenEndUtc);
  if ((input.todayEndUtc && (todayEnd === null || todayEnd <= now))
    || (input.nextSevenEndUtc && (weekEnd === null || weekEnd <= now))
    || (todayEnd !== null && weekEnd !== null && weekEnd < todayEnd)) throw new Error('Invalid meeting queue horizon.');
  const asOf = now;
  const inPeriod = (at: number | null): boolean => at !== null && at >= start && at < end;
  const items = uniqueMeetings(input);

  function rollup(selected: UniqueMeeting[]): PackagingMeetingRollup {
    const result: PackagingMeetingRollup = {
      period: { created: 0, booked: 0, walkIn: 0, unknownBookingType: 0, scheduledStart: 0, completed: 0,
        cancelled: 0, noShow: 0, rescheduled: 0, rescheduleActions: 0 },
      queue: { total: selected.length, upcoming: 0, upcomingToday: todayEnd !== null ? 0 : null,
        upcomingNext7Days: weekEnd !== null ? 0 : null, outcomeOverdue: 0, underway: 0, completed: 0,
        cancelled: 0, noShow: 0, missing: 0 },
      evidence: { conflictingRows: 0, undatedTerminalOutcome: 0, incompleteRescheduleHistory: 0 },
    };
    for (const row of selected) {
      if (row.conflict) {
        result.queue.missing++;
        result.evidence.conflictingRows++;
        continue;
      }
      const event = row.event;
      const meta = event.meeting_metadata;
      const created = instant(event.created_at);
      const scheduledStart = instant(event.starts_at);
      const actualEnd = instant(event.ends_at);
      if (created !== null && created <= asOf && inPeriod(created)) {
        result.period.created++;
        const booking = key(meta?.booking_type);
        if (booking === 'walk_in') result.period.walkIn++;
        else if (booking === 'scheduled') result.period.booked++;
        else result.period.unknownBookingType++;
      }
      if (inPeriod(scheduledStart)) result.period.scheduledStart++;

      const actionDates = new Map<string, number>();
      for (const entry of readHistory(event)) {
        if (key(entry?.action) !== 'rescheduled') continue;
        const at = instant(entry?.at);
        if (at !== null && at <= asOf) {
          actionDates.set(`${at}:${instant(entry?.previous_starts_at) ?? ''}`, at);
        }
      }
      const moves = [...actionDates.values()].filter(inPeriod).length;
      if (moves > 0) result.period.rescheduled++;
      result.period.rescheduleActions += moves;
      if (typeof meta?.reschedule_count === 'number' && meta.reschedule_count > actionDates.size) {
        result.evidence.incompleteRescheduleHistory++;
      }
      const status = statusOf(event);
      if (status === 'completed' || status === 'cancelled' || status === 'no_show') {
        const outcomeKey = status === 'no_show' ? 'noShow' : status;
        result.queue[outcomeKey]++;
        const outcome = terminalDate(event, status, asOf);
        if (outcome === null) result.evidence.undatedTerminalOutcome++;
        if (inPeriod(outcome)) result.period[outcomeKey]++;
      } else if (status !== 'scheduled' || scheduledStart === null || actualEnd === null || actualEnd <= scheduledStart) {
        result.queue.missing++;
      } else if (scheduledStart > asOf) {
        result.queue.upcoming++;
        if (todayEnd !== null && scheduledStart < todayEnd && result.queue.upcomingToday !== null) result.queue.upcomingToday++;
        if (weekEnd !== null && scheduledStart < weekEnd && result.queue.upcomingNext7Days !== null) result.queue.upcomingNext7Days++;
      } else if (actualEnd <= asOf) {
        result.queue.outcomeOverdue++;
      } else {
        result.queue.underway++;
      }
    }
    return result;
  }

  const inboundIds = input.links === null ? null : new Set(input.links.filter(link =>
    link.organization_id === input.organizationId && link.entity_type === 'inbound_lead',
  ).map(link => link.event_id));
  return { all: rollup(items), inbound: inboundIds === null ? null : rollup(items.filter(row => inboundIds.has(row.id))) };
}
