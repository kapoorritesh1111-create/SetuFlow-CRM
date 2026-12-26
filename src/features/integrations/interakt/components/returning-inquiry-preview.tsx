import Link from 'next/link';
import type { ReturningPage } from '../returning-inbound';

export function returningHref(search: { q?: string; inbox?: string; owner?: string }, inquiryId?: string) {
  const params = new URLSearchParams();
  for (const key of ['q','inbox','owner'] as const) if (search[key]) params.set(key, search[key]!);
  if (inquiryId) params.set('inquiry', inquiryId);
  return '/leads/inbound/returning' + (params.size ? '?' + params.toString() : '');
}

export function ReturningInquiryPreview({ result, search, compact = false }: {
  result: ReturningPage; search: { q?: string; inbox?: string; owner?: string }; compact?: boolean;
}) {
  if (!result.allowed) return null;
  return <section aria-label="Returning customer inquiries" className="rounded-card border border-line bg-surface p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-small font-semibold text-content-primary">Returning customers{result.unavailable ? '' : ` (${result.total})`}</h2>
      <Link prefetch={false} href={returningHref(search)} className="rounded-ctl border border-line px-2 py-1 text-caption font-semibold text-content-brand">View returning inquiries</Link>
    </div>
    {search.q ? <p className="mt-1 text-caption text-content-muted">Returning customer matches are shown separately from the regular action filters.</p> : null}
    {result.unavailable ? <p role="status" className="mt-2 text-caption text-content-muted">Returning inquiries are temporarily unavailable. Try again.</p> :
      result.rows.length > 0 ? <ul className="mt-1 divide-y divide-slate-100">
        {result.rows.map(row => <li key={row.inquiry_id}>
          <Link prefetch={false} href={returningHref(search,row.inquiry_id)} className="block rounded-ctl px-1 py-2 hover:bg-surface-2">
            <div className="flex flex-wrap items-center justify-between gap-1"><span className="break-words text-small font-semibold">{row.contact_name}</span><span className="rounded-pill bg-info-bg px-2 py-0.5 text-caption font-semibold text-info-fg">Existing customer · New inquiry</span></div>
            <p className="break-words text-caption text-content-secondary">{row.phone ?? 'No phone'} · CRM owner: {row.crm_owner}</p>
            {row.preview && !compact ? <p className="mt-0.5 truncate text-caption text-content-secondary">{row.preview}</p> : null}
          </Link>
        </li>)}
      </ul> : <p className="mt-1 text-caption text-content-muted">No matching returning inquiries.</p>}
  </section>;
}
