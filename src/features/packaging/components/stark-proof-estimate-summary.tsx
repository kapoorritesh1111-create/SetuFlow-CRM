import Link from 'next/link';
import { quoteLineGst, STARK_PACKMATE_ID } from '@/lib/quotes/stark-label-gst';
import { isStarkProofServiceLine } from '@/lib/quotes/stark-proof-estimate';
import StarkProofDiscount from './stark-proof-discount';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
export default function StarkProofEstimateSummary({ quote, version, leadId, canAdjust }: { quote: any; version?: any; leadId: string; canAdjust: boolean }) {
  const rows = (quote.lineItems ?? []).filter(isStarkProofServiceLine);
  const net = rows.reduce((n: number, row: any) => n + Number(row.quantity) * Number(row.unit_price), 0);
  const gst = rows.reduce((n: number, row: any) => n + quoteLineGst(row, STARK_PACKMATE_ID), 0);
  return <main className="mx-auto max-w-4xl space-y-4 pb-12">
    <Link className="text-sm font-semibold text-brand-700" href={`/leads/${leadId}`}>← Back to lead</Link>
    <header className="rounded-panel border border-line bg-surface-1 p-5">
      <p className="text-sm text-content-muted">{quote.quote_number || 'Estimate'} · Draft only</p>
      <h1 className="mt-1 text-2xl font-bold text-content-primary">Proofing &amp; Mock-up Estimate</h1>
      <p className="mt-2 text-sm text-content-primary">{quote.industry_metadata?.estimate_job} · {quote.industry_metadata?.estimate_design_options} design options × {quote.industry_metadata?.estimate_samples_per_option} samples each</p>
      <p className="mt-2 text-sm text-content-muted">This estimate has not been sent. The current production-quote sharing workflow is not enabled for proof estimates.</p>
    </header>
    <section className="rounded-panel border border-line bg-surface-1 p-5">
      <h2 className="text-lg font-semibold text-content-primary">Billable services</h2>
      <ul className="divide-y divide-line">
        {rows.map((row: any) => <li key={row.id} className="py-3 text-sm text-content-primary">
          <div className="flex flex-wrap justify-between gap-2"><span className="font-semibold">{row.input_snapshot_json.product_name}</span>
            <span>{row.quantity} {row.input_snapshot_json.service_unit} × {money.format(Number(row.unit_price))}</span></div>
          {row.input_snapshot_json.service_details && <p className="text-content-muted">{row.input_snapshot_json.service_details}</p>}
          {canAdjust && <StarkProofDiscount quoteId={quote.id} leadId={leadId} lineId={row.id} unit={row.input_snapshot_json.service_unit}/>}
        </li>)}
      </ul>
      <p className="mt-3 text-sm text-content-muted">Subtotal {money.format(net)} · GST {money.format(gst)}</p>
      <p className="text-lg font-bold text-content-primary">Total {money.format(net+gst)}</p>
    </section>
    <section className="rounded-panel border border-line bg-surface-1 p-5">
      <h2 className="text-lg font-semibold text-content-primary">Commercial terms</h2>
      <p className="mt-2 whitespace-pre-wrap text-sm text-content-muted">{version?.customer_message}</p>
      {version?.valid_until && <p className="mt-2 text-sm text-content-muted">Valid through {version.valid_until}</p>}
      <a href={`/api/quotes/${quote.id}/pdf`} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex rounded-ctl bg-brand-700 px-4 py-2 text-sm font-semibold text-white">Preview draft PDF</a>
    </section>
  </main>;
}
