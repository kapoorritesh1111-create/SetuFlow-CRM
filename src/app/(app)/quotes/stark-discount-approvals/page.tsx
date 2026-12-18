import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getStarkDiscountInbox } from '@/features/packaging/server/stark-named-discount-actions';

export const dynamic='force-dynamic';

export default async function StarkDiscountApprovalInbox() {
  const items=await getStarkDiscountInbox();
  if (!items) notFound();
  return <main className="mx-auto max-w-3xl space-y-4 p-4">
    <h1 className="text-2xl font-bold text-content-primary">Stark discount approvals</h1>
    <p className="text-sm text-content-muted">Open a request to review the saved items, prices and terms before making a decision. Changes after a request need a new review.</p>
    {items.length ? <ul className="space-y-2">{items.map(item=><li key={item.quoteId} className="rounded-card border border-line bg-surface-1 p-3">
      <Link href={`/leads/${item.leadId}/quote?quoteId=${item.quoteId}&step=5`} className="inline-flex min-h-11 items-center font-semibold text-brand-700">Review {item.quoteNumber}</Link>
    </li>)}</ul>:<p className="rounded-card border border-line bg-surface-1 p-3 text-sm text-content-muted">No pending discount requests.</p>}
  </main>;
}
