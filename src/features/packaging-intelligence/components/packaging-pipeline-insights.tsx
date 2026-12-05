import type { summarizePackagingPipeline } from '@/lib/reporting/packaging-pipeline';
import { workspaceInsetClass, workspacePanelClass } from '@/components/ui/workspace-surfaces';

const number = new Intl.NumberFormat('en-IN');
const asCount = (n: number | null | undefined) => n === null || n === undefined ? 'Unavailable' : number.format(n);

export function PackagingPipelineInsights({ data }: { data: ReturnType<typeof summarizePackagingPipeline> | null }) {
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
  </section>;
}
