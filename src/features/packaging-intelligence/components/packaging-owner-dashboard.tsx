import React, { Suspense } from 'react';
import Link from 'next/link';
import { canViewStarkSalesRatings } from '@/lib/reporting/stark-sales-ratings';
import { loadPackagingReport, loadStarkOwnerSalesRatings } from '@/lib/reporting/packaging-kpi-source';
import { type PackagingReportSearch } from '@/lib/reporting/packaging-request';
import { type getWorkspaceAccess } from '@/lib/workspace/auth';
import { readInboundActionCounts } from '@/features/integrations/interakt/inbound-workspace';
import { OWNER_DASHBOARD_VIEWS, resolveOwnerDashboardQuery, type OwnerDashboardPath } from '../owner-dashboard-query';
import { PackagingOwnerDashboardPeriod } from './packaging-owner-dashboard-period';
import { OwnerDashboardHeading, OwnerApprovalMix, OwnerCockpit, OwnerInbound, OwnerPeople, OwnerProducts, OwnerQueues, OwnerRatings } from './packaging-owner-dashboard-view';

type Workspace = Awaited<ReturnType<typeof getWorkspaceAccess>>;

export async function renderPackagingOwnerDashboard(workspace: Workspace, searchParams: PackagingReportSearch | undefined, path: OwnerDashboardPath) {
  const support = (workspace.membership as { is_internal_support?: boolean } | null)?.is_internal_support === true;
  const showRatings = canViewStarkSalesRatings(workspace.organization?.id, workspace.currentRoles, workspace.membership?.is_active === true,
    (workspace.membership as { is_internal_support?: boolean } | null)?.is_internal_support !== false);
  const { view, dateParams, requestedPeople } = resolveOwnerDashboardQuery(searchParams, showRatings);
  const ownerTrend = searchParams?.ownerTrend;
  const trendMetric = ownerTrend === 'inboundQualified' || ownerTrend === 'salesWon' ? ownerTrend : 'inquiriesStarted';
  const detail = view === 'overview' ? 'owner-overview' : view === 'products' ? 'commercial' : view === 'people' ? 'owner-people' : 'mobile-dashboard';
  const report = await loadPackagingReport({ ...Object.fromEntries(dateParams), biMetric: trendMetric }, 'view', detail, false, support ? 'stark-owner-dashboard' : undefined);
  if (!report || report.assignedOnly) return null;
  const directory = report.summary.scorecard?.rows ?? [];
  const selectedPeople = directory.filter(item => requestedPeople.includes(item.userId)).map(item => item.userId);
  const query = dateParams.toString();
  const current = report.request.current;
  return <div className="mx-auto max-w-6xl min-w-0 space-y-4 pb-6" aria-label="Owner dashboard">
    <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface px-4 py-3 shadow-sm xl:flex-row xl:items-end xl:justify-between">
      <OwnerDashboardHeading organization={report.organizationName} support={support} />
    <PackagingOwnerDashboardPeriod key={query + ':' + view} action={path} view={view}
      trendMetric={trendMetric} preset={report.request.preset} comparison={report.request.comparisonKey}
      start={dateParams.get('biStart') ?? current.startDate} end={dateParams.get('biEnd') ?? current.endDate}
      priorStart={dateParams.get('biPriorStart')} priorEnd={dateParams.get('biPriorEnd')} selectedPeople={selectedPeople} />
    </div>
    <nav aria-label="Owner dashboard views" className="flex flex-wrap gap-1 rounded-2xl border border-line bg-surface p-1.5">
      {OWNER_DASHBOARD_VIEWS.filter(([id]) => id !== 'ratings' || showRatings).map(([id, label]) =>
        <Link href={path + '?' + query + '&ownerView=' + id} prefetch={false} key={id} aria-current={view === id ? 'page' : undefined}
          className={'inline-flex min-h-11 items-center rounded-lg px-2.5 text-sm font-semibold ' + (view === id ? 'bg-brand-900 text-white shadow-sm' : 'text-content-secondary hover:bg-surface-2')}>
          {label}
        </Link>)}
    </nav>
    <p className="text-xs text-content-muted">{current.label}{current.isPartial ? ' (partial)' : ''} · {report.reportingTimeZone}
      {report.request.comparison && view === 'overview' ? ' · Compared with ' + report.request.comparison.label + (report.request.comparison.isPartial ? ' (partial)' : '') : ''}
    </p>
    {report.request.error && <p role="alert" className="text-sm text-warning-fg">{report.request.error}</p>}
    {view !== 'overview' && report.request.comparison && <p className="text-xs text-content-muted">This breakdown shows the selected period. See Overview for period comparisons.</p>}
    {view === 'overview' && <>
      <OwnerCockpit report={report} dateQuery={query} path={path} trendMetric={trendMetric}
        queue={<Suspense fallback={<p role="status" className="py-2 text-sm text-content-muted">Loading work queues…</p>}>
          <OwnerQueues report={report} counts={readInboundActionCounts().catch(() => null)} />
        </Suspense>}
        approvals={showRatings ? <Suspense fallback={<p role="status" className="text-sm text-content-muted">Loading buyer approvals…</p>}>
          <OwnerApprovalMix ratingRows={loadStarkOwnerSalesRatings(current)} ratingsHref={path + '?' + query + '&ownerView=ratings'} />
        </Suspense> : null} />
    </>}
    {view === 'inbound' && <OwnerInbound report={report} dateQuery={query} />}
    {view === 'people' && <OwnerPeople report={report} dateQuery={query} path={path} selected={selectedPeople} staleSelection={requestedPeople.length > 0 && requestedPeople.some(id => !selectedPeople.includes(id))} />}
    {view === 'products' && <OwnerProducts report={report} dateQuery={query} />}
    {view === 'ratings' && showRatings && <Suspense fallback={<p role="status" className="text-sm text-content-muted">Loading verified buyer approvals…</p>}>
      <OwnerRatings ratingRows={loadStarkOwnerSalesRatings(current)} />
    </Suspense>}
    <nav aria-label="Detailed business reports" className="flex flex-wrap gap-x-5 border-t border-line pt-2 text-sm">
      {path === '/mobile/owner' && <Link prefetch={false} href="/mobile" className="inline-flex min-h-11 items-center font-semibold text-brand-700">Mobile home</Link>}
      <Link prefetch={false} href={'/dashboard/analytics?' + query} className="inline-flex min-h-11 items-center font-semibold text-brand-700">Detailed analytics</Link>
      <Link prefetch={false} href={'/reports?' + query} className="inline-flex min-h-11 items-center font-semibold text-brand-700">Reports & exports</Link>
    </nav>
  </div>;
}
