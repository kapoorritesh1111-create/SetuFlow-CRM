import { PACKAGING_COMPARISONS, PACKAGING_DATE_PRESETS, resolvePackagingDateRange, type PackagingComparison, type PackagingDatePreset } from './packaging-dates';

export const PACKAGING_REPORT_QUERY_KEYS = ['biPeriod', 'biCompare', 'biStart', 'biEnd', 'biPriorStart', 'biPriorEnd'] as const;
export const PACKAGING_EXPORT_DETAILS = ['commercial', 'pipeline', 'operations'] as const;
export type PackagingExportDetail = (typeof PACKAGING_EXPORT_DETAILS)[number];

export function packagingExportDetail(value: string | null | undefined): PackagingExportDetail | null {
  return PACKAGING_EXPORT_DETAILS.find(item => item === value) ?? null;
}

export type PackagingReportSearch = Record<string, string | string[] | undefined>;
export type PackagingReportPeriodConfig = { timeZone: string; fiscalYearStartMonth?: number };

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

/** Server-owned preferences are separate from date controls provided in the request. */
export function parsePackagingReportRequest(query: PackagingReportSearch | undefined, config: PackagingReportPeriodConfig, now?: Date) {
  const requestedPreset = first(query?.biPeriod);
  const requestedComparison = first(query?.biCompare);
  const preset = PACKAGING_DATE_PRESETS.find(value => value === requestedPreset) ?? 'rolling_28';
  const comparison = PACKAGING_COMPARISONS.find(value => value === requestedComparison) ?? 'previous';
  const customStart = first(query?.biStart);
  const customEnd = first(query?.biEnd);
  const comparisonStart = first(query?.biPriorStart);
  const comparisonEnd = first(query?.biPriorEnd);
  const resolved = (p: PackagingDatePreset, c: PackagingComparison) => resolvePackagingDateRange({
    ...config, preset: p, comparison: c, customStart, customEnd, comparisonStart, comparisonEnd, now,
  });
  try {
    return { ...resolved(preset, comparison), preset, comparisonKey: comparison, error: null as string | null };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return { ...resolved('rolling_28', 'previous'), preset: 'rolling_28' as const, comparisonKey: 'previous' as const, error: 'That reporting period could not be applied. Showing the last 28 days instead.' };
  }
}
