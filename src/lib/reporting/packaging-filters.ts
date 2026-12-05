import { normalizePackagingChannel } from './packaging-attribution';
import { assertKpiWindow, PACKAGING_KPI_KEYS, type PackagingKpiFacts, type PackagingKpiKey, type PackagingKpiWindow, type TimedKpiFact } from './packaging-kpis';

export const PACKAGING_REPORT_FILTER_KEYS = ['biProvider', 'biEmployee', 'biCustomer', 'biProductFamily', 'biStage'] as const;
export const INQUIRY_PROVIDERS = [
  { key: 'interakt', label: 'Interakt' }, { key: 'indiamart', label: 'IndiaMART' },
  { key: 'other', label: 'Other recorded feed' }, { key: 'unknown', label: 'Provider not recorded' },
] as const;
export const PACKAGING_INQUIRY_STATUSES = ['new', 'open', 'needs_info', 'ready_to_qualify', 'qualified', 'converted', 'duplicate', 'closed', 'ignored'] as const;
export const PACKAGING_QUOTE_STATUSES = ['draft', 'in_review', 'pending_approval', 'approved', 'sent', 'negotiation', 'accepted', 'rejected', 'expired', 'cancelled', 'superseded', 'archived'] as const;

type Provider = (typeof INQUIRY_PROVIDERS)[number]['key'];
export type ReportStage = { kind: 'inquiry' | 'quotation' | 'crm'; value: string };
export type PackagingFilters = {
  provider?: Provider;
  employee?: string;
  customer?: string;
  productFamily?: string;
  stage?: ReportStage;
};
export type PackagingFilterRequest =
  | { ok: true; active: boolean; filters: PackagingFilters }
  | { ok: false; active: true; filters: PackagingFilters; error: string };

export type FilterOption = { value: string; label: string };
export type PackagingFilterOptions = {
  employees: FilterOption[] | null;
  productFamilies: FilterOption[] | null;
  crmStages: FilterOption[] | null;
  recentCustomers: FilterOption[] | null;
};

export type FilterableKpiFact = TimedKpiFact & {
  provider?: string | null;
  actorId?: string | null;
  customerRecordId?: string | null;
  productFamilyIds?: readonly string[];
  stage?: ReportStage;
};
export type FilterableFacts = Record<PackagingKpiKey, readonly FilterableKpiFact[] | null>;

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const bad = 'One or more report filters are invalid or unavailable. Clear the filters and try again.';

function parsingFailure(filters: PackagingFilters): PackagingFilterRequest {
  return { ok: false, active: true, filters, error: bad };
}

/** Reject duplicates, unknown enum values, and malformed identifiers; never fall back to broader data. */
export function parsePackagingFilters(query?: Record<string, string | string[] | undefined>): PackagingFilterRequest {
  const filters: PackagingFilters = {};
  const present = (key: typeof PACKAGING_REPORT_FILTER_KEYS[number]) => query?.[key];
  const strict = (value: string | string[] | undefined): value is string => typeof value === 'string' && value.length <= 60;
  const rawProvider = present('biProvider');
  if (rawProvider !== '' && rawProvider !== undefined) {
    const provider = strict(rawProvider) && INQUIRY_PROVIDERS.find(item => item.key === rawProvider);
    if (!provider) return parsingFailure(filters);
    filters.provider = provider.key;
  }
  for (const [key, field] of [['biEmployee', 'employee'], ['biCustomer', 'customer'], ['biProductFamily', 'productFamily']] as const) {
    const value = present(key);
    if (value === undefined || value === '') continue;
    if (!strict(value) || !uuid.test(value)) return parsingFailure(filters);
    filters[field] = value;
  }
  const value = present('biStage');
  if (value !== undefined && value !== '') {
    if (!strict(value)) return parsingFailure(filters);
    const [kind, stage, extra] = value.split(':');
    if (extra !== undefined || !stage) return parsingFailure(filters);
    const valid = kind === 'inquiry' ? PACKAGING_INQUIRY_STATUSES.some(item => item === stage)
      : kind === 'quotation' ? PACKAGING_QUOTE_STATUSES.some(item => item === stage)
        : kind === 'crm' && uuid.test(stage);
    if (!valid) return parsingFailure(filters);
    filters.stage = { kind: kind as ReportStage['kind'], value: stage };
  }
  return { ok: true, active: Object.keys(filters).length !== 0, filters };
}

export function unavailablePackagingFilter(request: PackagingFilterRequest): PackagingFilterRequest {
  return parsingFailure(request.filters);
}

export function packagingFilterParams(filters: PackagingFilters) {
  const params = new URLSearchParams();
  if (filters.provider) params.set('biProvider', filters.provider);
  if (filters.employee) params.set('biEmployee', filters.employee);
  if (filters.customer) params.set('biCustomer', filters.customer);
  if (filters.productFamily) params.set('biProductFamily', filters.productFamily);
  if (filters.stage) params.set('biStage', filters.stage.kind + ':' + filters.stage.value);
  return params;
}

export function packagingFilterSummary(filters: PackagingFilters): string[] {
  return [
    filters.provider && 'Inbound provider', filters.employee && 'Recorded employee',
    filters.customer && 'Customer CRM record', filters.productFamily && 'Product family',
    filters.stage && 'Current status or stage',
  ].filter((label): label is string => Boolean(label));
}

export function supportsPackagingKpiFilter(metric: PackagingKpiKey, filters: PackagingFilters): boolean {
  const inquiry = metric === 'inquiriesStarted' || metric === 'inboundQualified';
  if (filters.provider && !inquiry) return false;
  if (filters.employee && metric === 'inquiriesStarted') return false;
  if (filters.productFamily && metric !== 'quotesCreated') return false;
  if (filters.stage) {
    if (filters.stage.kind === 'inquiry' && !inquiry) return false;
    if (filters.stage.kind === 'quotation' && metric !== 'quotesCreated') return false;
    if (filters.stage.kind === 'crm' && metric !== 'opportunitiesCreated') return false;
  }
  return true;
}

function matches(fact: FilterableKpiFact, filters: PackagingFilters) {
  if (filters.provider && normalizePackagingChannel({ source_provider: fact.provider }).provider.key !== filters.provider) return false;
  if (filters.employee && fact.actorId !== filters.employee) return false;
  if (filters.customer && fact.customerRecordId !== filters.customer) return false;
  if (filters.productFamily && !fact.productFamilyIds?.includes(filters.productFamily)) return false;
  if (filters.stage && (fact.stage?.kind !== filters.stage.kind || fact.stage.value !== filters.stage.value)) return false;
  return true;
}

/** Unavailable dimensions remain null. Zero only means zero matching known facts. */
export function applyPackagingFilters(facts: FilterableFacts, request: PackagingFilterRequest): PackagingKpiFacts {
  return Object.fromEntries(PACKAGING_KPI_KEYS.map(metric => {
    const rows = facts[metric];
    return [metric, !request.ok || !supportsPackagingKpiFilter(metric, request.filters) || rows === null
      ? null : request.active ? rows.filter(row => matches(row, request.filters)) : rows];
  })) as PackagingKpiFacts;
}

/** Use the same facts and identity counts when moving from a filtered metric to its underlying records. */
export function selectPackagingOutcomeEvidence(rows: readonly TimedKpiFact[] | null, period: PackagingKpiWindow, page: number, size: number) {
  const selected = selectPackagingFilteredEvidenceIds(rows, period, page, size);
  if (!selected || !rows) return null;
  const dates = new Map<string,string>();
  const inPage = new Set(selected.ids);
  const min = period.startUtc === null ? -Infinity : Date.parse(period.startUtc);
  const max = Date.parse(period.endUtc);
  for (const fact of rows) {
    const at = Date.parse(fact.occurredAt);
    if (!inPage.has(fact.id) || !(at >= min && at < max)) continue;
    const current = dates.get(fact.id);
    if (!current || at > Date.parse(current)) dates.set(fact.id,fact.occurredAt);
  }
  return { ...selected, dates };
}

export function selectPackagingFilteredEvidenceIds(
  rows: readonly TimedKpiFact[] | null,
  period: PackagingKpiWindow,
  page: number,
  size: number,
) {
  assertKpiWindow(period);
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(size) || size < 1 || size > 100) throw new Error('Invalid evidence page.');
  if (rows === null) return null;
  const lower = period.startUtc === null ? -Infinity : Date.parse(period.startUtc);
  const upper = Date.parse(period.endUtc);
  const seen = new Map<string, number>();
  for (const row of rows) {
    const at = Date.parse(row.occurredAt);
    if (!row.id || !(at >= lower && at < upper)) continue;
    const existing = seen.get(row.id);
    if (existing === undefined || at > existing) seen.set(row.id, at);
  }
  const start = (page - 1) * size;
  const matching = [...seen].sort(([leftId, leftAt], [rightId, rightAt]) =>
    rightAt - leftAt || (rightId < leftId ? -1 : rightId > leftId ? 1 : 0));
  return { ids: matching.slice(start, start + size).map(([id]) => id), hasMore: matching.length > start + size };
}

/** Detail filters need an explicit evidence path in both the UI and export. */
export function supportsPackagingDetailFilters(
  detail: 'pipeline' | 'commercial' | 'operations',
  request: PackagingFilterRequest,
) {
  if (!request.ok) return false;
  if (!request.active) return true;
  const f = request.filters;
  if (f.provider || f.employee || detail === 'operations') return false;
  if (detail === 'pipeline') return !f.productFamily && (!f.stage || f.stage.kind === 'crm');
  return !f.stage || f.stage.kind === 'quotation';
}

export function matchesPackagingPipelineCohort(lead: { id: string; stage_id: string | null }, f: PackagingFilters) {
  return (!f.customer || lead.id === f.customer) && (!f.stage || f.stage.kind === 'crm' && lead.stage_id === f.stage.value);
}

export function matchesPackagingCommercialCohort(quote: { lead_id: string | null; status: string | null }, f: PackagingFilters) {
  return (!f.customer || quote.lead_id === f.customer)
    && (!f.stage || f.stage.kind === 'quotation' && quote.status?.toLowerCase().trim() === f.stage.value);
}
