export const STARK_WORK_TIME_ZONE = 'Asia/Kolkata';
const STARK_ORG = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const TEAM_ROLES = new Set(['owner', 'admin', 'manager']);
const calDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: STARK_WORK_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});

export function starkWorkBounds(now: Date) {
  const parts = Object.fromEntries(calDay.formatToParts(now).map(({ type, value }) => [type, value]));
  const { year, month, day } = parts;
  // The modern Kolkata calendar has a fixed UTC+05:30 offset.
  const start = Date.parse(`${year}-${month}-${day}T00:00:00+05:30`);
  return {
    now: now.toISOString(),
    start: new Date(start).toISOString(),
    end: new Date(start + 86_400_000).toISOString(),
    monthStart: new Date(`${year}-${month}-01T00:00:00+05:30`).toISOString(),
    monthEnd: new Date(Date.UTC(Number(year), Number(month), 1) - 19_800_000).toISOString(),
  };
}

export function inboundWorkStatus(work: unknown) {
  return work === 'followups-today' ? 'due_today' : work === 'overdue' ? 'overdue' : undefined;
}

export function canSeeStarkMeetingTeam(roles: readonly unknown[]) {
  return roles.some(role => TEAM_ROLES.has(String(role).toLowerCase()));
}

// One query definition for both the badge and the paged drilldown. Only explicit
// sales meetings with affirmative scheduled status qualify for open queues.
export function starkMeetingQuery(
  db: any, access: { orgId: string; userId: string; roles: readonly unknown[] },
  view: string, now: Date, columns: string, head = false,
) {
  if (access.orgId !== STARK_ORG || !access.userId) throw new Error('Stark workspace required.');
  const bounds = starkWorkBounds(now);
  let query = db.from('calendar_events').select(columns, { count: 'exact', head })
    .eq('organization_id', access.orgId).eq('meeting_metadata->>sales_meeting', 'true');
  if (!canSeeStarkMeetingTeam(access.roles)) query = query.eq('owner_user_id', access.userId);
  if (view === 'today' || view === 'upcoming' || view === 'awaiting') {
    query = query.in('meeting_metadata->>meeting_status', ['scheduled','rescheduled'])
      .or('status.is.null,status.not.in.(cancelled,canceled)');
  }
  if (view === 'today') return query.gte('starts_at', bounds.start).lt('starts_at', bounds.end);
  if (view === 'upcoming') return query.gte('starts_at', bounds.now);
  if (view === 'awaiting') return query.lt('ends_at', bounds.now);
  if (view === 'no-show') return query.eq('meeting_metadata->>meeting_status', 'no_show');
  return query;
}

export function starkCrmFollowUpQuery(
  db: any, access: { orgId: string; userId: string; roles: readonly unknown[] },
  status: 'due_today' | 'overdue', now: Date, head = false,
) {
  if (access.orgId !== STARK_ORG || !access.userId) throw new Error('Stark workspace required.');
  const bounds = starkWorkBounds(now);
  const columns = head ? 'id,leads!inner(id)' : 'id,lead_id,scheduled_at,leads!inner(id,company_name,contact_name)';
  let query = db.from('lead_follow_ups').select(columns, { count: 'exact', head })
    .eq('organization_id', access.orgId).eq('leads.organization_id', access.orgId).eq('status', 'scheduled');
  const isFieldSales = access.roles.some(role => String(role).toLowerCase() === 'field_sales');
  if (isFieldSales) {
    query = query.or(`coordinator_user_id.eq.${access.userId},and(owner_user_id.eq.${access.userId},or(source_type.not.ilike.interakt,source_type.is.null))`, { referencedTable: 'leads' });
  } else if (!canSeeStarkMeetingTeam(access.roles)) {
    query = query.or(`owner_user_id.eq.${access.userId},coordinator_user_id.eq.${access.userId}`, { referencedTable: 'leads' });
  }
  return status === 'due_today'
    ? query.gte('scheduled_at', bounds.start).lt('scheduled_at', bounds.end)
    : query.lt('scheduled_at', bounds.now);
}
