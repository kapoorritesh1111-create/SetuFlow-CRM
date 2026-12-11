import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PackagingOwnerDailyReview } from '@/features/packaging-intelligence/components/packaging-owner-actions';
import { loadPackagingReport } from '@/lib/reporting/packaging-kpi-source';
import { requireAdminWorkspace } from '@/lib/workspace/auth';
import { canOpenStarkOwnerBrief, ownerBriefPeriod } from '@/features/packaging-intelligence/owner-brief';

export const dynamic = 'force-dynamic';

export default async function OwnerBriefPage({ searchParams }: {
  searchParams?: Record<string, string | string[] | undefined>;
}) {
  const workspace = await requireAdminWorkspace();
  if (!workspace.user || !workspace.membership || !canOpenStarkOwnerBrief(workspace.organization?.id, workspace.canAccessAdmin)) notFound();

  const period = ownerBriefPeriod(searchParams?.biPeriod);
  const query = { biPeriod: period, biCompare: period === 'today' ? 'none' : 'previous' };
  const report = await loadPackagingReport(query, 'view', 'mobile-dashboard');
  if (!report || report.assignedOnly || report.request.error) {
    return <section className="rounded-panel border border-line bg-surface p-5">
      <h1 className="text-2xl font-bold">Stark Packmate owner brief</h1>
      <p role="status" className="mt-3">The owner brief is unavailable. No totals were reported.</p>
      <Link href="/dashboard" className="mt-3 inline-flex min-h-11 items-center underline">Back to dashboard</Link>
    </section>;
  }

  return <div className="mx-auto max-w-6xl space-y-4 pb-6">
    <header className="rounded-panel bg-[#102741] px-5 py-5 text-white md:px-7">
      <p className="text-sm font-semibold text-teal-200">STARK PACKMATE · OWNER BRIEF</p>
      <h1 className="mt-1 text-2xl font-bold md:text-3xl">Your business in 30 minutes</h1>
      <p className="mt-2 text-sm text-slate-100">Check what changed, act on the work that needs attention, then go back to your day.</p>
    </header>
    <PackagingOwnerDailyReview report={report}
      periodLabel={report.request.current.label + (report.request.current.isPartial ? ' (partial)' : '')}
      reportParams={new URLSearchParams(query)} compact focused />
    <nav aria-label="Detailed business views" className="flex flex-wrap gap-x-6">
      <Link href="/dashboard" className="inline-flex min-h-11 items-center underline">Back to dashboard</Link>
      <Link href={'/dashboard/analytics?' + new URLSearchParams(query)} className="inline-flex min-h-11 items-center underline">Open analytics</Link>
      <Link href={'/reports?' + new URLSearchParams(query)} className="inline-flex min-h-11 items-center underline">Open reports</Link>
    </nav>
  </div>;
}
