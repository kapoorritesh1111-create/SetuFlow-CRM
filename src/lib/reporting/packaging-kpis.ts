/** S52-PBI-003: tenant-scoped reporting facts; a missing source is not a zero. */
export type PackagingKpiKey = 'inquiriesStarted' | 'opportunitiesCreated' | 'quotesCreated' | 'inboundQualified' | 'salesWon' | 'inboundSalesWon';
export type PackagingKpiValue = { status: 'available'; count: number } | { status: 'unavailable'; reason: 'source' };
export type PackagingKpiWindow = { startUtc: string | null; endUtc: string };
export type TimedKpiFact = { id: string; occurredAt: string };
export type PackagingKpiFacts = Record<PackagingKpiKey, readonly TimedKpiFact[] | null>;
export const PACKAGING_KPI_KEYS: readonly PackagingKpiKey[] = [
  'inquiriesStarted', 'opportunitiesCreated', 'quotesCreated', 'inboundQualified', 'salesWon', 'inboundSalesWon',
];
export const PACKAGING_KPI_LABELS: Record<PackagingKpiKey, string> = {
  inquiriesStarted: 'Inbound inquiries',
  opportunitiesCreated: 'CRM opportunities created',
  quotesCreated: 'Quotations created',
  inboundQualified: 'CRM leads qualified through inbound',
  salesWon: 'First recorded sales wins',
  inboundSalesWon: 'Inbound-linked first wins',
};

export function assertKpiWindow(window: PackagingKpiWindow): void {
  const end = Date.parse(window.endUtc);
  const start = window.startUtc === null ? -Infinity : Date.parse(window.startUtc);
  if (!Number.isFinite(end) || !(start <= end)) throw new Error('Invalid reporting period.');
}

export function countPackagingKpis(facts: PackagingKpiFacts, window: PackagingKpiWindow) {
  assertKpiWindow(window);
  const start = window.startUtc === null ? -Infinity : Date.parse(window.startUtc);
  const end = Date.parse(window.endUtc);
  const result = {} as Record<PackagingKpiKey, PackagingKpiValue>;
  for (const key of PACKAGING_KPI_KEYS) {
    const rows = facts[key];
    if (rows === null) {
      result[key] = { status: 'unavailable', reason: 'source' };
      continue;
    }
    const unique = new Set<string>();
    for (const row of rows) {
      const occurredAt = Date.parse(row.occurredAt);
      if (row.id && occurredAt >= start && occurredAt < end) unique.add(row.id);
    }
    result[key] = { status: 'available', count: unique.size };
  }
  return result;
}

export type PackagingKpiPage<Row> = (afterId: string | null, size: number) => Promise<readonly Row[]>;

/** Stable keyset pagination. Guard exhaustion is an error, never a partial total. */
export async function readPackagingKpiPages<Row extends { id: string }>(
  readPage: PackagingKpiPage<Row>,
  options: { size?: number; maxPages?: number } = {},
): Promise<Row[]> {
  const { size = 500, maxPages = 200 } = options;
  if (!Number.isInteger(size) || size < 1 || size > 1000 || !Number.isInteger(maxPages) || maxPages < 1) {
    throw new Error('Invalid KPI page size.');
  }
  let after: string | null = null;
  const rows: Row[] = [];
  // Read until an empty page, because a gateway may return fewer than requested.
  for (let page = 0; page < maxPages; page++) {
    const data = await readPage(after, size);
    if (data.length === 0) return rows;
    if (data.length > size) throw new Error('KPI fact source exceeded page size.');
    for (const row of data) {
      if (!row.id || (after !== null && row.id <= after)) throw new Error('KPI fact cursor did not advance.');
      rows.push(row);
      after = row.id;
    }
  }
  throw new Error('KPI fact source exceeded safe query budget.');
}

export type PackagingWinTransition = { id: string; lead_id: string; changed_at: string };
export function firstPackagingWinFacts(rows: readonly PackagingWinTransition[]): TimedKpiFact[] {
  const earliest = new Map<string, number>();
  for (const row of rows) {
    const at = Date.parse(row.changed_at);
    if (!row.lead_id || !Number.isFinite(at)) continue;
    const known = earliest.get(row.lead_id);
    if (known === undefined || at < known) earliest.set(row.lead_id, at);
  }
  return [...earliest].map(([id, at]) => ({ id, occurredAt: new Date(at).toISOString() }));
}
