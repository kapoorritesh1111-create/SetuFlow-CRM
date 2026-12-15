import { PACKAGING_KPI_KEYS, PACKAGING_KPI_LABELS, type PackagingKpiKey, type PackagingKpiValue } from './packaging-kpis';
import type { PackagingExportDetails } from './packaging-detail-export';
type Metrics = Record<PackagingKpiKey, PackagingKpiValue>;

function field(value: string | number | null): string {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  // Guard spreadsheet interpreters; also quote commas, quotes and line breaks.
  const safe = /^[\s]*[=+\-@]/.test(value) ? "'" + value : value;
  return '"' + safe.replace(/"/g, '""') + '"';
}
export function packagingKpiCsv(options: {
  current: Metrics;
  comparison: Metrics | null;
  periodLabel: string;
  comparisonLabel: string | null;
  detail?: PackagingExportDetails;
}): string {
  const rows: Array<Array<string | number | null>> = [
    ['Metric', 'Reporting period', 'Count', 'Status', 'Comparison period', 'Comparison count', 'Comparison status'],
  ];
  for (const key of PACKAGING_KPI_KEYS) {
    const current = options.current[key];
    const prior = options.comparison?.[key];
    rows.push([
      PACKAGING_KPI_LABELS[key], options.periodLabel, current.status === 'available' ? current.count : null, current.status,
      options.comparisonLabel, prior?.status === 'available' ? prior.count : null, prior?.status ?? null,
    ]);
  }
  if (options.detail) for (const row of options.detail.rows) {
    rows.push([options.detail.title + ': ' + row.label, options.periodLabel, row.value, row.status ?? 'available', null, null, null]);
  }
  return '\uFEFF' + rows.map(row => row.map(field).join(',')).join('\r\n') + '\r\n';
}
