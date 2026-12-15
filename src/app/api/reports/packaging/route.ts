import type { NextRequest } from 'next/server';
import { packagingKpiPdf, packagingKpiXlsx } from '@/lib/reporting/packaging-export-formats';
import { packagingKpiCsv } from '@/lib/reporting/packaging-csv';
import { loadPackagingReport } from '@/lib/reporting/packaging-kpi-source';
import { PACKAGING_REPORT_QUERY_KEYS, packagingExportDetail } from '@/lib/reporting/packaging-request';
import { PACKAGING_REPORT_FILTER_KEYS, packagingFilterSummary } from '@/lib/reporting/packaging-filters';
import { buildPackagingDetailExport } from '@/lib/reporting/packaging-detail-export';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const params = Object.fromEntries([...PACKAGING_REPORT_QUERY_KEYS, ...PACKAGING_REPORT_FILTER_KEYS].map(key => {
    const selected = request.nextUrl.searchParams.getAll(key);
    return [key, selected.length > 1 ? selected : selected[0]];
  }));
  const detail = packagingExportDetail(request.nextUrl.searchParams.get('biSection'));
  const report = await loadPackagingReport(params, 'export', detail);
  if (!report || (detail === 'operations' && !report.enabledOperations)) return new Response('Packaging reporting is unavailable.', { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
  if (report.request.error) return new Response('Apply a valid reporting period before exporting.', { status: 400, headers: { 'Cache-Control': 'private, no-store' } });
  if (!report.filters.ok) return new Response(report.filters.error, { status: 400, headers: { 'Cache-Control': 'private, no-store' } });
  if (detail && report.detailOmittedByFilters) return new Response('The selected record filters are not supported for this detail export. Adjust the filters or export the filtered KPI summary.', { status: 422, headers: { 'Cache-Control': 'private, no-store' } });
  const applied = report.filters.active ? ' · Filtered by ' + packagingFilterSummary(report.filters.filters).join(', ') : '';
  const label = (range: typeof report.request.current) => (range.isPartial ? `${range.label} (partial)` : range.label) + applied;
  const payload = {
    ...report.summary,
    periodLabel: label(report.request.current),
    comparisonLabel: report.request.comparison ? label(report.request.comparison) : null,
    detail: detail ? buildPackagingDetailExport(detail, report) : undefined,
  };
  const requested = request.nextUrl.searchParams.get('format');
  const format = requested === 'xlsx' || requested === 'pdf' ? requested : 'csv';
  const content = format === 'xlsx' ? Uint8Array.from(packagingKpiXlsx(payload))
    : format === 'pdf' ? Uint8Array.from(packagingKpiPdf(payload)) : packagingKpiCsv(payload);
  const mime = format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    : format === 'pdf' ? 'application/pdf' : 'text/csv; charset=utf-8';
  return new Response(content, {
    headers: {
      'Content-Type': mime, 'Content-Disposition': `attachment; filename="packaging-${detail ?? 'kpis'}.${format}"`,
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    },
  });
}
