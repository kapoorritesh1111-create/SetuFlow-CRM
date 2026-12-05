import type { NextRequest } from 'next/server';
import { packagingKpiPdf, packagingKpiXlsx } from '@/lib/reporting/packaging-export-formats';
import { packagingKpiCsv } from '@/lib/reporting/packaging-csv';
import { loadPackagingReport } from '@/lib/reporting/packaging-kpi-source';
import { PACKAGING_REPORT_QUERY_KEYS } from '@/lib/reporting/packaging-request';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const params = Object.fromEntries(PACKAGING_REPORT_QUERY_KEYS.map(key => [key, request.nextUrl.searchParams.get(key) ?? undefined]));
  const report = await loadPackagingReport(params, 'export');
  if (!report) return new Response('Packaging reporting is unavailable.', { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
  const label = (range: typeof report.request.current) => range.isPartial ? `${range.label} (partial)` : range.label;
  const payload = {
    ...report.summary,
    periodLabel: label(report.request.current),
    comparisonLabel: report.request.comparison ? label(report.request.comparison) : null,
  };
  const requested = request.nextUrl.searchParams.get('format');
  const format = requested === 'xlsx' || requested === 'pdf' ? requested : 'csv';
  const content = format === 'xlsx' ? Uint8Array.from(packagingKpiXlsx(payload))
    : format === 'pdf' ? Uint8Array.from(packagingKpiPdf(payload)) : packagingKpiCsv(payload);
  const mime = format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    : format === 'pdf' ? 'application/pdf' : 'text/csv; charset=utf-8';
  return new Response(content, {
    headers: {
      'Content-Type': mime, 'Content-Disposition': `attachment; filename="packaging-kpis.${format}"`,
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    },
  });
}
