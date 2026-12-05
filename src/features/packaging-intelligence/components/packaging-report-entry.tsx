import { loadPackagingReport } from '@/lib/reporting/packaging-kpi-source';
import { PACKAGING_COMPARISONS, PACKAGING_DATE_PRESETS } from '@/lib/reporting/packaging-dates';
import { PACKAGING_REPORT_QUERY_KEYS, packagingExportDetail, type PackagingReportSearch } from '@/lib/reporting/packaging-request';
import { PACKAGING_KPI_KEYS, PACKAGING_KPI_LABELS } from '@/lib/reporting/packaging-kpis';
import { INQUIRY_PROVIDERS, PACKAGING_INQUIRY_STATUSES, PACKAGING_QUOTE_STATUSES, packagingFilterParams, packagingFilterSummary } from '@/lib/reporting/packaging-filters';
import { PackagingViewBookmarks } from './packaging-view-bookmarks';
import { PackagingSavedViewsPanel } from './packaging-saved-views-panel';
import { PackagingInboundQueueSummary, PackagingOwnerActions } from './packaging-owner-actions';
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
  const report = await loadPackagingReport(searchParams, 'view', surface === 'home' && !mobileOwner ? 'dashboard' : detail);
  if (!report) return null;
  const { request, summary, filters, filterOptions } = report;
  const canExport = surface !== 'home' && report.allowExports && filters.ok && !request.error;
  const active = filters.filters;
  const dateParams = new URLSearchParams();
  for (const key of PACKAGING_REPORT_QUERY_KEYS) {
    const value = searchParams?.[key];
    const raw = Array.isArray(value) ? value[0] : value;
    if (raw && raw.length <= 32) dateParams.set(key, raw);
  }
  const csvParams = new URLSearchParams(dateParams);
  if (filters.ok) for (const [key, value] of packagingFilterParams(active)) csvParams.set(key, value);
  const resetParams = new URLSearchParams(dateParams);
  if (detail) resetParams.set('biSection', detail);
  if (detail === 'evidence' && report.evidence) resetParams.set('biEvidence', report.evidence.dimension);
  const clearFiltersHref = entryRoot + (resetParams.size ? '?' + resetParams.toString() : '');
  const evidenceLink = (dimension: string, page = 1, metric?: 'inboundQualified' | 'salesWon' | 'inboundSalesWon' | null) =>
    roots[surface] + '?biSection=evidence&biEvidence=' + dimension + '&biEvidencePage=' + page
      + (metric ? '&biMetric=' + metric : '') + (csvParams.size ? '&' + csvParams.toString() : '');
  const bookmarkParams = new URLSearchParams(dateParams);
  if (detail) bookmarkParams.set('biSection', detail);
  if (detail === 'evidence' && report.evidence) bookmarkParams.set('biEvidence', report.evidence.dimension);
  const serverViewSupportsActiveFilters = filters.ok && !active.customer && !active.employee && !active.productFamily && active.stage?.kind !== 'crm';
  if (serverViewSupportsActiveFilters) {
    if (active.provider) bookmarkParams.set('biProvider',active.provider);
    if (active.stage) bookmarkParams.set('biStage',active.stage.kind+':'+active.stage.value);
  }
  const trendMetric = summary.trend?.metric;
  if (trendMetric) bookmarkParams.set('biMetric', trendMetric);
  const exportParams = new URLSearchParams(csvParams);
  const exportDetail = packagingExportDetail(detail);
  if (exportDetail && !report.detailOmittedByFilters) exportParams.set('biSection', exportDetail);
  const csvUrl = '/api/reports/packaging' + (exportParams.size ? '?' + exportParams.toString() : '');
  const reportHref = (section?: 'pipeline' | 'commercial' | 'operations', anchor?: string) => {
    const params = new URLSearchParams(csvParams);
    if (section) params.set('biSection', section);
    return roots.reports + (params.size ? '?' + params.toString() : '') + (anchor ? '#' + anchor : '');
  };
  const reportLibrary: PackagingOverviewProps['reportLibrary'] = surface === 'reports' && !report.assignedOnly ? [
    { title: 'Inbound sales', icon: 'inbound', href: evidenceLink('inquiries') + '#source-records', description: 'Review aggregate inquiries and open the underlying workflow records.' },
    { title: 'CRM & pipeline', icon: 'pipeline', href: reportHref('pipeline', 'report-detail'), description: 'See open stages, recorded wins and losses.' },
    { title: 'Quotations & products', icon: 'quotes', href: reportHref('commercial', 'report-detail'), description: 'Review quotation lifecycle, value and packaging families.' },
    { title: 'Meetings & follow-ups', icon: 'meetings', href: reportHref(undefined, 'meeting-report'), description: 'See recorded outcomes, overdue work and upcoming meetings.' },
    { title: 'People & feed coverage', icon: 'team', href: reportHref(undefined, 'team-report'), description: 'See recorded team activity and provider coverage.' },
    ...(report.enabledOperations ? [{ title: 'Trade events & operations', icon: 'operations' as const, href: reportHref('operations', 'report-detail'), description: 'Review the operations measures available to this organization.' }] : []),
  ] : undefined;
  const labelFor = (value: typeof request.current) => value.isPartial ? `${value.label} (partial)` : value.label;
  const stageLabel = (status: string) => status.charAt(0).toUpperCase() + status.slice(1).replaceAll('_', ' ');
  const activeStage = active.stage ? active.stage.kind + ':' + active.stage.value : '';
  return (
    <div className="min-w-0 space-y-5">
    {report.assignedOnly ? <p role="status" className="rounded-card border border-line bg-surface p-3 text-small text-content-secondary">Assigned records only. Organization-wide reports and exports are unavailable for this role.</p> : null}
    {filters.active ? <p role="status" className="rounded-card border border-line bg-surface p-3 text-small text-content-secondary">
      {!filters.ok ? filters.error : <>Applied: {packagingFilterSummary(active).join(' · ')}. Counts and trends without matching source fields display as unavailable. Meetings, follow-ups, team and detailed pipeline/commercial/operations reports use date-only scope; clear these filters to see them.</>}
      {' '}<a href={clearFiltersHref} className="font-semibold text-brand-700 underline">Clear filters</a>
    </p> : null}
    <PackagingOverview surface={surface} current={summary.current} comparison={summary.comparison}
      periodLabel={labelFor(request.current)} comparisonLabel={request.comparison ? labelFor(request.comparison) : undefined}
      organizationName={report.organizationName} reportingTimeZone={report.reportingTimeZone} reportLibrary={reportLibrary} meetings={report.meetings ? { upcoming: report.meetings.all.queue.upcoming, awaitingOutcome: report.meetings.all.queue.outcomeOverdue } : null} exportHref={canExport ? csvUrl : undefined}
      periodControls={<div className="space-y-2">
        {request.error ? <p role="alert" className="text-small text-warning-fg">{request.error} Apply a valid date range before exporting or saving this report.</p> : null}
        <form method="get" action={entryRoot} className="flex flex-wrap items-end gap-3" aria-label="Report dates and filters">
          {detail ? <input type="hidden" name="biSection" value={detail} /> : null}
          {detail === 'evidence' && report.evidence ? <input type="hidden" name="biEvidence" value={report.evidence.dimension} /> : null}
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
          <button type="submit" className="min-h-11 rounded-ctl bg-brand-700 px-4 py-2 text-small font-semibold text-white focus-visible:shadow-focus-ring">Apply filters</button>
          <details className="basis-full" open={filters.active || undefined}>
            <summary className="cursor-pointer text-small text-content-secondary">Report filters</summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <label className={label}>Inbound provider
                <select name="biProvider" className={control} defaultValue={active.provider ?? ''}>
                  <option value="">All recorded providers</option>
                  {INQUIRY_PROVIDERS.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
                </select>
              </label>
              {filterOptions.employees?.length ? <label className={label}>Recorded employee
                <select name="biEmployee" className={control} defaultValue={active.employee ?? ''}>
                  <option value="">All recorded employees</option>
                  {filterOptions.employees.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label> : <p className="text-small text-content-muted">Employee choices are unavailable for this workspace.</p>}
              {filterOptions.productFamilies?.length ? <label className={label}>Product family on quote
                <select name="biProductFamily" className={control} defaultValue={active.productFamily ?? ''}>
                  <option value="">All product families</option>
                  {filterOptions.productFamilies.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label> : <p className="text-small text-content-muted">Product family choices are unavailable for this workspace.</p>}
              <label className={label}>Current status or stage
                <select name="biStage" className={control} defaultValue={activeStage}>
                  <option value="">All current statuses</option>
                  <optgroup label="Inquiry status">{PACKAGING_INQUIRY_STATUSES.map(status => <option value={'inquiry:' + status} key={status}>{stageLabel(status)}</option>)}</optgroup>
                  <optgroup label="Quotation status">{PACKAGING_QUOTE_STATUSES.map(status => <option value={'quotation:' + status} key={status}>{stageLabel(status)}</option>)}</optgroup>
                  {filterOptions.crmStages?.length ? <optgroup label="CRM pipeline stage">{filterOptions.crmStages.map(option => <option value={'crm:' + option.value} key={option.value}>{option.label}</option>)}</optgroup> : null}
                </select>
              </label>
              <label className={label}>Customer CRM record
                <input className={control} name="biCustomer" defaultValue={active.customer ?? ''} autoComplete="off" maxLength={36}
                  list={filterOptions.recentCustomers?.length ? 'packaging-recent-crm-records' : undefined} placeholder="Choose or enter a CRM opportunity ID" />
              </label>
              {filterOptions.recentCustomers?.length ? <datalist id="packaging-recent-crm-records">
                {filterOptions.recentCustomers.map(option => <option key={option.value} value={option.value} label={option.label} />)}
              </datalist> : null}
            </div>
            <p className="mt-2 text-small text-content-muted">Employee filters use the recorded event actor, not the current assignee. Product uses the current frozen quote version. Customer filters match one linked CRM opportunity; suggestions are recent records. Team-level and directory-wide customer filters are not available.</p>
          </details>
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
      {canExport ? <div className="flex flex-wrap gap-3 text-small">
        <a className="font-semibold text-brand-700" href={csvUrl + (exportParams.size ? '&' : '?') + 'format=xlsx'}>Export Excel</a>
        <a className="font-semibold text-brand-700" href={csvUrl + (exportParams.size ? '&' : '?') + 'format=pdf'}>Export PDF</a>
        <span className="text-content-muted">{exportDetail && !report.detailOmittedByFilters ? 'Includes the KPI summary and matching report details.' : 'KPI summary only. Individual source records are not included.'}</span>
      </div> : null}
      {surface === 'home' && !report.assignedOnly && !filters.active
        ? mobileOwner ? <PackagingInboundQueueSummary panel /> : <PackagingOwnerActions report={report} reportParams={dateParams} /> : null}
      {surface === 'reports' && !detail && !report.assignedOnly && !filters.active ? <PackagingInboundQueueSummary panel /> : null}
      {surface !== 'reports' && summary.trend?.points.length ? <PackagingTrend
        label={PACKAGING_KPI_LABELS[summary.trend.metric] + ' trend'} points={summary.trend.points}
        comparisonLabel={request.comparison ? labelFor(request.comparison) : undefined} /> : null}
      {surface === 'analytics' && !report.assignedOnly ? <nav aria-label="Packaging reporting detail">
        <a className="mr-4 text-small font-semibold text-brand-700" href={roots[surface] + (csvParams.size ? '?' + csvParams.toString() : '')}>Team and inquiry coverage</a>
        <a className="mr-4 text-small font-semibold text-brand-700" href={roots[surface] + '?biSection=commercial' + (csvParams.size ? '&' + csvParams.toString() : '')}>Quotation and product details</a>
        <a className="text-small font-semibold text-brand-700" href={roots[surface] + '?biSection=pipeline' + (csvParams.size ? '&' + csvParams.toString() : '')}>CRM pipeline</a>
        {report.enabledOperations ? <a className="ml-4 text-small font-semibold text-brand-700" href={roots[surface] + '?biSection=operations' + (csvParams.size ? '&' + csvParams.toString() : '')}>Trade events and operations</a> : null}
        <a className="ml-4 text-small font-semibold text-brand-700" href={evidenceLink('inquiries')}>Review source records</a>
        <a className="ml-4 text-small font-semibold text-brand-700" href={evidenceLink('leads',1,'inboundQualified') + '#source-records'}>Qualified Inbound records</a>
        <a className="ml-4 text-small font-semibold text-brand-700" href={evidenceLink('leads',1,'salesWon') + '#source-records'}>First-win records</a>
      </nav> : null}
      {surface !== 'home' && !detail && !filters.active ? <div id="team-report"><PackagingTeamInsights scorecard={summary.scorecard} inbound={summary.inboundScorecard} workload={summary.inboundWorkload} providers={summary.providers} /></div> : null}
      {exportDetail ? <div id="report-detail" className="scroll-mt-24" /> : null}
      {report.detailOmittedByFilters ? <p className="text-small text-content-muted">This detail report cannot use the selected filters. <a className="text-brand-700 underline" href={clearFiltersHref}>Clear record filters</a> to see the report.</p> : null}
      {detail === 'commercial' && !report.detailOmittedByFilters ? <>
        {active.productFamily ? <p className="text-small text-content-muted">Quotation totals cover quotes whose current frozen version contains the selected family. Values are whole quote totals, not family-only revenue.</p> : null}
        <PackagingCommercialInsights data={report.commercial} />
      </> : null}
      {detail === 'pipeline' && !report.detailOmittedByFilters ? <PackagingPipelineInsights data={report.pipeline} /> : null}
      {report.operations?.enabledTrade ? <section className="rounded-panel border border-line bg-surface p-5">
        <h2 className="text-section font-semibold">Trade events</h2>
        <p className="text-small text-content-secondary">Captures and linked CRM conversions in the selected period. These are not a revenue or ROI estimate.</p>
        {report.operations.trade ? <p className="mt-3 text-small">{report.operations.trade.captured.toLocaleString()} distinct captures · {report.operations.trade.markedDuplicate.toLocaleString()} marked duplicates · {report.operations.trade.converted.toLocaleString()} CRM leads converted</p> : <p className="mt-3 text-small">Trade-event evidence unavailable.</p>}
      </section> : null}
      {report.operations?.enabledProduction ? <section className="rounded-panel border border-line bg-surface p-5">
        <h2 className="text-section font-semibold">Production orders</h2>
        {report.operations.production ? <p className="mt-3 text-small">{report.operations.production.opened.toLocaleString()} orders created · {report.operations.production.completed.toLocaleString()} completed in the selected period</p> : <p className="mt-3 text-small">Production evidence unavailable.</p>}
      </section> : null}
      {report.evidence && !report.assignedOnly ? <section id="source-records" className="scroll-mt-24 rounded-panel border border-line bg-surface p-5">
        <h2 className="text-section font-semibold text-content-primary">Source records</h2>
        <p className="mt-1 text-small text-content-muted">Audit records in the selected reporting period, sorted newest first.</p>
        <nav className="my-3 flex flex-wrap gap-3 text-small" aria-label="Source record kind">
          {([['inquiries','Inbound inquiries'],['leads','CRM opportunities'],['quotes','Quotations']] as const).map(([key, text]) =>
            <a key={key} aria-current={report.evidence!.dimension === key && !report.evidence!.outcomeMetric ? 'page' : undefined} href={evidenceLink(key)} className="font-medium text-brand-700">{text}</a>)}
          {([['inboundQualified','Inbound qualified'],['salesWon','First wins'],['inboundSalesWon','Inbound first wins']] as const).map(([key,label]) =>
            <a key={key} aria-current={report.evidence!.outcomeMetric === key ? 'page' : undefined} href={evidenceLink('leads',1,key)} className="font-medium text-brand-700">{label}</a>)}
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
          {report.evidence.page > 1 ? <a className="text-brand-700" href={evidenceLink(report.evidence.dimension, report.evidence.page - 1, report.evidence.outcomeMetric)}>Previous page</a> : null}
          <span>Page {report.evidence.page}</span>
          {report.evidence.hasMore ? <a className="text-brand-700" href={evidenceLink(report.evidence.dimension, report.evidence.page + 1, report.evidence.outcomeMetric)}>Next page</a> : null}
        </nav>
      </section> : null}
      {surface === 'reports' && filters.ok && filters.active && !serverViewSupportsActiveFilters ? <p className="text-small text-content-muted">Clear customer, employee, product or CRM stage filters before saving this view.</p> : null}
      {surface === 'reports' && serverViewSupportsActiveFilters && !request.error ? <PackagingSavedViewsPanel
        href={entryRoot + (bookmarkParams.size ? '?' + bookmarkParams.toString() : '')} /> : null}
      {surface === 'reports' && !filters.active && !request.error && !report.assignedOnly ? <PackagingViewBookmarks ownerKey={report.bookmarkOwnerKey}
        currentHref={entryRoot + (bookmarkParams.size ? '?' + bookmarkParams.toString() : '')} /> : null}
      {surface === 'reports' && !filters.active ? <div id="meeting-report" className="scroll-mt-24"><PackagingMeetingInsights meetings={report.meetings} followups={report.followups} /></div> : null}
    </div>
  );
}
