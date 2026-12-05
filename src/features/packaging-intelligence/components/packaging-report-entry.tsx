import { loadPackagingReport } from '@/lib/reporting/packaging-kpi-source';
import { PACKAGING_COMPARISONS, PACKAGING_DATE_PRESETS } from '@/lib/reporting/packaging-dates';
import { PACKAGING_REPORT_QUERY_KEYS, type PackagingReportSearch } from '@/lib/reporting/packaging-request';
import { PACKAGING_KPI_KEYS, PACKAGING_KPI_LABELS } from '@/lib/reporting/packaging-kpis';
import { PackagingViewBookmarks } from './packaging-view-bookmarks';
import { PackagingPipelineInsights } from './packaging-pipeline-insights';
import { PackagingMeetingInsights } from './packaging-meeting-insights';
import { PackagingCommercialInsights } from './packaging-commercial-insights';
import { PackagingTeamInsights } from './packaging-team-insights';
import { PackagingTrend } from './packaging-trend';
import { PackagingOverview, type PackagingOverviewProps } from './packaging-overview';

type Surface = PackagingOverviewProps['surface'];
const roots: Record<Surface, string> = { home: '/dashboard', analytics: '/dashboard/analytics', reports: '/reports' };
const dateLabels: Record<(typeof PACKAGING_DATE_PRESETS)[number], string> = {
  today: 'Today', yesterday: 'Yesterday', this_week: 'Current week', last_week: 'Last week',
  this_month: 'Current month', last_month: 'Last month',
  this_quarter: 'Current quarter', last_quarter: 'Last quarter', this_year: 'Current year', last_year: 'Last year',
  ytd: 'Year to date', fiscal_ytd: 'Fiscal year to date', this_fiscal_year: 'Current fiscal year',
  last_fiscal_year: 'Last fiscal year', rolling_7: 'Last 7 days', rolling_14: 'Last 14 days',
  rolling_28: 'Last 4 weeks', rolling_30: 'Last 30 days', rolling_60: 'Last 60 days',
  rolling_90: 'Last 90 days', all_time: 'All time', custom: 'Custom dates',
};
const comparisonLabels: Record<(typeof PACKAGING_COMPARISONS)[number], string> = {
  none: 'No comparison', previous: 'Previous equivalent period', wow: 'Week over week',
  mom: 'Month over month', qoq: 'Quarter over quarter', yoy: 'Year over year', custom: 'Custom comparison',
};
const control = 'min-h-11 rounded-ctl border border-line bg-surface px-3 py-2 text-content-primary focus-visible:shadow-focus-ring';
const label = 'grid gap-1 text-small font-medium text-content-secondary';
const asDateField = (value: string | string[] | undefined) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;

/** A null result preserves the current dashboard and all non-participating workflows. */
export async function renderPackagingReportEntry(surface: Surface, searchParams?: PackagingReportSearch, mobileOwner = false) {
  const entryRoot = mobileOwner && surface === 'home' ? '/mobile/owner' : roots[surface];
  const section = typeof searchParams?.biSection === 'string' ? searchParams.biSection : '';
  const detail = surface !== 'home' && (section === 'commercial' || section === 'pipeline' || section === 'operations' || section === 'evidence') ? section : null;
  const report = await loadPackagingReport(searchParams, 'view', detail);
  if (!report) return null;
  const { request, summary } = report;
  const csvParams = new URLSearchParams();
  for (const key of PACKAGING_REPORT_QUERY_KEYS) {
    const value = searchParams?.[key];
    const raw = Array.isArray(value) ? value[0] : value;
    if (raw && raw.length <= 32) csvParams.set(key, raw);
  }
  const evidenceLink = (dimension: string, page = 1) => roots[surface] + '?biSection=evidence&biEvidence=' + dimension + '&biEvidencePage=' + page + (csvParams.size ? '&' + csvParams.toString() : '');
  const csvUrl = '/api/reports/packaging' + (csvParams.size ? '?' + csvParams.toString() : '');
  const labelFor = (value: typeof request.current) => value.isPartial ? `${value.label} (partial)` : value.label;
  return (
    <div className="min-w-0 space-y-5">
    {report.assignedOnly ? <p role="status" className="rounded-card border border-line bg-surface p-3 text-small text-content-secondary">Assigned records only. Organization-wide reports and exports are unavailable for this role.</p> : null}
    <PackagingOverview surface={surface} current={summary.current} comparison={summary.comparison}
      periodLabel={labelFor(request.current)} comparisonLabel={request.comparison ? labelFor(request.comparison) : undefined}
      organizationName={report.organizationName} meetings={report.meetings ? { upcoming: report.meetings.all.queue.upcoming, awaitingOutcome: report.meetings.all.queue.outcomeOverdue } : null} exportHref={surface !== 'home' && report.allowExports ? csvUrl : undefined}
      periodControls={<div className="space-y-2">
        {request.error ? <p role="status" className="text-small text-warning-fg">{request.error}</p> : null}
        <form method="get" action={entryRoot} className="flex flex-wrap items-end gap-3" aria-label="Reporting dates">
          {detail ? <input type="hidden" name="biSection" value={detail} /> : null}
          <label className={label}>Report period
            <select name="biPeriod" defaultValue={request.preset} className={control}>
              {PACKAGING_DATE_PRESETS.map(preset => <option value={preset} key={preset}>{dateLabels[preset]}</option>)}
            </select>
          </label>
          <label className={label}>Compare with
            <select name="biCompare" defaultValue={request.comparisonKey} className={control}>
              {PACKAGING_COMPARISONS.map(comparison => <option value={comparison} key={comparison}>{comparisonLabels[comparison]}</option>)}
            </select>
          </label>
          {surface !== 'reports' && summary.trend ? <label className={label}>Trend measure
            <select name="biMetric" defaultValue={summary.trend.metric} className={control}>
              {PACKAGING_KPI_KEYS.map(metric => <option value={metric} key={metric}>{PACKAGING_KPI_LABELS[metric]}</option>)}
            </select>
          </label> : null}
          <button type="submit" className="min-h-11 rounded-ctl bg-brand-700 px-4 py-2 text-small font-semibold text-white focus-visible:shadow-focus-ring">Apply dates</button>
          <details className="basis-full">
            <summary className="cursor-pointer text-small text-content-secondary">Custom date inputs</summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <label className={label}>Report start<input className={control} type="date" name="biStart" defaultValue={asDateField(searchParams?.biStart)} /></label>
              <label className={label}>Report end<input className={control} type="date" name="biEnd" defaultValue={asDateField(searchParams?.biEnd)} /></label>
              <label className={label}>Comparison start<input className={control} type="date" name="biPriorStart" defaultValue={asDateField(searchParams?.biPriorStart)} /></label>
              <label className={label}>Comparison end<input className={control} type="date" name="biPriorEnd" defaultValue={asDateField(searchParams?.biPriorEnd)} /></label>
            </div>
          </details>
        </form>
      </div>} />
      {surface !== 'home' && report.allowExports ? <div className="flex flex-wrap gap-3 text-small">
        <a className="font-semibold text-brand-700" href={csvUrl + (csvParams.size ? '&' : '?') + 'format=xlsx'}>Export Excel</a>
        <a className="font-semibold text-brand-700" href={csvUrl + (csvParams.size ? '&' : '?') + 'format=pdf'}>Export PDF</a>
      </div> : null}
      {surface !== 'reports' && summary.trend?.points.length ? <PackagingTrend
        label={PACKAGING_KPI_LABELS[summary.trend.metric] + ' trend'} points={summary.trend.points}
        comparisonLabel={request.comparison ? labelFor(request.comparison) : undefined} /> : null}
      {surface !== 'home' && !report.assignedOnly ? <nav aria-label="Packaging reporting detail">
        <a className="mr-4 text-small font-semibold text-brand-700" href={roots[surface] + (csvParams.size ? '?' + csvParams.toString() : '')}>Team and inquiry coverage</a>
        <a className="mr-4 text-small font-semibold text-brand-700" href={roots[surface] + '?biSection=commercial' + (csvParams.size ? '&' + csvParams.toString() : '')}>Quotation and product details</a>
        <a className="text-small font-semibold text-brand-700" href={roots[surface] + '?biSection=pipeline' + (csvParams.size ? '&' + csvParams.toString() : '')}>CRM pipeline</a>
        {report.enabledOperations ? <a className="ml-4 text-small font-semibold text-brand-700" href={roots[surface] + '?biSection=operations' + (csvParams.size ? '&' + csvParams.toString() : '')}>Trade events and operations</a> : null}
        <a className="ml-4 text-small font-semibold text-brand-700" href={evidenceLink('inquiries')}>Review source records</a>
      </nav> : null}
      {surface !== 'home' && !detail ? <PackagingTeamInsights scorecard={summary.scorecard} providers={summary.providers} /> : null}
      {detail === 'commercial' ? <PackagingCommercialInsights data={report.commercial} /> : null}
      {detail === 'pipeline' ? <PackagingPipelineInsights data={report.pipeline} /> : null}
      {report.operations?.enabledTrade ? <section className="rounded-panel border border-line bg-surface p-5">
        <h2 className="text-section font-semibold">Trade events</h2>
        <p className="text-small text-content-secondary">Captures and linked CRM conversions in the selected period. These are not a revenue or ROI estimate.</p>
        {report.operations.trade ? <p className="mt-3 text-small">{report.operations.trade.captured.toLocaleString()} distinct captures · {report.operations.trade.markedDuplicate.toLocaleString()} marked duplicates · {report.operations.trade.converted.toLocaleString()} CRM leads converted</p> : <p className="mt-3 text-small">Trade-event evidence unavailable.</p>}
      </section> : null}
      {report.operations?.enabledProduction ? <section className="rounded-panel border border-line bg-surface p-5">
        <h2 className="text-section font-semibold">Production orders</h2>
        {report.operations.production ? <p className="mt-3 text-small">{report.operations.production.opened.toLocaleString()} orders created · {report.operations.production.completed.toLocaleString()} completed in the selected period</p> : <p className="mt-3 text-small">Production evidence unavailable.</p>}
      </section> : null}
      {report.evidence && !report.assignedOnly ? <section className="rounded-panel border border-line bg-surface p-5">
        <h2 className="text-section font-semibold text-content-primary">Source records</h2>
        <p className="mt-1 text-small text-content-muted">Audit records in the selected reporting period, sorted newest first.</p>
        <nav className="my-3 flex flex-wrap gap-3 text-small" aria-label="Source record kind">
          {([['inquiries','Inbound inquiries'],['leads','CRM opportunities'],['quotes','Quotations']] as const).map(([key, text]) =>
            <a key={key} aria-current={report.evidence!.dimension === key ? 'page' : undefined} href={evidenceLink(key)} className="font-medium text-brand-700">{text}</a>)}
        </nav>
        {report.evidence.rows === null ? <p className="text-small">Source records unavailable.</p> : !report.evidence.rows.length ? <p className="text-small">No matching records on this page.</p> :
          <div className="overflow-x-auto"><table className="w-full text-small">
            <caption className="sr-only">Source records in the selected reporting period</caption>
            <thead><tr><th scope="col" className="text-left">Reference</th><th scope="col" className="text-left">Recorded time</th><th scope="col" className="text-left">Provider</th></tr></thead>
            <tbody className="divide-y divide-line border-t border-line">{report.evidence.rows.map(row => <tr key={row.id}>
              <th scope="row" className="py-2 text-left font-medium">{row.target ? <a className="text-brand-700" href={row.target}>{row.reference}</a> : row.reference}</th>
              <td>{row.timestamp ? new Date(row.timestamp).toLocaleString('en-IN', { timeZone: report.reportingTimeZone }) : 'Unavailable'}</td>
              <td>{row.context ?? 'Not applicable'}</td>
            </tr>)}</tbody>
          </table></div>}
        <nav className="mt-3 flex gap-4 text-small" aria-label="Source record pages">
          {report.evidence.page > 1 ? <a className="text-brand-700" href={evidenceLink(report.evidence.dimension, report.evidence.page - 1)}>Previous page</a> : null}
          <span>Page {report.evidence.page}</span>
          {report.evidence.hasMore ? <a className="text-brand-700" href={evidenceLink(report.evidence.dimension, report.evidence.page + 1)}>Next page</a> : null}
        </nav>
      </section> : null}
      {surface === 'reports' && !report.assignedOnly ? <PackagingViewBookmarks ownerKey={report.bookmarkOwnerKey}
        currentHref={entryRoot + (csvParams.size ? '?' + csvParams.toString() : '')} /> : null}
      {surface === 'reports' ? <PackagingMeetingInsights meetings={report.meetings} followups={report.followups} /> : null}
    </div>
  );
}
