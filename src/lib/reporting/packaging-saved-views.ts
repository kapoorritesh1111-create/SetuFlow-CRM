import { PACKAGING_COMPARISONS, PACKAGING_DATE_PRESETS, type PackagingComparison, type PackagingDatePreset } from './packaging-dates';
import { INQUIRY_PROVIDERS, PACKAGING_INQUIRY_STATUSES, PACKAGING_QUOTE_STATUSES } from './packaging-filters';
import { PACKAGING_KPI_KEYS, type PackagingKpiKey } from './packaging-kpis';

/** Fixed titles prevent saved-view labels from becoming a second customer-data store. */
export const PACKAGING_SAVED_VIEW_LABELS = {
  weekly_review: 'Weekly review',
  monthly_review: 'Monthly review',
  business_overview: 'Business overview',
  inbound: 'Inbound review',
  pipeline: 'Pipeline review',
  commercial: 'Quotations and products',
  meetings: 'Meetings and follow-ups',
  operations: 'Operations review',
} as const;
export type PackagingSavedViewLabel = keyof typeof PACKAGING_SAVED_VIEW_LABELS;
export type PackagingSavedViewVisibility = 'private' | 'organization';

const routes = ['/dashboard', '/dashboard/analytics', '/reports', '/mobile/owner'] as const;
const sections = ['commercial', 'pipeline', 'operations', 'evidence'] as const;
const evidence = ['inquiries', 'leads', 'quotes'] as const;
const queryKeys = ['biPeriod', 'biCompare', 'biStart', 'biEnd', 'biPriorStart', 'biPriorEnd', 'biMetric', 'biSection', 'biEvidence', 'biProvider', 'biStage'] as const;
type QueryKey = (typeof queryKeys)[number];

export type PackagingSavedViewFilters = {
  route: (typeof routes)[number];
  period_key: PackagingDatePreset;
  comparison_key: PackagingComparison;
  custom_start: string | null;
  custom_end: string | null;
  prior_start: string | null;
  prior_end: string | null;
  metric_key: PackagingKpiKey | null;
  section_key: (typeof sections)[number] | null;
  evidence_key: (typeof evidence)[number] | null;
  provider_key?: (typeof INQUIRY_PROVIDERS)[number]['key'] | null;
  report_status_key?: string | null;
};
export type PackagingSavedViewConfig = PackagingSavedViewFilters & {
  label_key: PackagingSavedViewLabel;
  visibility: PackagingSavedViewVisibility;
};
export type PackagingSavedViewRow = PackagingSavedViewConfig & { id: string };
export type PackagingSavedView = {
  id: string;
  labelKey: PackagingSavedViewLabel;
  title: string;
  href: string;
  visibility: PackagingSavedViewVisibility;
  canDelete: boolean;
};

export type PackagingSavedViewAccess = { tier: 'assigned' | 'corporate'; canViewOperations: boolean };
export type PackagingSavedViewFailure = { ok: false; reason: 'forbidden' | 'invalid' | 'duplicate' | 'unavailable' | 'not_found' };
export type ListPackagingSavedViewsResult = PackagingSavedViewFailure | { ok: true; views: PackagingSavedView[]; canShare: boolean };
export type CreatePackagingSavedViewResult = PackagingSavedViewFailure | { ok: true; view: PackagingSavedView };
export type DeletePackagingSavedViewResult = PackagingSavedViewFailure | { ok: true };

function recognized<T extends string>(options: readonly T[], value: unknown): T | null {
  return options.find(item => item === value) ?? null;
}
function isReportDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Parse only aggregate controls, never persist a URL, raw query, identifiers, or free text. */
export function parsePackagingSavedViewHref(input: unknown): PackagingSavedViewFilters | null {
  if (typeof input !== 'string' || input.length > 1024 || /[\\#\u0000-\u0020\u007f]/.test(input)) return null;
  const [path, query = '', ...rest] = input.split('?');
  const route = recognized(routes, path);
  if (!route || rest.length) return null;

  const params = new URLSearchParams(query);
  const values: Partial<Record<QueryKey, string>> = {};
  for (const key of queryKeys) {
    const selected = params.getAll(key);
    if (selected.length > 1) return null;
    if (selected[0]) values[key] = selected[0];
  }

  const period_key = recognized(PACKAGING_DATE_PRESETS, values.biPeriod ?? 'rolling_28');
  const comparison_key = recognized(PACKAGING_COMPARISONS, values.biCompare ?? 'previous');
  const metric_key = recognized(PACKAGING_KPI_KEYS, values.biMetric);
  const section_key = recognized(sections, values.biSection);
  const evidence_key = recognized(evidence, values.biEvidence);
  const provider_key = recognized(INQUIRY_PROVIDERS.map(row=>row.key),values.biProvider);
  const report_status_key = recognized([
    ...PACKAGING_INQUIRY_STATUSES.map(value=>'inquiry:'+value), ...PACKAGING_QUOTE_STATUSES.map(value=>'quotation:'+value),
  ], values.biStage);
  if ((values.biProvider && !provider_key) || (values.biStage && !report_status_key)) return null;
  if (!period_key || !comparison_key || (values.biMetric && !metric_key) || (values.biSection && !section_key) ||
      (values.biEvidence && !evidence_key) || (evidence_key && section_key !== 'evidence') ||
      (section_key && (route === '/dashboard' || route === '/mobile/owner'))) return null;

  const datePair = (start?: string, end?: string) => start && end && isReportDate(start) && isReportDate(end) && start <= end
    ? { start, end } : null;
  const custom = period_key === 'custom' ? datePair(values.biStart, values.biEnd) : null;
  const prior = comparison_key === 'custom' ? datePair(values.biPriorStart, values.biPriorEnd) : null;
  if ((period_key === 'custom' && !custom) || (comparison_key === 'custom' && !prior)) return null;
  return {
    route, period_key, comparison_key, metric_key, section_key, evidence_key,
    custom_start: custom?.start ?? null, custom_end: custom?.end ?? null,
    prior_start: prior?.start ?? null, prior_end: prior?.end ?? null,
    ...(provider_key ? {provider_key} : {}),
    ...(report_status_key ? {report_status_key} : {}),
  };
}

export function packagingSavedViewHref(filters: PackagingSavedViewFilters): string {
  const params = new URLSearchParams({ biPeriod: filters.period_key, biCompare: filters.comparison_key });
  if (filters.custom_start && filters.custom_end) {
    params.set('biStart', filters.custom_start);
    params.set('biEnd', filters.custom_end);
  }
  if (filters.prior_start && filters.prior_end) {
    params.set('biPriorStart', filters.prior_start);
    params.set('biPriorEnd', filters.prior_end);
  }
  if (filters.metric_key) params.set('biMetric', filters.metric_key);
  if (filters.section_key) params.set('biSection', filters.section_key);
  if (filters.evidence_key) params.set('biEvidence', filters.evidence_key);
  if (filters.provider_key) params.set('biProvider',filters.provider_key);
  if (filters.report_status_key) params.set('biStage',filters.report_status_key);
  return filters.route + '?' + params.toString();
}

export function parseNewPackagingSavedView(input: unknown): PackagingSavedViewConfig | null {
  if (!input || typeof input !== 'object') return null;
  const { labelKey, href, visibility } = input as Record<string, unknown>;
  if (typeof labelKey !== 'string' || !Object.prototype.hasOwnProperty.call(PACKAGING_SAVED_VIEW_LABELS, labelKey)) return null;
  if (visibility !== 'private' && visibility !== 'organization') return null;
  const filters = parsePackagingSavedViewHref(href);
  return filters ? { ...filters, visibility, label_key: labelKey as PackagingSavedViewLabel } : null;
}

/** Supplemental app permission; RLS enforces the underlying record visibility. */
export function canUsePackagingSavedView(view: PackagingSavedViewConfig, access: PackagingSavedViewAccess): boolean {
  if (access.tier === 'assigned' && (view.visibility !== 'private' || view.section_key !== null)) return false;
  return view.section_key !== 'operations' || access.canViewOperations;
}

export function displayPackagingSavedView(row: PackagingSavedViewRow): PackagingSavedView {
  return { id: row.id, labelKey: row.label_key, title: PACKAGING_SAVED_VIEW_LABELS[row.label_key],
    href: packagingSavedViewHref(row), visibility: row.visibility, canDelete: true };
}
