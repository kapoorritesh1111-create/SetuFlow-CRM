import Link from 'next/link';
import { cache } from 'react';
import { Activity, CalendarDays, ChartColumn, GitBranch } from 'lucide-react';
import { workspacePanelClass } from '@/components/ui/workspace-surfaces';
import { readInboundActionCounts, readInboundWorkCounts } from '@/features/integrations/interakt/inbound-workspace';
import { ACTIVE_INBOUND_QUEUES, inboundActionQueueHref, type ActiveInboundQueue } from '@/features/integrations/interakt/inbound-action-page';
import type { loadPackagingReport } from '@/lib/reporting/packaging-kpi-source';

type Report = NonNullable<Awaited<ReturnType<typeof loadPackagingReport>>>;
const number = new Intl.NumberFormat('en-IN');
const count = (value?: number | null) => typeof value === 'number' ? number.format(value) : 'Unavailable';
const inboundFollowUpCounts = cache(() => readInboundWorkCounts().catch(() => null));
const inboundActionCounts = cache(() => readInboundActionCounts().catch(() => null));

export async function PackagingOwnerActions({ report, reportParams }: { report: Report; reportParams: URLSearchParams }) {
  const path = (section: string) => {
    const params = new URLSearchParams(reportParams);
    params.set('biSection', section);
    return '/reports?' + params.toString() + '#report-detail';
  };
  const inbound = await inboundFollowUpCounts();
  const actions = [
    { label: 'Meetings awaiting outcome', value: report.meetings?.all.queue.outcomeOverdue, href: '/leads/meetings?view=awaiting' },
    { label: 'Overdue inbound follow-ups', value: inbound?.overdue, href: '/leads/inbound?status=overdue' },
    { label: 'Open quotations', value: report.commercial?.lifecycle.open, href: path('commercial') },
  ];
  const stages = report.pipeline?.snapshot?.openByStage ?? [];
  const products = report.commercial?.products;
  return <section aria-label="Owner action view" className="grid gap-4 xl:grid-cols-3">
    <div className={`${workspacePanelClass} p-4`}>
      <h2 className="flex items-center gap-2 text-section font-semibold"><Activity aria-hidden="true" className="h-4 w-4 text-brand-700" />Needs attention</h2>
      <p className="mt-1 text-small text-content-muted">Current queues, independent of the report period.</p>
      <ul className="mt-2 divide-y divide-line">{actions.map(item => <li key={item.label}>
        <Link className="flex min-h-11 justify-between gap-2 py-2 text-small font-semibold text-brand-700" href={item.href}>
          <span>{item.label}</span><span>{count(item.value)}</span>
        </Link>
      </li>)}</ul>
      <PackagingInboundQueueSummary />
      <Link className="mt-2 inline-flex min-h-11 items-center gap-2 text-small font-semibold text-brand-700" href="/leads/inbound">
        <CalendarDays aria-hidden="true" className="h-4 w-4" /> Open Inbound Work Center
      </Link>
    </div>
    <div className={`${workspacePanelClass} p-4`}>
      <h2 className="flex items-center gap-2 text-section font-semibold"><GitBranch aria-hidden="true" className="h-4 w-4 text-brand-700" />Sales pipeline</h2>
      <p className="mt-1 text-small text-content-muted">Current open opportunities by recorded stage.</p>
      {stages.length ? <dl className="mt-2 divide-y divide-line">{stages.slice(0, 5).map(stage => <div key={stage.stageId} className="flex justify-between gap-2 py-2 text-small">
        <dt>{stage.label}</dt><dd className="font-semibold">{count(stage.count)}</dd>
      </div>)}</dl> : <p className="mt-2 text-small">{report.pipeline?.snapshot ? 'No confirmed open stages.' : 'Pipeline evidence unavailable.'}</p>}
      <Link className="mt-2 inline-flex min-h-11 items-center text-small font-semibold text-brand-700" href={path('pipeline')}>View full pipeline report</Link>
    </div>
    <div className={`${workspacePanelClass} p-4`}>
      <h2 className="flex items-center gap-2 text-section font-semibold"><ChartColumn aria-hidden="true" className="h-4 w-4 text-brand-700" />Packaging activity</h2>
      <p className="mt-1 text-small text-content-muted">Selected period. A quotation can cover more than one family.</p>
      {products && products.status !== 'unavailable' && products.rows.length ? <dl className="mt-2 divide-y divide-line">{products.rows.slice(0, 5).map(family => <div key={family.familyId} className="flex justify-between gap-2 py-2 text-small">
        <dt>{family.name}</dt><dd className="font-semibold">{count(family.quotedQuotes)}</dd>
      </div>)}</dl> : <p className="mt-2 text-small">{products?.status === 'available' ? 'No mapped quotation families.' : 'Product evidence unavailable.'}</p>}
      {products?.status === 'partial' ? <p className="mt-1 text-small text-content-muted">Some quotation lines have incomplete family evidence.</p> : null}
      <Link className="mt-2 inline-flex min-h-11 items-center text-small font-semibold text-brand-700" href={path('commercial')}>View quotations and products</Link>
    </div>
  </section>;
}

/** Same permission check and full-queue source as the Inbound Work Center. */
export async function PackagingInboundQueueSummary({ panel = false }: { panel?: boolean } = {}) {
  const summary = await inboundActionCounts();
  return <div role="region" aria-label="Inbound workflow shortcuts" className={panel ? 'rounded-panel border border-line bg-surface p-4' : 'mt-3 border-t border-line pt-3'}>
    <h3 className="text-small font-semibold">Inbound Work Center queues</h3>
    <p className="text-small text-content-muted">{summary ? `Covers ${number.format(summary.total)} inquiries you can access. Totals can lag briefly as records change.` : 'Queue counts are temporarily unavailable.'}</p>
    <ul className="flex flex-wrap gap-2 pt-2">{Object.entries(ACTIVE_INBOUND_QUEUES).map(([key, label]) => {
      const queue = key as ActiveInboundQueue;
      return <li key={key}><Link prefetch={false} href={inboundActionQueueHref(queue)} className="text-small font-semibold text-brand-700">{label} ({count(summary?.counts[queue])})</Link></li>;
    })}</ul>
  </div>;
}
