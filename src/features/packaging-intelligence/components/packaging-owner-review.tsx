import Link from 'next/link';
import React from 'react';
import { inboundActionQueueHref } from '@/features/integrations/interakt/inbound-action-page';
import { type PackagingKpiKey, type PackagingKpiValue } from '@/lib/reporting/packaging-kpis';

type Counts = { replyNow: number | null; overdue: number | null; awaitingOutcome: number | null };
type ReviewMetrics = { inquiries: PackagingKpiValue; opportunities?: PackagingKpiValue; quotes: PackagingKpiValue; confirmedSends?: number | null; ordersOpened?: number | null; won: PackagingKpiValue };
type Props = {
  dailyPath: '/dashboard' | '/mobile/owner' | '/dashboard/owner-brief';
  focused?: boolean;
  comparisonLabel?: string;
  comparison?: Partial<Record<PackagingKpiKey, PackagingKpiValue>>;
  periodLabel: string;
  timeZone: string;
  metrics: ReviewMetrics;
  currentCounts: Counts;
  /** Period parameters only; never carry employee, stage or customer filters into an action queue. */
  reportQuery: string;
  hasRecordFilters: boolean;
};

const format = new Intl.NumberFormat('en-IN');
const countText = (count: number | null) => typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? format.format(count) : 'Count unavailable';
const queueLink = 'flex min-h-11 items-center justify-between gap-3 rounded-lg px-2 py-2 text-small font-semibold text-brand-700 hover:bg-surface-2';

export function PackagingOwnerReview({
  dailyPath, periodLabel, timeZone, metrics, currentCounts, reportQuery, hasRecordFilters, focused, comparison, comparisonLabel,
}: Props) {
  function reportLink(dimension: 'inquiries' | 'quotes' | 'quoteSends' | 'leads', metric?: 'salesWon' | 'opportunitiesCreated') {
    const query = new URLSearchParams(reportQuery);
    query.set('biSection', 'evidence');
    query.set('biEvidence', dimension);
    if (metric) query.set('biMetric', metric);
    return '/reports?' + query.toString() + '#source-records';
  }
  const selectedPeriod = new URLSearchParams(reportQuery).get('biPeriod') ?? 'today';
  const periods = [
    { id:'today', label:'Today', query:'?biPeriod=today&biCompare=none#owner-review' },
    { id:'yesterday', label:'Yesterday', query:focused ? '?biPeriod=yesterday' : '?biPeriod=yesterday&biCompare=none#owner-review' },
    ...(focused ? [{ id:'last_week', label:'Last complete week', query:'?biPeriod=last_week' }] : []),
  ];
  const figures: { label: string; value: PackagingKpiValue; href: string; previous?: PackagingKpiValue }[] = [
    { label: 'New inquiries', value: metrics.inquiries, href: reportLink('inquiries'), previous: comparison?.inquiriesStarted },
    ...(metrics.opportunities ? [{ label: 'New CRM opportunities', value: metrics.opportunities, href: reportLink('leads', 'opportunitiesCreated'), previous: comparison?.opportunitiesCreated }] : []),
    { label: 'Quotations created', value: metrics.quotes, href: reportLink('quotes'), previous: comparison?.quotesCreated },
    { label: 'Confirmed quote sends', value: typeof metrics.confirmedSends === 'number'
      ? { status: 'available', count: metrics.confirmedSends } as const : { status: 'unavailable', reason: 'source' } as const, href: reportLink('quoteSends') },
    { label: 'First recorded wins', value: metrics.won, href: reportLink('leads', 'salesWon'), previous: comparison?.salesWon },
    ...(metrics.ordersOpened === undefined ? [] : [{
      label: 'Production orders created',
      value: typeof metrics.ordersOpened === 'number'
        ? { status: 'available', count: metrics.ordersOpened } as const : { status: 'unavailable', reason: 'source' } as const,
      href: '/reports?' + new URLSearchParams(reportQuery ? reportQuery + '&biSection=operations' : 'biSection=operations') + '#report-detail',
    }]),
  ];
  const queues = [
    { label: 'Quotes pending approval', href: '/quotes?status=pending_approval' },
    { label: 'Inbound replies due', href: inboundActionQueueHref('reply_now'), count: currentCounts.replyNow },
    { label: 'Overdue inbound follow-ups', href: '/leads/inbound?status=overdue', count: currentCounts.overdue },
    { label: 'Meetings awaiting outcome', href: '/leads/meetings?view=awaiting', count: currentCounts.awaitingOutcome },
    ...(!focused ? [{ label: 'Orders', href: '/orders', count: undefined }, { label: 'Production and dispatch', href: '/dispatch-board', count: undefined }] : []),
  ];
  const periodSection = <section aria-label="Activity in the selected period" className="min-w-0">
        <h3 className="text-small font-semibold text-content-primary">What changed · 5 min</h3>
        <p className="mt-1 text-small text-content-muted">{periodLabel} · {timeZone}{comparisonLabel ? ' · Compared with ' + comparisonLabel : ''}{hasRecordFilters ? ' · Filtered figures. Clear record filters to open matching source records here.' : ''}</p>
        <ul className="mt-2 divide-y divide-line">
          {figures.map(figure => <li key={figure.label}>
            {hasRecordFilters
              ? <p className="flex min-h-11 items-center justify-between gap-3 px-2 py-2 text-small font-semibold text-content-primary"><span>{figure.label}</span><span className={focused ? "shrink-0 text-right tabular-nums" : undefined}>{figure.value.status === 'available' ? countText(figure.value.count) : 'Count unavailable'}</span></p>
              : <Link href={figure.href} prefetch={false} className={queueLink}><span>{figure.label}</span><span className={focused ? "shrink-0 text-right tabular-nums" : undefined}>{figure.value.status === 'available' ? countText(figure.value.count) : 'Count unavailable'}{figure.previous?.status === 'available' ? <small className="ml-2 whitespace-nowrap font-normal text-content-muted">vs {countText(figure.previous.count)}</small> : null}</span></Link>}
          </li>)}
        </ul>
      </section>;
  const workSection = <section aria-label="Current work queues" className="min-w-0">
        <h3 className="text-small font-semibold text-content-primary">What needs attention · 15 min</h3>
        <p className="mt-1 text-small text-content-muted">Current work, not limited to the report dates. These links open the existing queues.</p>
        <ul className="mt-2 grid gap-x-4 gap-y-1 md:grid-cols-2">
          {queues.map(queue => <li key={queue.href}>
            <Link href={queue.href} prefetch={false} className={queueLink}>
              <span>{queue.label}</span><span className="shrink-0 text-xs text-content-muted">{queue.count === undefined ? 'Open' : countText(queue.count)}</span>
            </Link>
          </li>)}
        </ul>
      </section>;
  return <section id="owner-review" aria-labelledby="owner-review-title"
    className="min-w-0 scroll-mt-24 rounded-panel border border-line bg-surface p-4 md:p-5">
    <header className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h2 id="owner-review-title" className="text-section font-semibold text-content-primary">30-minute owner review</h2>
        <p className="mt-1 text-small text-content-muted">See what changed, open the work that needs attention, and return here after acting.</p>
      </div>
      <nav aria-label="Daily review periods" className="flex flex-wrap gap-2">
        {periods.map(period => <Link key={period.id} href={dailyPath + period.query} prefetch={false}
          aria-current={selectedPeriod === period.id ? 'page' : undefined}
          className={queueLink + (selectedPeriod === period.id ? ' border border-line bg-surface-2' : '')}>
            {period.label}
          </Link>)}
      </nav>
    </header>
    <div className="mt-3 grid gap-4 lg:grid-cols-[1fr_1.35fr]">
      {focused ? <>{workSection}{periodSection}</> : <>{periodSection}{workSection}</>}
    </div>
    <p className="mt-3 border-t border-line pt-3 text-small text-content-muted"><strong>Close the loop · 10 min:</strong> Open the relevant record to approve, reassign, or follow up where your role allows. Return here and refresh to see what is still open.</p>
  </section>;
}
