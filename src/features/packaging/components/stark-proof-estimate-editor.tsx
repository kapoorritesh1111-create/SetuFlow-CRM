'use client';

import { FormEvent, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { decimalToHundredths, STARK_PROOF_ESTIMATE_ITEMS, starkProofEstimateTotals, type StarkProofItem } from '@/lib/quotes/stark-proof-estimate';
import { saveStarkProofEstimateDraft } from '@/features/packaging/server/stark-proof-estimate-actions';

type EditableLine = { id: number; kind: StarkProofItem; detail: string; quantity: string; rate: string; gst: string };
const itemOptions = Object.entries(STARK_PROOF_ESTIMATE_ITEMS);
const newRow = (id: number): EditableLine => ({ id, kind: 'mockup', detail: '', quantity: '', rate: '', gst: '' });
const inputClass = 'mt-1 w-full min-w-0 rounded-ctl border border-line bg-surface-1 px-3 py-2 font-normal text-content-primary';
const labelClass = 'block min-w-0 text-sm font-semibold text-content-primary';
const format = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function StarkProofEstimateEditor({ leadId }: { leadId: string }) {
  const router = useRouter();
  const nextId = useRef(2);
  const request = useRef<string>();
  const lock = useRef(false);
  const [lines, setLines] = useState<EditableLine[]>(() => [newRow(1)]);
  const [designs, setDesigns] = useState('1');
  const [samples, setSamples] = useState('1');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const setLine = (id: number, patch: Partial<EditableLine>) =>
    setLines(rows => rows.map(row => row.id === id ? { ...row, ...patch } : row));
  const rows = lines.map(row => ({
    kind: row.kind, detail: row.detail, quantity: Number(row.quantity),
    ratePaise: decimalToHundredths(row.rate), gstBasisPoints: decimalToHundredths(row.gst),
  }));
  const ready = rows.every(row => row.quantity > 0 && row.ratePaise > 0 && Number.isFinite(row.gstBasisPoints));
  const totals = ready ? starkProofEstimateTotals(rows) : null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || !ready) return;
    const form = new FormData(event.currentTarget);
    const read = (name: string) => String(form.get(name) ?? '');
    setError('');
    lock.current = true;
    setPending(true);
    try {
      request.current ??= crypto.randomUUID();
      const result = await saveStarkProofEstimateDraft({
        leadId, requestKey: request.current, name: read('name'),
        designOptions: Number(designs), samplesPerOption: Number(samples),
        paymentTerms: read('paymentTerms'), leadTime: read('leadTime'), dispatch: read('dispatch'),
        poTerms: read('poTerms'), validityDays: Number(read('validityDays')), rows,
      });
      if (!result.quoteId) {
        setError(result.error || 'Unable to save this draft.');
        return;
      }
      router.push(`/leads/${leadId}/quote?quoteId=${result.quoteId}&saved=proof-estimate`);
      return;
    } catch {
      setError('The request was interrupted. Retry to reopen this same draft without creating a duplicate.');
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return <form onSubmit={submit} className="space-y-4">
    <fieldset disabled={pending} className="grid gap-4 rounded-panel border border-line bg-surface-1 p-5 sm:grid-cols-3">
      <legend className="px-2 text-sm font-semibold text-content-primary">Sample job</legend>
      <label className={labelClass}>Job or artwork name<input required name="name" maxLength={120} className={inputClass}/></label>
      <label className={labelClass}>Design options<input required type="number" min="1" max="100000" value={designs} onChange={e => setDesigns(e.target.value)} className={inputClass}/></label>
      <label className={labelClass}>Samples per option<input required type="number" min="1" max="100000" value={samples} onChange={e => setSamples(e.target.value)} className={inputClass}/></label>
      <p className="text-sm text-content-muted sm:col-span-3">Physical samples: {Number(designs) * Number(samples) || 0}. Enter the billed quantities separately below.</p>
    </fieldset>
    <fieldset disabled={pending} className="space-y-4 rounded-panel border border-line bg-surface-1 p-5">
      <legend className="px-2 text-sm font-semibold text-content-primary">Billable services</legend>
      {lines.map((row, index) => <div key={row.id} role="group" aria-label={`Service ${index + 1}`} className="rounded-card border border-line p-3">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className={labelClass}>Service<select value={row.kind} onChange={e => setLine(row.id, { kind: e.target.value as StarkProofItem })} className={inputClass}>
            {itemOptions.map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
          </select></label>
          <label className={labelClass}>Details <span className="font-normal text-content-muted">(optional)</span><input value={row.detail} onChange={e => setLine(row.id, { detail: e.target.value })} maxLength={110} className={inputClass}/></label>
          <label className={labelClass}>Billed qty ({STARK_PROOF_ESTIMATE_ITEMS[row.kind].unit})<input required type="number" min="1" max="100000" step="1" value={row.quantity} onChange={e => setLine(row.id, { quantity: e.target.value })} className={inputClass}/></label>
          <label className={labelClass}>Confirmed rate (₹)<input required type="number" min="0.01" max="1000000" step="0.01" value={row.rate} onChange={e => setLine(row.id, { rate: e.target.value })} className={inputClass}/></label>
          <label className={labelClass}>Confirmed GST (%)<input required type="number" min="0" max="100" step="0.01" value={row.gst} onChange={e => setLine(row.id, { gst: e.target.value })} className={inputClass}/></label>
        </div>
        {lines.length > 1 && <button type="button" className="mt-2 rounded-ctl px-2 py-1 text-sm text-danger-fg" onClick={() => setLines(list => list.filter(item => item.id !== row.id))}>Remove service {index + 1}</button>}
      </div>)}
      <button type="button" disabled={lines.length >= 30} onClick={() => setLines(rows => [...rows, newRow(nextId.current++)])} className="rounded-ctl border border-line px-3 py-2 text-sm font-semibold text-brand-700 disabled:opacity-60">+ Add service</button>
    </fieldset>
    <fieldset disabled={pending} className="grid gap-4 rounded-panel border border-line bg-surface-1 p-5 sm:grid-cols-2">
      <legend className="px-2 text-sm font-semibold text-content-primary">Commercial terms</legend>
      <label className={labelClass}>Payment terms<input required name="paymentTerms" maxLength={160} className={inputClass}/></label>
      <label className={labelClass}>Lead time<input required name="leadTime" maxLength={120} className={inputClass}/></label>
      <label className={labelClass}>Delivery / dispatch<input required name="dispatch" maxLength={140} className={inputClass}/></label>
      <label className={labelClass}>PO / special notes<input name="poTerms" maxLength={150} className={inputClass}/></label>
      <label className={labelClass}>Validity (days)<input required name="validityDays" type="number" min="1" max="365" className={inputClass}/></label>
    </fieldset>
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-panel border border-line bg-surface-1 p-4">
      <div aria-live="polite" className="text-sm text-content-primary">
        {totals ? <><strong className="font-bold">Total {format.format(totals.total / 100)}</strong><span className="ml-2 text-content-muted">incl. GST {format.format(totals.gst / 100)}</span></> : 'Enter quantities, confirmed rates and tax to see the total.'}
      </div>
      <button type="submit" disabled={pending || !ready} className="rounded-ctl bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{pending ? 'Saving draft…' : 'Save estimate draft'}</button>
      {error && <p role="alert" className="basis-full text-sm text-danger-fg">{error}</p>}
    </div>
  </form>;
}
