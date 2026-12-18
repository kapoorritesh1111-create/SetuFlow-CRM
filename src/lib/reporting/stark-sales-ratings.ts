import { normalizeWorkspaceRoles } from '@/lib/workspace/roles';
import type { PackagingKpiWindow } from './packaging-kpis';

export const STARK_SALES_RATINGS_ORG_ID = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const signedSource = 'public_stark_issued_quote_review';
const testPrefix = /^TEST(?:[^a-z0-9]|$)/i;
const baseUnitPriceSources = new Set(['packaging_pricing_v5', 'packaging_pricing_v5_frame', 'stark_label_workbook_v5']);

export function canViewStarkSalesRatings(
  organizationId: string | undefined, roles: readonly string[], active: boolean, internalSupport: boolean,
) {
  return organizationId === STARK_SALES_RATINGS_ORG_ID && active && !internalSupport &&
    normalizeWorkspaceRoles(roles).includes('owner');
}

export type StarkRatingMember = { userId: string; label: string; roles: readonly string[] };
export type StarkRatingQuote = {
  id: string; organizationId: string; creatorId: string | null; acceptedVersionId: string | null;
  quoteNumber: string | null; companyName: string;
};
export type StarkRatingDecision = {
  organizationId: string; quoteId: string; occurredAt: string; versionId: string | null;
  eventType: string | null; outcome: string | null; actorType: string | null; source: string | null; decision: string | null;
};
export type StarkRatingVersion = { id: string; quoteId: string; status: string; createdAt: string; totalLines: number | null };
export type StarkRatingLine = {
  id: string; versionId: string; kind: string | null; basis: string | null; source: string | null;
  finalUnitPrice: string | null; adjustedBase: string | null; originalUnitPrice: string | null;
  snapshotCurrency: string | null; displayCurrency: string | null;
};

function positiveDecimal(value: string | null) {
  const parts = /^(\d{1,16})(?:\.(\d{1,12}))?$/.exec(value ?? '');
  if (!parts) return null;
  const scaled = BigInt(parts[1] + (parts[2] ?? '').padEnd(12, '0'));
  return scaled > BigInt(0) ? scaled : null;
}

function discountForLine(line: StarkRatingLine): boolean | null {
  if (!line.displayCurrency || line.displayCurrency !== line.snapshotCurrency) return null;
  const base = positiveDecimal(line.adjustedBase ??
    (baseUnitPriceSources.has(line.source ?? '') ? line.originalUnitPrice : null));
  const finalPrice = positiveDecimal(line.finalUnitPrice);
  return base === null || finalPrice === null ? null : finalPrice < base;
}

type RatingRow = {
  userId: string; label: string; roleLabel: string; approved: number;
  withoutDiscount: number; withDiscount: number; unknownDiscount: number; withoutDiscountRate: number | null;
};

export function summarizeStarkSalesRatings(input: {
  period: PackagingKpiWindow; members: readonly StarkRatingMember[]; quotes: readonly StarkRatingQuote[];
  decisions: readonly StarkRatingDecision[]; versions: readonly StarkRatingVersion[]; lines: readonly StarkRatingLine[];
}) {
  const start = input.period.startUtc === null ? -Infinity : Date.parse(input.period.startUtc);
  const end = Date.parse(input.period.endUtc);
  const rows = new Map<string, RatingRow>();
  for (const member of input.members) {
    const roles = normalizeWorkspaceRoles(member.roles);
    const sales = roles.includes('sales'), field = roles.includes('field_sales');
    if (!sales && !field) continue;
    rows.set(member.userId, {
      userId: member.userId, label: member.label, roleLabel: sales && field ? 'Sales · Field Sales' : sales ? 'Sales' : 'Field Sales',
      approved: 0, withoutDiscount: 0, withDiscount: 0, unknownDiscount: 0, withoutDiscountRate: null,
    });
  }

  const quotes = new Map(input.quotes.filter(quote =>
    quote.organizationId === STARK_SALES_RATINGS_ORG_ID && quote.companyName.trim() &&
    ![quote.quoteNumber, quote.companyName].some(value => testPrefix.test(value?.trim() ?? '')),
  ).map(quote => [quote.id, quote]));
  const versions = new Map(input.versions.map(version => [version.id, version]));
  const lines = new Map<string, Map<string, StarkRatingLine>>();
  for (const line of input.lines) {
    const versionLines = lines.get(line.versionId) ?? new Map<string, StarkRatingLine>();
    versionLines.set(line.id, line);
    lines.set(line.versionId, versionLines);
  }

  const counted = new Set<string>();
  for (const event of input.decisions) {
    const occurred = Date.parse(event.occurredAt);
    if (event.organizationId !== STARK_SALES_RATINGS_ORG_ID || event.eventType !== 'quote_outcome' ||
        event.outcome !== 'accepted_handoff' || event.actorType !== 'customer' || event.source !== signedSource ||
        event.decision !== 'approved' || !(occurred >= start && occurred < end) || !event.versionId ||
        counted.has(event.quoteId)) continue;

    const quote = quotes.get(event.quoteId);
    const row = quote?.creatorId ? rows.get(quote.creatorId) : undefined;
    if (!row || quote?.acceptedVersionId !== event.versionId) continue;
    const version = versions.get(event.versionId);
    // An explicit parent mismatch is invalid evidence, not an unknown discount.
    if (version && version.quoteId !== quote.id) continue;
    const snapshot = [...(lines.get(event.versionId)?.values() ?? [])];
    const products = snapshot.filter(line => line.kind !== 'charge' && line.basis !== 'service_fee' &&
      line.source !== 'packaging_pricing_v4_charge');
    counted.add(event.quoteId);
    row.approved++;
    if (version?.status !== 'accepted' || !(Date.parse(version.createdAt) <= occurred) ||
       snapshot.length !== version.totalLines || !products.length) {
      row.unknownDiscount++;
      continue;
    }
    const discounts = products.map(discountForLine);
    if (discounts.includes(true)) row.withDiscount++;
    else if (discounts.every(value => value === false)) row.withoutDiscount++;
    else row.unknownDiscount++;
  }

  return [...rows.values()].map(row => {
    const classified = row.withoutDiscount + row.withDiscount;
    return { ...row, withoutDiscountRate: classified ? Math.round(100 * row.withoutDiscount / classified) : null };
  }).sort((a, b) => b.approved - a.approved || a.label.localeCompare(b.label) || a.userId.localeCompare(b.userId));
}
