import Link from 'next/link';
import { notFound } from 'next/navigation';
import { renderPackagingOwnerDashboard } from '@/features/packaging-intelligence/components/packaging-owner-dashboard';
import { getWorkspaceAccess } from '@/lib/workspace/auth';
import { canOpenStarkOwnerBrief } from '@/features/packaging-intelligence/owner-brief';

export const dynamic = 'force-dynamic';

export default async function OwnerBriefPage({ searchParams }: {
  searchParams?: Record<string, string | string[] | undefined>;
}) {
  const workspace = await getWorkspaceAccess();
  if (!workspace.user || !workspace.membership || !canOpenStarkOwnerBrief(workspace.organization?.id, workspace.canAccessAdmin, (workspace.membership as { is_internal_support?: boolean }).is_internal_support === true)) notFound();
  return await renderPackagingOwnerDashboard(workspace, searchParams, '/dashboard/owner-brief') ??
    <section className="rounded-panel border border-line bg-surface p-5">
      <h1 className="text-2xl font-bold">Stark Packmate owner dashboard</h1>
      <p role="status" className="mt-3">The owner dashboard is unavailable. No totals were reported.</p>
      <Link href="/dashboard" className="mt-3 inline-flex min-h-11 items-center underline">Back to dashboard</Link>
    </section>;
}
