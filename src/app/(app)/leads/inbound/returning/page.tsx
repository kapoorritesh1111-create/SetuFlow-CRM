import Link from 'next/link';
import { WorkspaceState } from '@/components/ui/workspace-state';
import { readReturningInboundPage } from '@/features/integrations/interakt/returning-inbound';
import { returningHref } from '@/features/integrations/interakt/components/returning-inquiry-preview';

export const dynamic = 'force-dynamic';
type Search = { q?: string; inbox?: string; owner?: string; page?: string; inquiry?: string };
function formatTime(value: string) {
  try { return new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'}).format(new Date(value)); }
  catch { return 'Time unavailable'; }
}
function pageLink(search: Search, page: number) {
  const params = new URLSearchParams();
  for (const k of ['q','inbox','owner'] as const) if (search[k]) params.set(k,search[k]!);
  if (page>1) params.set('page',String(page));
  return '/leads/inbound/returning'+(params.size?'?'+params.toString():'');
}

export default async function ReturningInboundPage({ searchParams = {} }: { searchParams?: Search }) {
  const page = Math.max(1, Math.min(Number.isSafeInteger(Number(searchParams.page)) ? Number(searchParams.page) : 1, 10000));
  const data = await readReturningInboundPage({
    q: searchParams.q, inbox: searchParams.inbox, owner: searchParams.owner, page, pageSize: 15, inquiryId: searchParams.inquiry
  });
  if (!data.allowed) return <WorkspaceState eyebrow="Leads · Inbound" title="Inbound Sales access required" description="Returning inquiries are available to the authorized inbound team." primaryActionHref="/leads" primaryActionLabel="Back to Leads" />;
  if (data.unavailable) return <WorkspaceState eyebrow="Leads · Inbound" title="Returning inquiries temporarily unavailable" description="The records could not be verified. Please retry." primaryActionHref="/leads/inbound/returning" primaryActionLabel="Retry" />;
  const selected = searchParams.inquiry ? data.rows[0] : undefined;
  if (searchParams.inquiry && !selected) return <WorkspaceState eyebrow="Leads · Inbound" title="Returning inquiry unavailable" description="The inquiry is no longer open or you do not have access." primaryActionHref={returningHref(searchParams)} primaryActionLabel="Back to returning inquiries" />;
  return <div className="space-y-4 pb-8">
    <header className="rounded-card border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-section font-semibold text-content-primary">Returning customer inquiries</h1><p className="text-small text-content-secondary">New Interakt conversations from existing CRM customers. Original CRM ownership remains unchanged.</p></div><Link prefetch={false} href="/leads/inbound" className="rounded-ctl border border-line px-3 py-2 text-small font-semibold">All inbound</Link>{selected ? <Link prefetch={false} href={returningHref(searchParams)} className="rounded-ctl border border-line px-3 py-2 text-small font-semibold">Back to returning inquiries</Link> : null}</div>
      {!selected ? <form action="/leads/inbound/returning" method="get" role="search" className="mt-3 flex flex-wrap gap-2">
        <input name="q" aria-label="Name or phone" defaultValue={searchParams.q ?? ''} placeholder="Name or phone" className="min-w-0 flex-1 rounded-ctl border border-line px-3 py-2 text-small"/>
        <select name="inbox" aria-label="Inbox scope" defaultValue={searchParams.inbox ?? 'team'} className="rounded-ctl border border-line px-3 py-2 text-small"><option value="team">All returning</option><option value="mine">My CRM customers</option><option value="unassigned">Unassigned CRM owner</option></select>
        <button className="rounded-ctl bg-brand-700 px-3 py-2 text-small font-semibold text-white">Search</button>
      </form> : null}
    </header>
    {selected ? <section aria-label="New customer inquiry" className="rounded-card border border-line bg-surface p-4">
      <span className="rounded-pill bg-info-bg px-2 py-1 text-caption font-semibold text-info-fg">Existing customer · New inquiry</span>
      <h2 className="mt-3 text-section font-semibold">{selected.contact_name}</h2>
      <p className="text-small text-content-secondary">{selected.phone ?? 'No phone'} · CRM owner: {selected.crm_owner}</p>
      <p className="text-caption text-content-muted">Received {formatTime(selected.started_at)} IST</p>
      {selected.crm_lead_id ? <Link prefetch={false} href={'/leads/' + encodeURIComponent(selected.crm_lead_id)} className="mt-3 inline-flex rounded-ctl bg-brand-700 px-3 py-2 text-small font-semibold text-white">Open existing CRM lead</Link> : <p className="mt-3 rounded-ctl border border-line p-2 text-small">Shared inquiry view only. The original CRM lead is restricted to its owner and authorized managers.</p>}
      <h3 className="mt-4 text-small font-semibold">Customer messages in this new inquiry</h3>
      <ul className="mt-2 space-y-2">{selected.messages.map(message => <li key={message.id} className="rounded-ctl border border-line bg-surface-2 p-3"><p className="whitespace-pre-wrap break-words text-small">{message.text || `Customer ${message.type || 'message'}`}</p><p className="mt-1 text-caption text-content-muted">{formatTime(message.at)} IST</p></li>)}</ul>
    </section> : <section aria-label="Returning inquiries" className="rounded-card border border-line bg-surface p-4"><h2 className="text-small font-semibold">{data.total} matching returning inquiries</h2>{data.rows.length ? <ul className="divide-y divide-slate-100">{data.rows.map(row => <li key={row.inquiry_id}><Link prefetch={false} href={returningHref(searchParams,row.inquiry_id)} className="block rounded-ctl p-3 hover:bg-surface-2"><div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold">{row.contact_name}</p><span className="text-caption text-content-muted">{formatTime(row.last_activity_at)} IST</span></div><p className="text-small text-content-secondary">{row.phone ?? 'No phone'} · CRM owner: {row.crm_owner}</p><p className="mt-1 break-words text-small">{row.preview ?? 'New customer message'}</p></Link></li>)}</ul> : <p className="mt-3 text-small text-content-muted">No returning inquiries match this search.</p>}
      <nav aria-label="Returning inquiry pages" className="mt-3 flex gap-3 text-small">{page>1 ? <Link href={pageLink(searchParams,page-1)}>Previous</Link> : null}{page*15<data.total ? <Link href={pageLink(searchParams,page+1)}>Next</Link>:null}</nav>
    </section>}
  </div>;
}
