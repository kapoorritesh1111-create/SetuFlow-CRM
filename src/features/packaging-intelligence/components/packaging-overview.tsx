import Link from 'next/link';
import React, { type ReactNode } from 'react';
import {
  Activity, ArrowRight, CalendarDays, ChartColumn, Download, FileText,
  GitBranch, Inbox, LayoutDashboard, Trophy, UsersRound,
} from 'lucide-react';
import { StatusBadge } from '@/components/ui/status-badge';
import {
  workspaceActionClass,
  workspaceHeroClass,
  workspaceInsetClass,
  workspaceMetricClass,
  workspacePanelClass,
  workspaceSecondaryButtonClass,
} from '@/components/ui/workspace-surfaces';
import {
  PACKAGING_KPI_LABELS,
  type PackagingKpiKey,
  type PackagingKpiValue,
} from '@/lib/reporting/packaging-kpis';

type Metrics = Record<PackagingKpiKey, PackagingKpiValue>;
type WorkspaceLink = { title: string; icon: typeof Inbox; href: string; description: string };

export type PackagingOverviewProps = {
  surface: 'home' | 'analytics' | 'reports';
  /** The mobile shell is width-constrained even on tablet or desktop viewports. */
  compact?: boolean;
  current: Metrics;
  comparison?: Metrics | null;
  periodLabel: string;
  comparisonLabel?: string;
  organizationName?: string;
  periodControls?: ReactNode;
  reportingTimeZone?: string;
  reportLibrary?: Array<Omit<WorkspaceLink, 'icon'> & { icon: 'inbound' | 'pipeline' | 'quotes' | 'meetings' | 'team' | 'operations' }>;
  /** Same-workspace export URL; only pass when the server grants export access. */
  exportHref?: string;
  /** Only show a meeting snapshot when loaded through the authorized meeting metric source. */
  meetings?: { upcoming: number; awaitingOutcome: number } | null;
};

const headlineMetrics = ['inquiriesStarted', 'opportunitiesCreated', 'quotesCreated', 'salesWon'] as const;
const inboundMetrics = ['inquiriesStarted', 'inboundQualified', 'inboundSalesWon'] as const;

const metricIcons = {
  inquiriesStarted: Inbox,
  opportunitiesCreated: UsersRound,
  quotesCreated: FileText,
  salesWon: Trophy,
  inboundQualified: GitBranch,
  inboundSalesWon: Trophy,
};

const screenContent = {
  home: { eyebrow: 'Packaging intelligence', title: 'Business command center', subtitle: 'Packaging sales and operations', icon: LayoutDashboard },
  analytics: { eyebrow: 'Analytics', title: 'Business performance', subtitle: 'Sales, inquiries and packaging insights', icon: ChartColumn },
  reports: { eyebrow: 'Report center', title: 'Business reports & insights', subtitle: 'Review portfolio activity and open the source workflows', icon: FileText },
} as const;

const reportLinks = [
  { title: 'Inbound sales', icon: Inbox, href: '/leads/inbound', description: 'Review inquiries, assignments and follow-ups.' },
  { title: 'CRM & pipeline', icon: GitBranch, href: '/pipeline', description: 'Open the existing opportunity pipeline and stages.' },
  { title: 'Quotations', icon: FileText, href: '/quotes', description: 'Open quotations, quote versions and status.' },
  { title: 'Meetings & follow-ups', icon: CalendarDays, href: '/leads/meetings', description: 'Open customer meetings and review outcomes.' },
] as const;
const reportIcons = { inbound: Inbox, pipeline: GitBranch, quotes: FileText, meetings: CalendarDays, team: UsersRound, operations: Activity } as const;

const int = new Intl.NumberFormat('en-IN');
const percentage = new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 1 });
const interactive = 'focus-visible:shadow-focus-ring focus-visible:outline-none motion-safe:transition-colors hover:bg-surface-2';

function asCount(metric: PackagingKpiValue | undefined) {
  return metric?.status === 'available' ? metric.count : null;
}

function Count({ value }: { value: number | null }) {
  return value === null ? <span className="text-small font-medium text-content-muted">Unavailable</span> : <>{int.format(value)}</>;
}

function ComparisonBadge({ current, previous }: { current: number | null; previous: number | null }) {
  if (current === null || previous === null) return <span className="text-small text-content-muted">Comparison unavailable</span>;
  const difference = current - previous;
  if (difference === 0) return <StatusBadge label="No change" dot={false} />;
  if (previous === 0) return <StatusBadge label={`↑ ${int.format(difference)} from zero`} tone="info" dot={false} />;
  return <StatusBadge label={`${difference > 0 ? '↑' : '↓'} ${percentage.format(Math.abs(difference) / previous)}`} tone={difference > 0 ? 'success' : 'danger'} dot={false} />;
}

function MetricTile({
  metric, value, previous, comparisonLabel, compact = false,
}: {
  metric: PackagingKpiKey;
  value: PackagingKpiValue;
  previous?: PackagingKpiValue;
  comparisonLabel?: string;
  compact?: boolean;
}) {
  const Icon = metricIcons[metric];
  const currentCount = asCount(value);
  const previousCount = asCount(previous);
  const showComparison = previous !== undefined;
  return (
    <article className={`${workspaceMetricClass} min-w-0 space-y-3 p-4`}>
      <div className={compact ? "flex min-w-0 flex-col items-start gap-2" : "flex min-w-0 items-center gap-2.5"}>
        <span className="shrink-0 rounded-ctl bg-info-bg p-2.5 text-info-fg"><Icon className="h-4 w-4" aria-hidden="true" /></span>
        <h3 className="min-w-0 break-words text-small font-semibold text-content-secondary">{PACKAGING_KPI_LABELS[metric]}</h3>
      </div>
      <p className="text-display font-semibold tabular-nums text-content-primary"><Count value={currentCount} /></p>
      {showComparison && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <ComparisonBadge current={currentCount} previous={previousCount} />
          {previousCount !== null && (
            <p className="text-small text-content-muted">vs. {int.format(previousCount)}{comparisonLabel ? ` · ${comparisonLabel}` : ''}</p>
          )}
        </div>
      )}
    </article>
  );
}

function SectionHeading({ title, icon: Icon }: { title: string; icon: typeof Inbox }) {
  return <h2 className="flex items-center gap-2 text-section font-semibold text-content-primary"><Icon className="h-4 w-4 text-brand-700" aria-hidden="true" />{title}</h2>;
}

function OperationalLink({
  title, icon: Icon, href, description,
}: WorkspaceLink) {
  return (
    <Link href={href} className={`${workspaceActionClass} ${interactive} flex min-h-12 min-w-0 items-start gap-3 p-3.5`}>
      <span className="shrink-0 rounded-ctl bg-info-bg p-2.5 text-info-fg"><Icon className="h-4 w-4" aria-hidden="true" /></span>
      <div className="min-w-0 flex-1">
        <span className="text-body font-semibold text-content-primary">{title}</span>
        <p className="text-small text-content-muted">{description}</p>
      </div>
      <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-content-muted" aria-hidden="true" />
    </Link>
  );
}

function InboundSummary({ current, quickView = false }: { current: Metrics; quickView?: boolean }) {
  return (
    <div className={`${workspacePanelClass} p-5`}>
      <SectionHeading title={quickView ? "Sales quick view" : "Inbound outcomes"} icon={Inbox} />
      <dl className="mt-3 divide-y divide-line">
        {(quickView ? [...inboundMetrics, 'quotesCreated' as const] : inboundMetrics).map(metric => (
          <div key={metric} className="flex items-center justify-between gap-3 py-3 text-small">
            <dt className="text-content-secondary">{PACKAGING_KPI_LABELS[metric]}</dt>
            <dd className="shrink-0 text-right font-semibold tabular-nums text-content-primary"><Count value={asCount(current[metric])} /></dd>
          </div>
        ))}
      </dl>
      <p className="text-small text-content-muted">Counts use their own event dates. These are not a conversion funnel.</p>
    </div>
  );
}

function ComparisonRow({ current, previous }: { current: number | null; previous: number | null }) {
  if (current === null || previous === null) return null;
  // Normalize each metric independently. The Data table is the accessible source;
  // these paired bars are a supplemental visual, not a cross-metric scale.
  const max = Math.max(1, current, previous);
  return (
    <svg viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true" className="h-4 w-full">
      <rect width="100" height="4" rx="1" className="fill-surface-3" />
      <rect y="8" width="100" height="4" rx="1" className="fill-surface-3" />
      <rect width={100 * current / max} height="4" rx="1" className="fill-brand-700" />
      <rect y="8" width={100 * previous / max} height="4" rx="1" className="fill-accent-500" />
    </svg>
  );
}

function PeriodComparison({
  current, comparison, comparisonLabel,
}: Pick<PackagingOverviewProps, 'current' | 'comparison' | 'comparisonLabel'>) {
  return (
    <div className={`${workspacePanelClass} min-w-0 p-5`}>
      <SectionHeading title="Period comparison" icon={Activity} />
      {comparison ? (
        <>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-small text-content-secondary">
            <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-brand-700" aria-hidden="true" />Selected period</span>
            <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-accent-500" aria-hidden="true" />{comparisonLabel || 'Comparison period'}</span>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-small">
              <caption className="sr-only">Selected and comparison period metrics</caption>
              <thead className="text-content-muted">
                <tr>
                  <th scope="col" className="pb-2 text-left font-medium">Metric</th>
                  <th scope="col" className="w-1/3 pb-2 font-medium"><span className="sr-only">Visual comparison</span></th>
                  <th scope="col" className="pb-2 text-right font-medium">Selected</th>
                  <th scope="col" className="pb-2 pl-3 text-right font-medium">Comparison</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line border-t border-line">
                {headlineMetrics.map(metric => {
                  const value = asCount(current[metric]);
                  const previous = asCount(comparison[metric]);
                  return (
                    <tr key={metric}>
                      <th scope="row" className="py-2.5 pr-2 text-left font-medium text-content-secondary">{PACKAGING_KPI_LABELS[metric]}</th>
                      <td className="px-2"><ComparisonRow current={value} previous={previous} /></td>
                      <td className="text-right font-semibold tabular-nums text-content-primary"><Count value={value} /></td>
                      <td className="pl-3 text-right tabular-nums text-content-secondary"><Count value={previous} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : <p className="mt-3 text-small text-content-muted">No comparison period selected.</p>}
    </div>
  );
}

function WorkflowLinks({ heading, links = reportLinks, compact = false }: { heading: string; links?: readonly WorkspaceLink[]; compact?: boolean }) {
  return (
    <div className={`${workspacePanelClass} p-5`}>
      <SectionHeading title={heading} icon={ChartColumn} />
      <div className={`mt-3 grid grid-cols-1 gap-3 ${compact ? "" : "sm:grid-cols-2"}`}>
        {links.map(link => <OperationalLink key={link.href} {...link} />)}
      </div>
    </div>
  );
}

function MeetingSummary({ meetings }: Pick<PackagingOverviewProps, 'meetings'>) {
  return (
    <div className={`${workspacePanelClass} p-5`}>
      <SectionHeading title="Customer meetings" icon={CalendarDays} />
      {meetings ? (
        <dl className="mt-3 grid grid-cols-2 gap-2">
          {([['Upcoming', meetings.upcoming], ['Awaiting outcome', meetings.awaitingOutcome]] as const).map(([title, count]) => (
            <div key={title} className={`${workspaceInsetClass} min-w-0 p-3`}>
              <dt className="text-small text-content-secondary">{title}</dt>
              <dd className="mt-1 text-title font-semibold tabular-nums text-content-primary">{int.format(count)}</dd>
            </div>
          ))}
        </dl>
      ) : <p className="mt-3 text-small text-content-muted">Review scheduled meetings and outstanding outcomes in the meetings workspace.</p>}
      <Link href="/leads/meetings" className={`${interactive} mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-ctl px-2 text-small font-semibold text-brand-700`}>
        View meetings <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    </div>
  );
}

/** Presentation only. The existing workspace routes own membership, entitlements, dates and data. */
export function PackagingOverview({
  surface, compact = false, current, comparison, periodLabel, comparisonLabel, organizationName, periodControls, exportHref, meetings, reportingTimeZone, reportLibrary,
}: PackagingOverviewProps) {
  const { eyebrow, title, subtitle, icon: ScreenIcon } = screenContent[surface];
  const primaryMetrics = surface === 'reports' ? [...inboundMetrics, 'quotesCreated' as const] : headlineMetrics;
  const someUnavailable = primaryMetrics.some(metric => current[metric].status === 'unavailable');

  return (
    <section aria-label={title} className="min-w-0 space-y-5">
      <header className={`${workspaceHeroClass} grid min-w-0 gap-2.5 p-3.5 sm:px-5 sm:py-4`}>
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-caption font-semibold uppercase text-brand-700"><ScreenIcon className="h-4 w-4" aria-hidden="true" />{eyebrow}</p>
          <h1 className="mt-0.5 text-title font-semibold text-content-primary">{title}</h1>
          <p className="mt-0.5 text-small text-content-secondary">{organizationName ? `${organizationName} · ${subtitle}` : subtitle}</p>
        </div>
        <div className="min-w-0 space-y-1.5">
          {periodControls}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <p className="flex min-w-0 items-start gap-1.5 text-small font-medium text-content-secondary">
              <CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" aria-hidden="true" />
              <span>{periodLabel}{comparison && comparisonLabel ? ` vs. ${comparisonLabel}` : ''}{reportingTimeZone ? ` · ${reportingTimeZone}` : ''}</span>
            </p>
            {surface !== 'home' && exportHref && (
              <a href={exportHref} className={`${workspaceSecondaryButtonClass} inline-flex min-h-11 items-center gap-2 rounded-ctl px-3 text-small font-semibold`}>
                <Download className="h-4 w-4" aria-hidden="true" /> Export CSV
              </a>
            )}
          </div>
        </div>
      </header>

      {someUnavailable && <p role="status" className={`${workspaceInsetClass} px-4 py-3 text-small text-content-secondary`}>Some source records are unavailable. Those counts are not shown as zero.</p>}

      {surface !== 'reports' && (
        <section aria-label="Key business measures" className={`grid gap-3 ${compact ? "grid-cols-2" : "grid-cols-1 sm:grid-cols-2 xl:grid-cols-4"}`}>
          {headlineMetrics.map(metric => (
            <MetricTile key={metric} compact={compact} metric={metric} value={current[metric]} previous={comparison?.[metric]} comparisonLabel={comparisonLabel} />
          ))}
        </section>
      )}

      {surface === 'home' ? (
        <div className={`grid grid-cols-1 gap-4 ${compact ? "" : "xl:grid-cols-3"}`}>
          <div className={compact ? "min-w-0" : "min-w-0 xl:col-span-2"}><WorkflowLinks heading="Sales workspaces" compact={compact} /></div>
          <MeetingSummary meetings={meetings} />
        </div>
      ) : surface === 'analytics' ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <div className="min-w-0 xl:col-span-2"><PeriodComparison current={current} comparison={comparison} comparisonLabel={comparisonLabel} /></div>
          <InboundSummary current={current} />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <div className="xl:col-span-2"><WorkflowLinks heading={reportLibrary ? "Report library" : "Report workspaces"} links={reportLibrary?.map(item => ({ ...item, icon: reportIcons[item.icon] }))} /></div>
          <InboundSummary current={current} quickView />
        </div>
      )}
    </section>
  );
}
