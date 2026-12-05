import type { summarizePackagingPipeline } from '@/lib/reporting/packaging-pipeline';
import { workspaceInsetClass, workspacePanelClass } from '@/components/ui/workspace-surfaces';

const number = new Intl.NumberFormat('en-IN');
const asCount = (n: number | null | undefined) => n === null || n === undefined ? 'Unavailable' : number.format(n);

type CountRow = { label: string; count: number };
type PipelineData = ReturnType<typeof summarizePackagingPipeline> & {
  currentOwnerRows: CountRow[] | null;
  currentCoordinatorRows: CountRow[] | null;
};

function Breakdown({ title, rows }: { title: string; rows: CountRow[] | null }) {
  return <section className={`${workspaceInsetClass} p-3`}>
    <h3 className="text-small font-semibold">{title}</h3>
    {rows === null ? <p className="mt-2 text-small text-content-muted">Unavailable</p>
      : rows.length ? <dl className="mt-2 divide-y divide-line">{rows.map((row, index) =>
        <div key={`${row.label}:${index}`} className="flex justify-between gap-2 py-1 text-small">
          <dt>{row.label}</dt><dd className="font-medium tabular-nums">{asCount(row.count)}</dd>
        </div>)}</dl> : <p className="mt-2 text-small text-content-muted">No matching records.</p>}
  </section>;
}

const lossLabels: Record<string, string> = {
  price_or_budget:'Price or budget', competitor:'Competitor', no_response:'No response', timing:'Timing',
  product_fit:'Product fit', minimum_quantity:'Minimum quantity', no_longer_needed:'No longer needed',
  other_recorded:'Other recorded reason', not_recorded:'Reason not recorded',
};
export function PackagingPipelineInsights({ data }: { data: PipelineData | null }) {
  return <section className={`${workspacePanelClass} min-w-0 p-5`} aria-label="CRM pipeline evidence">
    <h2 className="text-section font-semibold text-content-primary">CRM pipeline & outcomes</h2>
    <p className="mt-1 text-small text-content-muted">Open stages reflect the current pipeline. First wins and lost opportunities use recorded transitions in the selected period.</p>
    <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
      {([
        ['Open now', data?.snapshot?.states.open], ['Stage unknown', data?.snapshot?.states.unknown],
        ['First wins in period', data?.period.firstWins], ['Distinct lost in period', data?.period.distinctLostLeads],
      ] as const).map(([label, value]) => <div className={`${workspaceInsetClass} p-3`} key={label}>
        <dt className="text-small text-content-muted">{label}</dt><dd className="font-semibold tabular-nums">{asCount(value)}</dd>
      </div>)}
    </dl>
    {data?.snapshot ? <div className="mt-3 grid gap-3 lg:grid-cols-2">
      <div>
        <h3 className="text-small font-semibold">Open by stage</h3>
        {data.snapshot.openByStage.length ? <dl className="mt-2 divide-y divide-line">
          {data.snapshot.openByStage.map(row => <div className="flex justify-between gap-3 py-2 text-small" key={row.stageId}><dt>{row.label}</dt><dd className="font-medium tabular-nums">{asCount(row.count)}</dd></div>)}
        </dl> : <p className="mt-2 text-small text-content-muted">No confirmed open stages.</p>}
      </div>
      <div>
        <h3 className="text-small font-semibold">Recorded open pipeline value</h3>
        {data.snapshot.openCurrencyTotals.length ? <ul className="mt-2 space-y-1 text-small">
          {data.snapshot.openCurrencyTotals.map(row => <li key={row.currency} className="font-medium tabular-nums">{row.currency} {row.amount}</li>)}
        </ul> : <p className="mt-2 text-small text-content-muted">No eligible value recorded.</p>}
        {data.snapshot.unvaluedOpen ? <p className="mt-2 text-small text-content-muted">{asCount(data.snapshot.unvaluedOpen)} open records have no eligible value.</p> : null}
      </div>
    </div> : null}
    <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <Breakdown title="Open by current owner" rows={data?.currentOwnerRows ?? null} />
      <Breakdown title="Open by current coordinator" rows={data?.currentCoordinatorRows ?? null} />
      <Breakdown title="Open age since creation" rows={data?.snapshot ? [
        { label:'Under 7 days', count:data.snapshot.openAgeSinceCreation.under7Days },
        { label:'7–29 days', count:data.snapshot.openAgeSinceCreation.days7to29 },
        { label:'30–59 days', count:data.snapshot.openAgeSinceCreation.days30to59 },
        { label:'60+ days', count:data.snapshot.openAgeSinceCreation.days60Plus },
      ] : null} />
      <Breakdown title="Creation source in selected period" rows={data?.period.createdByOrigin ? [
        { label:'Inbound linked', count:data.period.createdByOrigin.inbound_linked },
        { label:'Direct CRM creation', count:data.period.createdByOrigin.direct_created },
        { label:'Origin unverified', count:data.period.createdByOrigin.unknown },
      ] : null} />
      <Breakdown title="Recorded loss reasons in selected period" rows={data?.period.lossReasons?.map(row => ({
        label:lossLabels[row.category] ?? 'Other recorded reason', count:row.count,
      })) ?? null} />
    </div>
  </section>;
}
