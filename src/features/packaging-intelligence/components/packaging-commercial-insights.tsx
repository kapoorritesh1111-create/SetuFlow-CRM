import { workspacePanelClass, workspaceInsetClass } from '@/components/ui/workspace-surfaces';
import type { summarizePackagingQuotes, PackagingQuoteValueRollup } from '@/lib/reporting/packaging-quotes';

type Rollup = ReturnType<typeof summarizePackagingQuotes>;
const number = new Intl.NumberFormat('en-IN');
function ValueLines({ title, rollup }: { title: string; rollup: PackagingQuoteValueRollup }) {
  return <section className={`${workspaceInsetClass} p-3`}>
    <h3 className="text-small font-semibold">{title}</h3>
    {!rollup.byCurrency.length ? <p className="mt-1 text-small text-content-muted">
      {rollup.status === 'unavailable' ? 'Value unavailable' : 'No recorded value in this period'}
    </p> : <ul role="list" className="mt-1 space-y-1 text-small">
      {rollup.byCurrency.map(row => <li className="font-semibold tabular-nums" key={row.currency}>{row.currency} {row.amount}</li>)}
    </ul>}
    {rollup.recordsWithoutValue > 0 ? <p className="mt-1 text-small text-content-muted">{number.format(rollup.recordsWithoutValue)} records without an eligible value</p> : null}
  </section>;
}

function QuoteAge({ title, buckets }: { title: string; buckets: Rollup['lifecycle']['openQuoteAge'] }) {
  return <section className={`${workspaceInsetClass} p-3`}>
    <h3 className="text-small font-semibold">{title}</h3>
    <dl className="mt-2 text-small">{([
      ['0–6 days',buckets.days0To6], ['7–29 days',buckets.days7To29],
      ['30+ days',buckets.days30Plus], ['Date unavailable',buckets.unknown],
    ] as const).map(([label,value]) => <div key={label} className="flex justify-between gap-2 py-1">
      <dt>{label}</dt><dd className="tabular-nums">{number.format(value)}</dd>
    </div>)}</dl>
  </section>;
}

export function PackagingCommercialInsights({ data }: { data: Rollup | null }) {
  return <section className="grid gap-4 xl:grid-cols-2" aria-label="Quotation and packaging evidence">
    <div className={`${workspacePanelClass} min-w-0 p-5`}>
      <h2 className="text-section font-semibold text-content-primary">Quotation lifecycle</h2>
      <p className="mt-1 text-small text-content-muted">A prepared manual share is not a confirmed customer send. Open quotes are a current snapshot.</p>
      {!data ? <p className="mt-3 text-small">Quotation evidence is unavailable.</p> : <>
        <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {([
            ['Created', data.lifecycle.created],
            ['Confirmed sent', data.lifecycle.sendingEvidence === 'available' ? data.lifecycle.confirmedSent : null],
            ['Accepted', data.lifecycle.acceptanceEvidence === 'available' ? data.lifecycle.accepted : null],
            ['Open now', data.lifecycle.open],
            ['Manual shares not confirmed', data.lifecycle.manualPreparedUnconfirmed],
            ['Sent status without proof', data.lifecycle.markedSentWithoutProof],
            ['Unknown current status', data.lifecycle.unknownCurrentStatus],
            ['Acceptance date unavailable', data.lifecycle.acceptanceTimeUnavailable],
          ] as const).map(([label, val]) => <div className={`${workspaceInsetClass} min-w-0 p-3`} key={label}>
            <dt className="text-small text-content-muted">{label}</dt>
            <dd className="font-semibold tabular-nums">{val === null ? 'Unavailable' : number.format(val)}</dd>
          </div>)}
        </dl>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <ValueLines title="Quoted value" rollup={data.values.quoted} />
          <ValueLines title="Accepted value" rollup={data.values.accepted} />
          <ValueLines title="Recorded win value" rollup={data.values.won} />
          <ValueLines title="Realized revenue" rollup={data.values.realized} />
          <QuoteAge title="Open quote age since creation" buckets={data.lifecycle.openQuoteAge} />
          <QuoteAge title="Open quote age since confirmed send" buckets={data.lifecycle.openSinceConfirmedSend} />
        </div>
      </>}
    </div>
    <div className={`${workspacePanelClass} min-w-0 p-5`}>
      <h2 className="text-section font-semibold text-content-primary">Packaging families</h2>
      <p className="mt-1 text-small text-content-muted">Distinct quotes per family, based on recorded lines. A quote can include more than one family.</p>
      {!data || data.products.status === 'unavailable' ? <p className="mt-3 text-small">Product evidence is unavailable.</p> :
        data.products.rows.length === 0 ? <p className="mt-3 text-small">No mapped families were recorded for this period.</p> :
          <div className="overflow-x-auto">
            <table className="mt-3 w-full text-small"><caption className="sr-only">Recorded packaging quote families</caption>
              <thead><tr className="text-content-muted"><th scope="col" className="py-2 text-left">Family</th><th scope="col" className="py-2 text-right">Quoted</th><th scope="col" className="py-2 text-right">Accepted</th><th scope="col" className="py-2 text-right">Quoted quantity by unit</th></tr></thead>
              <tbody className="divide-y divide-line border-t border-line">
                {data.products.rows.map(row => <tr key={row.familyId}>
                  <th scope="row" className="py-2 text-left font-medium">{row.name}</th>
                  <td className="py-2 text-right tabular-nums">{number.format(row.quotedQuotes)}</td>
                  <td className="py-2 text-right tabular-nums">{number.format(row.acceptedQuotes)}</td>
                  <td className="py-2 text-right tabular-nums">
                    {row.quotedQuantityByUnit.length ? row.quotedQuantityByUnit.map(unit => <div key={unit.unit}>{unit.amount} {unit.unit}</div>) : 'Unavailable'}
                    {row.missingQuantityLines ? <div className="text-content-muted">{number.format(row.missingQuantityLines)} line(s) without quantity or unit</div> : null}
                  </td>
                </tr>)}
              </tbody>
            </table>
          </div>}
            {data?.products.rows.some(row => row.recordedSpecifications.length) ? <details className="mt-3">
        <summary className="cursor-pointer text-small font-semibold">Frozen sizes, constructions and minimum runs</summary>
        <p className="mt-1 text-small text-content-muted">Counts are quote lines, not units. Specifications are shown only when recorded.</p>
        <ul className="mt-2 space-y-2 text-small">{data.products.rows.map(row => row.recordedSpecifications.length ? <li key={row.familyId}>
          <strong>{row.name}</strong>
          <ul>{row.recordedSpecifications.slice(0,10).map(spec => <li key={spec.label}>{spec.label} ({number.format(spec.lines)})</li>)}</ul>
          {row.recordedSpecifications.length > 10 ? <p className="text-content-muted">More recorded specifications in the detail export.</p> : null}
        </li> : null)}</ul>
      </details> : null}
      {data?.products.status === 'partial' ? <p className="mt-2 text-small text-content-muted">Some versioned lines lack a verified family or complete evidence.</p> : null}
    </div>
  </section>;
}
