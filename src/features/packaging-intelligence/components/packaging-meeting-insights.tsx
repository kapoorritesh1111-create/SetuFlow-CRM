import type { summarizePackagingFollowups } from '@/lib/reporting/packaging-followups';
import type { summarizePackagingMeetings } from '@/lib/reporting/packaging-meetings';
import { workspacePanelClass, workspaceInsetClass } from '@/components/ui/workspace-surfaces';

type Followups = ReturnType<typeof summarizePackagingFollowups>;
const number = new Intl.NumberFormat('en-IN');
function Item({ label, value }: { label: string; value: number | null }) {
  return <div className={`${workspaceInsetClass} min-w-0 p-3`}>
    <dt className="text-small text-content-muted">{label}</dt>
    <dd className="font-semibold tabular-nums">{value === null ? 'Unavailable' : number.format(value)}</dd>
  </div>;
}
export function PackagingMeetingInsights({ meetings, followups }: {
  meetings: ReturnType<typeof summarizePackagingMeetings> | null;
  followups: [Followups, Followups] | null;
}) {
  return <section className={`${workspacePanelClass} min-w-0 p-5`} aria-label="Meetings and follow-up evidence">
    <h2 className="text-section font-semibold text-content-primary">Meetings & follow-ups</h2>
    <p className="mt-1 text-small text-content-muted">Upcoming and overdue use the current queue. Recorded completions use the selected period.</p>
    <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
      <Item label="Meetings upcoming" value={meetings?.all.queue.upcoming ?? null} />
      <Item label="Remaining today" value={meetings?.all.queue.upcomingToday ?? null} />
      <Item label="Next 7 calendar days" value={meetings?.all.queue.upcomingNext7Days ?? null} />
      <Item label="Meeting outcomes overdue" value={meetings?.all.queue.outcomeOverdue ?? null} />
      <Item label="Meetings completed" value={meetings?.all.period.completed ?? null} />
      <Item label="Meetings cancelled" value={meetings?.all.period.cancelled ?? null} />
      <Item label="No shows" value={meetings?.all.period.noShow ?? null} />
      <Item label="Meetings rescheduled" value={meetings?.all.period.rescheduled ?? null} />
      <Item label="Walk-ins recorded" value={meetings?.all.period.walkIn ?? null} />
      <Item label="Inbound-linked meetings created" value={meetings?.inbound?.period.created ?? null} />
      <Item label="CRM follow-ups overdue" value={followups?.[0]?.overdueNow ?? null} />
      <Item label="Inbound follow-ups overdue" value={followups?.[1]?.overdueNow ?? null} />
      <Item label="CRM follow-ups completed" value={followups?.[0]?.completedInPeriod ?? null} />
      <Item label="Inbound follow-ups completed" value={followups?.[1]?.completedInPeriod ?? null} />
    </dl>
  </section>;
}
