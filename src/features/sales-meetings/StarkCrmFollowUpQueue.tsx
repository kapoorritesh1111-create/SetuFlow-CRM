import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { STARK_WORK_TIME_ZONE, starkCrmFollowUpQuery } from './stark-work-queue';

export async function StarkCrmFollowUpQueue({ access, status, page }: {
  access: { orgId: string; userId: string; roles: readonly unknown[] };
  status: 'due_today' | 'overdue';
  page: number;
}) {
  const db = await createClient();
  const offset = 100 * (page - 1);
  const result = db ? await starkCrmFollowUpQuery(db, access, status, new Date())
    .order('scheduled_at').order('id').range(offset, offset + 99) : null;
  const rows = result && !result.error ? result.data ?? [] : null;
  const total = rows && result ? result.count : null;
  const work = status === 'due_today' ? 'followups-today' : 'overdue';
  const label = status === 'due_today' ? 'CRM follow-ups today' : 'Overdue CRM follow-ups';
  return <section className="space-y-3 p-4">
    <Link href="/leads">Back to Leads</Link>
    <h1 className="text-xl font-bold">{label}{typeof total === 'number' ? ` (${total})` : ''}</h1>
    {!rows ? <p role="alert">Could not load follow-ups. Please try again.</p>
      : rows.length ? <ul className="space-y-1">{rows.map((row: any) =>
        <li key={row.id}><Link href={`/leads/${row.lead_id}#tasks`} className="block rounded-card border border-line p-3">
          {row.leads?.company_name || row.leads?.contact_name || 'CRM lead'} · {new Date(row.scheduled_at).toLocaleString('en-IN', {
            dateStyle: 'medium', timeStyle: 'short', timeZone: STARK_WORK_TIME_ZONE,
          })}
        </Link></li>)}</ul> : <p>No scheduled follow-ups on this page.</p>}
    {typeof total === 'number' && total > 100 ? <nav aria-label="Follow-up pages" className="flex gap-3">
      {page > 1 ? <Link href={`/leads?work=${work}&page=${page-1}`}>Previous</Link> : null}
      <span>Page {page} of {Math.ceil(total / 100)}</span>
      {offset + 100 < total ? <Link href={`/leads?work=${work}&page=${page+1}`}>Next</Link> : null}
    </nav> : null}
  </section>;
}
