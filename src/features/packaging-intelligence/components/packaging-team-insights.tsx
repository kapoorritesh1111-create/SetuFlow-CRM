import type { summarizePackagingScorecard, PackagingScorecardCounts } from '@/lib/reporting/packaging-scorecard';
import { workspacePanelClass, workspaceInsetClass } from '@/components/ui/workspace-surfaces';

type Scorecard = ReturnType<typeof summarizePackagingScorecard>;
const metrics: Array<[keyof PackagingScorecardCounts, string]> = [
  ['inquiryQualified', 'Inbound leads qualified'], ['crmCreated', 'CRM created'],
  ['quoteCreated', 'Quotes created'], ['firstWin', 'First wins'], ['callAttempted', 'Inbound calls logged'],
];
const inboundMetrics: typeof metrics = [
  ['callAttempted','Calls attempted'],['callConnected','Connected'],['callUnanswered','No answer'],
  ['inquiryAssigned','New assignments'],['inquiryWorked','Inquiries worked'],['inquiryContacted','Inquiries contacted'],
  ['outboundMessage','Recorded human replies'],['inquiryConverted','Inbound converted'],['meetingCompleted','Inbound meetings completed'],
  ['inquiryQualified','Inbound qualified'],['firstWin','Inbound-origin first wins'],['followUpCompleted','Follow-ups completed'],
];
const number = new Intl.NumberFormat('en-IN');

function Count({ value }: { value: number | null }) {
  return value === null ? <span className="text-content-muted">Unavailable</span> : <>{number.format(value)}</>;
}
function ActivityTable({ rows, totals, caption, measures = metrics }: { rows: Scorecard['rows']; totals?: PackagingScorecardCounts; caption: string; measures?: typeof metrics }) {
  return <div className="mt-3 overflow-x-auto">
    <table className="w-full text-small">
      <caption className="sr-only">{caption}</caption>
      <thead><tr className="text-content-secondary"><th scope="col" className="py-2 text-left">Team member</th>
        {measures.map(([key, label]) => <th key={key} scope="col" className="px-2 py-2 text-right">{label}</th>)}</tr></thead>
      <tbody className="divide-y divide-line border-t border-line">
        {rows.map(row => <tr key={row.userId}><th scope="row" className="py-2 text-left font-medium">{row.label}</th>
          {measures.map(([key]) => <td key={key} className="px-2 py-2 text-right tabular-nums"><Count value={row.counts[key]} /></td>)}</tr>)}
        {totals ? <tr><th scope="row" className="py-2 text-left font-medium">Actor not identified</th>
          {measures.map(([key]) => <td key={key} className="px-2 py-2 text-right tabular-nums"><Count value={totals[key]} /></td>)}</tr> : null}
      </tbody>
    </table>
  </div>;
}

export function PackagingTeamInsights({ scorecard, inbound, workload, providers }: {
  scorecard: Scorecard | null;
  inbound: Scorecard | null;
  workload: { label: string; internalSupport: boolean; assigned: number; pending: number }[] | null;
  providers: { label: string; count: number }[] | null;
}) {
  return <section className="grid gap-4 xl:grid-cols-3" aria-label="Recorded reporting evidence">
    <div className={`${workspacePanelClass} min-w-0 p-5 xl:col-span-2`}>
      <h2 className="text-section font-semibold text-content-primary">Team activity</h2>
      <p className="mt-1 text-small text-content-muted">Counts use the recorded actor in each workflow, not today’s record owner. Observed activity is not a login count.</p>
      {!scorecard ? <p className="mt-3 text-small">Team evidence is unavailable for this view.</p> :
        <>
          <p className={`${workspaceInsetClass} mt-3 px-3 py-2 text-small`}><strong><Count value={scorecard.activeUsers} /></strong> team members with recorded activity</p>
          <ActivityTable rows={scorecard.rows} totals={scorecard.unattributed} caption="Team activity by recorded actor" />
          {scorecard.supportRows.length ? <details className="mt-3"><summary className="cursor-pointer text-small font-medium">Separate internal support activity</summary>
            <ActivityTable rows={scorecard.supportRows} caption="Internal support activity by recorded actor" /></details> : null}
        </>}
    </div>
    {inbound ? <section className={`${workspacePanelClass} min-w-0 p-5 xl:col-span-3`} aria-label="Inbound-only employee scorecard">
      <h2 className="text-section font-semibold text-content-primary">Inbound-only employee scorecard</h2>
      <p className="mt-1 text-small text-content-muted">Based on the recorded actor and verified inbound evidence. Historical assignments and response timing are unavailable where evidence is incomplete. Current workload below is not historical credit.</p>
      <ActivityTable rows={inbound.rows} totals={inbound.unattributed} measures={inboundMetrics} caption="Inbound-only activity by recorded actor" />
      {inbound.supportRows.length ? <details className="mt-3"><summary className="cursor-pointer text-small font-medium">Separate internal support activity</summary>
        <ActivityTable rows={inbound.supportRows} measures={inboundMetrics} caption="Inbound support activity by recorded actor" /></details> : null}
      <h3 className="mt-5 text-small font-semibold">Current inbound workload</h3>
      <p className="text-small text-content-muted">Pending includes Reply now, Follow-up and Review. The current owner is not credited for prior activity.</p>
      {workload === null ? <p className="mt-2 text-small text-content-muted">Current workload unavailable.</p>
        : workload.length === 0 ? <p className="mt-2 text-small text-content-muted">No active inbox records.</p>
        : <div className="mt-2 overflow-x-auto"><table className="w-full text-small">
          <thead><tr><th scope="col" className="text-left">Assigned to</th><th scope="col" className="text-right">Active</th><th scope="col" className="text-right">Pending</th></tr></thead>
          <tbody className="divide-y divide-line">{workload.map((row,index) => <tr key={row.label+index}>
            <th scope="row" className="py-2 text-left font-medium">{row.label}{row.internalSupport ? ' (Internal support)' : ''}</th>
            <td className="text-right"><Count value={row.assigned} /></td><td className="text-right"><Count value={row.pending} /></td>
          </tr>)}</tbody>
        </table></div>}

    </section> : null}
    <div className={`${workspacePanelClass} p-5`}>
      <h2 className="text-section font-semibold text-content-primary">Inquiry feed coverage</h2>
      <p className="mt-1 text-small text-content-muted">Recorded integration provider, not the marketing channel. Missing sync or historical records can affect these counts.</p>
      {providers === null ? <p className="mt-3 text-small">Provider evidence unavailable.</p> : providers.length === 0 ? <p className="mt-3 text-small">No inquiries recorded in this period.</p> :
        <dl className="mt-3 divide-y divide-line border-t border-line">{providers.map(({ label, count }) =>
          <div key={label} className="flex justify-between gap-2 py-2 text-small"><dt>{label}</dt><dd className="font-semibold tabular-nums"><Count value={count} /></dd></div>)}</dl>}
    </div>
  </section>;
}
