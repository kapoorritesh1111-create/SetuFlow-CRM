'use client';

import { useFormState, useFormStatus } from 'react-dom';
import { saveStarkQuoteSettings, type StarkQuoteSettingsView } from '@/features/admin/server/stark-quote-settings-actions';

const inputClass = 'mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900';
const legendClass = 'px-1 text-sm font-bold text-slate-900';
const bankFields = [
  ['bank_name', 'Bank name', 100], ['account_name', 'Beneficiary', 120], ['account_number', 'Account number', 40],
  ['branch', 'Branch', 100], ['ifsc', 'IFSC', 11], ['swift_code', 'SWIFT / BIC', 11],
  ['iban', 'IBAN', 34], ['sort_code', 'Sort code', 8], ['currency', 'Currency code', 3],
] as const;

function Field({ name, label, value = '', maxLength, rows }: {
  name: string; label: string; value?: string; maxLength: number; rows?: number;
}) {
  return <label className="block text-xs font-semibold text-slate-700">
    {label}
    {rows ? <textarea className={inputClass} name={name} defaultValue={value} maxLength={maxLength} rows={rows} />
      : <input className={inputClass} name={name} defaultValue={value} maxLength={maxLength} autoComplete="off" />}
  </label>;
}

function Save() {
  const { pending } = useFormStatus();
  return <button type="submit" disabled={pending} className="rounded-xl bg-brand-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-60">
    {pending ? 'Saving…' : 'Save quotation settings'}
  </button>;
}

export function StarkQuoteSettingsForm({ config, revision }: { config: StarkQuoteSettingsView | null; revision: string }) {
  const [state, formAction] = useFormState(saveStarkQuoteSettings, { status: 'idle' });
  return <form action={formAction} className="grid gap-4" autoComplete="off">
    <input type="hidden" name="revision" value={state.revision ?? revision} readOnly />
    <p className="text-sm text-slate-600">Use Stark-approved information only. Saved details can appear on customer quotations. Leave unverified details blank.</p>
    <fieldset className="grid gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-2">
      <legend className={legendClass}>Registration and dispatch</legend>
      <Field name="cin" label="Company registration number (CIN)" value={config?.legal?.cin} maxLength={21} />
      <Field name="pan" label="Company PAN" value={config?.legal?.pan} maxLength={10} />
      <div className="sm:col-span-2">
        <Field name="dispatch_lines" label="Seller dispatch address (one line per row)" value={config?.dispatch_lines?.join('\n')} maxLength={640} rows={3} />
      </div>
    </fieldset>
    <fieldset className="grid gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-2">
      <legend className={legendClass}>Customer payment instructions</legend>
      <p className="text-sm text-slate-600 sm:col-span-2">
        Only Stark Packmate owners, admins, and verified support working in Stark Packmate can edit these instructions. Already issued PDFs keep their original details.
      </p>
      <p className="text-sm text-slate-600 sm:col-span-2">
        The approval QR opens the quote in Setu. For INR quotes, an optional bank-issued payment QR replaces the printed bank details. Without a payment QR, the existing bank instructions remain.
      </p>
      <div className="space-y-2 sm:col-span-2">
        <label className="block text-sm font-semibold">Bank-issued payment QR {!config?.hasPaymentQr ? '(optional)' : '(currently saved)'}
          <input className={inputClass} type="file" name="payment_qr_file" accept="image/png" />
        </label>
        <p className="text-xs text-slate-600">Upload the bank’s static, reusable QR with no fixed amount. Square PNG, 128–1024 pixels, under 160 KB.</p>
        <label className="flex gap-2 text-xs"><input type="checkbox" name="payment_qr_confirmed" />I scanned this QR and verified it shows Stark Packmate as the payee, with no preset amount.</label>
        {config?.hasPaymentQr && <label className="flex gap-2 text-xs"><input type="checkbox" name="remove_payment_qr" />Remove the saved payment QR.</label>}
      </div>
      {bankFields.map(([name, label, maxLength]) => <Field key={name} name={name} label={label} maxLength={maxLength} value={config?.bank?.[name]} />)}
      <label className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-950 sm:col-span-2">
        <input type="checkbox" className="mt-1" name="bank_publication_confirmed" />
        I confirm these payment instructions are authorized for customer quotations.
      </label>
    </fieldset>
    <fieldset className="rounded-xl border border-slate-200 p-4">
      <legend className={legendClass}>Quotation footer</legend>
      <Field name="footer" label="Customer-facing footer" value={config?.footer} maxLength={225} rows={3} />
    </fieldset>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p role="status" className={state.status === 'error' ? 'text-sm text-red-700' : 'text-sm text-emerald-800'}>{state.message}</p>
      <Save />
    </div>
  </form>;
}
