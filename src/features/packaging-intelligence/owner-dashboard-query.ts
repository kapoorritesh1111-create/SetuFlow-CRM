import { PACKAGING_COMPARISONS, PACKAGING_DATE_PRESETS } from '@/lib/reporting/packaging-dates';
import { PACKAGING_REPORT_QUERY_KEYS, type PackagingReportSearch } from '@/lib/reporting/packaging-request';

export const OWNER_DASHBOARD_VIEWS = [
  ['overview', 'Overview'],
  ['inbound', 'Inbound & sources'],
  ['people', 'People'],
  ['products', 'Service families'],
  ['ratings', 'Sales ratings'],
] as const;
export type OwnerDashboardView = (typeof OWNER_DASHBOARD_VIEWS)[number][0];
export type OwnerDashboardPath = '/dashboard' | '/dashboard/owner-brief' | '/mobile/owner';

export function resolveOwnerDashboardQuery(search: PackagingReportSearch | undefined, showRatings: boolean) {
  const requested = search?.ownerView;
  const view = OWNER_DASHBOARD_VIEWS.find(([id]) => id === requested && (id !== 'ratings' || showRatings))?.[0] ?? 'overview';
  const dateParams = new URLSearchParams();
  const preset = PACKAGING_DATE_PRESETS.find(item => item === search?.biPeriod) ?? 'rolling_7';
  const comparison = PACKAGING_COMPARISONS.find(item => item === search?.biCompare) ?? 'none';
  dateParams.set('biPeriod', preset);
  dateParams.set('biCompare', comparison);
  for (const key of PACKAGING_REPORT_QUERY_KEYS.slice(2)) {
    const value = search?.[key];
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) dateParams.set(key, value);
  }
  const requestedPeople = typeof search?.ownerPerson === 'string' ? [search.ownerPerson]
    : Array.isArray(search?.ownerPerson) ? search.ownerPerson.slice(0, 100) : [];
  return { view, dateParams, requestedPeople };
}
