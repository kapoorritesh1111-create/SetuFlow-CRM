import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getWorkspaceRenderAccess } from '@/lib/workspace/render-access';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { canReadPendingInteraktAssignment } from '@/features/integrations/interakt/pending-assignment-access';

export const dynamic = 'force-dynamic';
type Row = { id: string; contact_name: string | null; person_name: string | null; company_name: string | null; full_phone_number: string | null; packaging_type: string | null; quantity_text: string | null; dimensions_print: string | null; delivery_location: string | null; first_inquiry_at: string | null; last_inbound_at: string | null; created_at: string; setu_assigned_name: string | null; interakt_assignee_name: string | null };
type Message = { direction: string; message_text: string | null; at: string };
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const base = '/leads/inbound/pending-assignment';
function when(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone:'Asia/Kolkata' }).format(date) + ' IST' : '';
}
export default async function PendingAssignmentPage({searchParams}: {searchParams: Promise<{q?:string;page?:string;review?:string}>}) {
  const workspace = await getWorkspaceRenderAccess();
  if (!canReadPendingInteraktAssignment(workspace)) notFound();
  const params = await searchParams;
  const q = String(params.q ?? '').trim().slice(0,80);
  const requested = String(params.review ?? '').trim();
  if (requested && !uuid.test(requested)) notFound();
  const raw = Number(params.page ?? 1);
  const page = Number.isSafeInteger(raw) ? Math.max(1,Math.min(raw,3334)) : 1;
  const db = createAdminSupabaseClient() as any;
  if (!db) throw new Error('Pending assignment queue unavailable');
  const {data,error} = await db.rpc('stark_pending_interakt_assignment_page',{
    p_organization_id:workspace.organization!.id,p_viewer_id:workspace.user!.id,p_query:q,p_offset:(page-1)*30,p_limit:30,p_intake_id:requested||null,
  });
  if (error) {
    if (error.code==='42501') notFound();
    throw new Error('Pending assignment queue unavailable');
  }
  const rows = (data?.rows ?? []) as Row[];
  const count = Number(data?.count ?? 0);
  const messages = (data?.messages ?? []) as Message[];
  if (requested && rows.length !== 1) notFound();
  const query = (values:Record<string,string>) => base+'?'+new URLSearchParams({...q?{q}:{},...values}).toString();
  return <main className="mx-auto max-w-5xl space-y-4 pb-8 text-content-primary">
    <div className="rounded-card border border-line bg-surface p-4">
      <Link prefetch={false} href="/leads/inbound" className="text-sm font-semibold text-blue-600">← Sales Inbox</Link>
      <h1 className="mt-2 text-xl font-bold">Pending Interakt assignment</h1>
      <p className="mt-2 text-sm text-content-secondary">Interakt has not supplied a confirmed SETU owner for these inquiries. This shared queue is read-only until the actual owner is verified. Existing assignments have not been automatically changed.</p>
      {!requested && <form className="mt-3 flex gap-2"><input aria-label="Search pending inquiries" name="q" defaultValue={q} placeholder="Search contact or phone" className="min-w-0 flex-1 rounded-ctl border border-line bg-surface px-3 py-2"/><button className="rounded-ctl bg-blue-600 px-3 py-2 text-white">Search</button></form>}
    </div>
    {!requested && <p className="text-sm font-medium">{count} pending inquiries</p>}
    {requested && <Link prefetch={false} href={query({page:String(page)})} className="text-sm font-semibold text-blue-600">← Pending queue</Link>}
    {rows.map(row=><article key={row.id} className="rounded-card border border-line bg-surface p-4">
      <div className="flex flex-wrap justify-between gap-2">
        <h2 className="font-semibold">{row.person_name||row.contact_name||'WhatsApp inquiry'}</h2>
        <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-medium text-amber-900">Owner not verified</span>
      </div>
      <p className="mt-1 text-sm text-content-secondary">{[row.company_name,row.full_phone_number].filter(Boolean).join(' · ')}</p>
      <p className="mt-1 text-sm">{[row.packaging_type,row.quantity_text,row.dimensions_print].filter(Boolean).join(' · ')||'Requirement not captured yet'}</p>
      <p className="mt-1 text-xs text-content-secondary">{when(row.last_inbound_at||row.first_inquiry_at||row.created_at)} · SETU: {row.setu_assigned_name||'Pending'}</p>
      {row.interakt_assignee_name&&<p className="text-xs text-content-secondary">Interakt reported: {row.interakt_assignee_name} (needs verification)</p>}
      {!requested && <Link prefetch={false} href={query({page:String(page),review:row.id})} className="mt-3 inline-block rounded-ctl border border-line px-3 py-2 text-sm font-semibold">View inquiry</Link>}
      {requested&&row.delivery_location&&<p className="mt-2 text-sm">Delivery: {row.delivery_location}</p>}
    </article>)}
    {requested&&<section className="rounded-card border border-line bg-surface p-4"><h2 className="font-semibold">Recent conversation (read-only)</h2>
      {messages.length?messages.map((m,i)=><div key={i} className="mt-3 border-t border-line pt-2"><p className="text-xs font-semibold text-content-secondary">{m.direction==='inbound'?'Customer':'Agent'} · {when(m.at)}</p><p className="mt-1 whitespace-pre-wrap break-words text-sm">{m.message_text||'Attachment or non-text message'}</p></div>):<p className="mt-2 text-sm text-content-secondary">No messages captured yet.</p>}
    </section>}
    {!requested&&!rows.length&&<p className="rounded-card border border-line bg-surface p-5 text-sm">No pending inquiries match this search.</p>}
    {!requested&&<div className="flex gap-4 text-sm">{page>1&&<Link prefetch={false} href={query({page:String(page-1)})}>Previous</Link>}{page*30<count&&<Link prefetch={false} href={query({page:String(page+1)})}>Next</Link>}</div>}
  </main>;
}
