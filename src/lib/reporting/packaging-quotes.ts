/** S52-PBI-010/011 — quote lifecycle evidence and commercial-only product rollups. */
type MoneyInput = number | string | null | undefined;
type Row = Record<string, unknown>;

export type PackagingQuoteRow = {
  id: string;
  organization_id: string;
  status?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  sent_at?: string | null;
  archived_at?: string | null;
  current_version_id?: string | null;
  sent_version_id?: string | null;
  accepted_version_id?: string | null;
  industry_metadata?: unknown;
};
export type PackagingQuoteVersion = {
  id: string; quote_id: string; status: string; display_currency: string;
  total_line_count: number; created_at: string;
};
export type PackagingQuoteVersionLine = {
  id: string; quote_version_id: string; display_currency: string;
  /** Populate only from an attested extended amount frozen on this version. */
  extended_amount?: MoneyInput;
  packaging_family_id?: string | null;
  line_type?: string | null;
  line_role?: 'product' | 'charge' | null;
  quantity?: MoneyInput;
  quantity_unit?: string | null;
  specification?: { width?: unknown; height?: unknown; construction?: unknown; supplyForm?: unknown; minimumRunM?: unknown } | null;
};
export type PackagingQuoteCommunication = {
  id: string; organization_id: string; quote_id?: string | null;
  related_entity?: string | null; related_id?: string | null;
  channel?: string | null; direction?: string | null; status?: string | null;
  sent_at?: string | null; created_at?: string | null;
  provider_message_id?: string | null; email_message_id?: string | null;
  email_delivery_status?: string | null; email_delivered_at?: string | null;
  metadata?: unknown; provider_payload?: unknown;
};
export type PackagingQuoteContract = {
  id: string; organization_id: string; quote_id: string;
  accepted_quote_version_id?: string | null; accepted_at?: string | null;
};
export type PackagingQuoteLifecycleEvent = {
  id: string; organization_id: string; quote_id: string;
  event_type?: string | null; outcome?: string | null; created_at?: string | null; metadata?: unknown;
};
export type PackagingQuoteFamily = { id: string; organization_id: string; name: string };
export type PackagingCommercialValue = {
  id: string; organization_id: string; occurred_at: string;
  amount: MoneyInput; currency?: string | null;
  evidence_kind: 'won_deal' | 'cash_received' | 'invoice_paid';
};

type MoneyStatus = 'available' | 'partial' | 'unavailable';
export type PackagingQuoteValueRollup = {
  status: MoneyStatus;
  /** Decimal strings preserve exact cents and do not silently round currency. */
  byCurrency: { currency: string; amount: string; records: number }[];
  recordsWithValue: number;
  recordsWithoutValue: number;
};
type QuantityUnit = 'pcs' | 'kg' | 'm' | 'rolls' | 'sheets' | 'cases';
type AgeBuckets = { days0To6: number; days7To29: number; days30Plus: number; unknown: number };
type JoinedQuoteData = {
  organizationId: string;
  period: { startUtc: string | null; endUtc: string };
  nowUtc: string;
  quotes: readonly PackagingQuoteRow[];
  versions: readonly PackagingQuoteVersion[] | null;
  versionLines: readonly PackagingQuoteVersionLine[] | null;
  communications: readonly PackagingQuoteCommunication[] | null;
  contracts: readonly PackagingQuoteContract[] | null;
  lifecycleEvents?: readonly PackagingQuoteLifecycleEvent[] | null;
  families: readonly PackagingQuoteFamily[] | null;
  wonValues?: readonly PackagingCommercialValue[] | null;
  realizedValues?: readonly PackagingCommercialValue[] | null;
};

const FIXED_SCALE = 9;
const FIXED_FACTOR = BigInt(10) ** BigInt(FIXED_SCALE);
const IMMUTABLE = new Set(['approved', 'sent', 'accepted', 'rejected', 'expired']);
const OPEN = new Set(['draft', 'compiled', 'approved', 'sent', 'viewed', 'revised', 'customer_countered', 'pending_approval', 'approval_pending', 'internal_review']);
const NON_COMMERCIAL_QUOTE_PACKAGES = new Set(['packaging_design_collaboration', 'packaging_proof_review']);
const LOCKED_EXTENDED_SOURCE = new Set([
  'canonical_quote_builder', 'packaging_pricing_v4', 'packaging_pricing_v4_charge',
  'packaging_pricing_v5', 'packaging_pricing_v5_frame', 'stark_label_workbook_v5',
]);

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
function key(value: unknown): string { return clean(value).toLowerCase().replace(/[\s-]+/g, '_'); }
function record(value: unknown): Row { return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}; }
function instant(value: unknown): number | null {
  const iso = clean(value);
  if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso)) return null;
  const epoch = Date.parse(iso);
  return Number.isFinite(epoch) ? epoch : null;
}

function decimal(value: MoneyInput): bigint | null {
  const input = typeof value === 'number' && Number.isFinite(value) ? String(value) : clean(value);
  const m = /^(\d{1,18})(?:\.(\d{1,9}))?$/.exec(input);
  if (!m) return null;
  return BigInt(m[1]) * FIXED_FACTOR + BigInt((m[2] ?? '').padEnd(FIXED_SCALE, '0'));
}
function display(value: bigint): string {
  const whole = value / FIXED_FACTOR;
  const fraction = (value % FIXED_FACTOR).toString().padStart(FIXED_SCALE, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}
function currencyCode(value: unknown): string | null {
  const code = clean(value).toUpperCase();
  return /^[A-Z]{3}$/.test(code) && code !== 'XXX' && code !== 'XTS' ? code : null;
}
function commercialNumber(value: unknown) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:\.\d{1,4})?$/.test(value))) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 1_000_000 ? parsed : null;
}

function recordedSpec(line: PackagingQuoteVersionLine) {
  const spec = line.specification;
  const width = commercialNumber(spec?.width), height = commercialNumber(spec?.height);
  const raw = clean(spec?.construction);
  const construction = /^[a-z0-9][a-z0-9 ()+./,&%-]{0,69}$/i.test(raw) ? raw : null;
  const form = key(spec?.supplyForm);
  const supply = form.endsWith('_pouch') || form === 'pouch' ? 'Pouch'
    : form.endsWith('_roll') || form === 'roll' ? 'Roll' : null;
  const minRun = commercialNumber(spec?.minimumRunM);
  return [supply, width && height ? `${width} × ${height} mm` : null, construction, minRun ? `Minimum run ${minRun} m` : null]
    .filter(Boolean).join(' · ') || null;
}
function unitCode(value: unknown): QuantityUnit | null {
  switch (key(value)) {
    case 'pc': case 'pcs': case 'piece': case 'pieces': return 'pcs';
    case 'kg': case 'kilogram': case 'kilograms': return 'kg';
    case 'm': case 'mtr': case 'metre': case 'meter': case 'metres': case 'meters': return 'm';
    case 'roll': case 'rolls': return 'rolls';
    case 'sheet': case 'sheets': return 'sheets';
    case 'case': case 'cases': return 'cases';
    default: return null;
  }
}

/** Safely project a documented, already extended price; never substitute unit price or MOQ. */
export function readStoredPackagingExtendedAmount(row: { final_case_price?: MoneyInput; calculation_meta?: unknown }): MoneyInput {
  return LOCKED_EXTENDED_SOURCE.has(key(record(row.calculation_meta).source)) && decimal(row.final_case_price) !== null
    ? row.final_case_price : null;
}

type MoneyRecord = { currency: string; value: bigint };
function moneySummary(values: readonly MoneyRecord[], missing: number, hasSource: boolean): PackagingQuoteValueRollup {
  const byCurrency = new Map<string, { total: bigint; count: number }>();
  for (const value of values) {
    const group = byCurrency.get(value.currency) ?? { total: BigInt(0), count: 0 };
    group.total += value.value;
    group.count++;
    byCurrency.set(value.currency, group);
  }
  return {
    status: !hasSource || (missing > 0 && values.length === 0) ? 'unavailable' : missing > 0 ? 'partial' : 'available',
    byCurrency: [...byCurrency].sort(([a], [b]) => a.localeCompare(b))
      .map(([currency, group]) => ({ currency, amount: display(group.total), records: group.count })),
    recordsWithValue: values.length, recordsWithoutValue: missing,
  };
}

function uniqueRows<T extends { id: string }>(rows: readonly T[], signature: (row: T) => string): Map<string, T | null> {
  const found = new Map<string, T | null>();
  for (const row of rows) {
    if (!clean(row.id)) continue;
    const existing = found.get(row.id);
    if (existing === null) continue;
    if (!existing) found.set(row.id, row);
    else if (signature(existing) !== signature(row)) found.set(row.id, null);
  }
  return found;
}
function collect<T>(rows: readonly T[], groupBy: (row: T) => string): Map<string, T[]> {
  const result = new Map<string, T[]>();
  for (const row of rows) {
    const bucket = groupBy(row);
    if (!bucket) continue;
    const group = result.get(bucket);
    if (group) group.push(row);
    else result.set(bucket, [row]);
  }
  return result;
}
function age(buckets: AgeBuckets, at: number | null, asOf: number) {
  if (at === null || at > asOf) buckets.unknown++;
  else {
    const days = Math.floor((asOf - at) / 86400000);
    if (days < 7) buckets.days0To6++;
    else if (days < 30) buckets.days7To29++;
    else buckets.days30Plus++;
  }
}

function manualPrepared(evidence: PackagingQuoteCommunication): boolean {
  const data = record(evidence.metadata);
  const provider = record(evidence.provider_payload);
  return data.manual_send_required === true || key(data.delivery_mode) === 'manual_share'
    || (key(evidence.channel) === 'whatsapp' && provider.external_delivery_confirmed === false);
}

function isProviderConfirmed(evidence: PackagingQuoteCommunication): boolean {
  if (manualPrepared(evidence)) return false;
  const channel = key(evidence.channel);
  const transport = record(evidence.provider_payload);
  const status = key(evidence.status);
  const delivery = key(evidence.email_delivery_status);
  const sentState = ['sent', 'delivered', 'opened', 'read'].includes(status);
  const emailDelivery = ['delivered', 'opened'].includes(delivery) || instant(evidence.email_delivered_at) !== null;
  if (channel === 'email' && delivery !== 'external_unverified'
    && (emailDelivery || (sentState && Boolean(clean(evidence.email_message_id)
      || clean(evidence.provider_message_id) || clean(transport.provider_id))))) {
    return true;
  }
  if (channel === 'whatsapp' && (transport.external_delivery_confirmed === true
    || (sentState && Boolean(clean(evidence.provider_message_id) || clean(transport.provider_id))))) {
    return true;
  }
  return false;
}

/**
 * Minimize only within the same confirmed channel/receipt. Ambiguous provider
 * columns are left unjoined; distinct receipts can count on different days.
 */
function recordedReceiptId(evidence: PackagingQuoteCommunication, channel: string): string | null {
  const recorded = new Set([
    clean(record(evidence.provider_payload).provider_id),
    clean(evidence.provider_message_id),
    channel === 'email' ? clean(evidence.email_message_id) : '',
  ].filter(Boolean));
  return recorded.size === 1 ? [...recorded][0] : null;
}

export function summarizePackagingQuotes(input: JoinedQuoteData) {
  const now = instant(input.nowUtc);
  const start = input.period.startUtc === null ? -Infinity : instant(input.period.startUtc);
  const end = instant(input.period.endUtc);
  if (!input.organizationId || now === null || start === null || end === null || start > end) {
    throw new Error('Invalid quote report organization or period.');
  }
  const asOf = now;
  const inPeriod = (time: number | null) => time !== null && time >= start && time < end && time <= asOf;
  const trustedDate = (time: number | null) => time !== null && time <= asOf;
  const quotes = uniqueRows(input.quotes.filter(q => q.organization_id === input.organizationId),
    q => JSON.stringify([q.created_at,q.updated_at,q.status,q.archived_at,q.sent_at,q.current_version_id,q.sent_version_id,
      q.accepted_version_id,record(q.industry_metadata).customer_review_provider_id,record(q.industry_metadata).customer_review_sent_at]));
  const versions = uniqueRows(input.versions ?? [], r => JSON.stringify([r.quote_id,r.created_at,r.status,r.display_currency,r.total_line_count]));
  const lines = collect(input.versionLines ?? [], r => r.quote_version_id);
  const communications = collect((input.communications ?? []).filter(row =>
    row.organization_id === input.organizationId && key(row.direction) === 'outbound'
      && !NON_COMMERCIAL_QUOTE_PACKAGES.has(key(record(row.metadata).package_type)),
  ), row => clean(row.quote_id) || (key(row.related_entity) === 'quote' ? clean(row.related_id) : ''));
  const contracts = collect((input.contracts ?? []).filter(row => row.organization_id === input.organizationId), row => row.quote_id);
  const outcomes = collect((input.lifecycleEvents ?? []).filter(row => row.organization_id === input.organizationId), row => row.quote_id);
  const namedFamilies = new Map((input.families ?? []).filter(f => f.organization_id === input.organizationId
    && clean(f.id) && clean(f.name)).map(f => [f.id, f.name.trim()]));
  const hasLineSource = input.versions !== null && input.versionLines !== null;
  const hasAcceptanceSource = input.contracts !== null || input.lifecycleEvents != null;

  const lifecycle = {
    created: 0, confirmedSent: 0, manualPrepared: 0, manualPreparedUnconfirmed: 0, markedSentWithoutProof: 0, confirmedSendTimeUnavailable: 0,
    accepted: 0, acceptanceTimeUnavailable: 0, conflictingQuoteRows: 0, open: 0, unknownCurrentStatus: 0,
    openQuoteAge: { days0To6: 0, days7To29: 0, days30Plus: 0, unknown: 0 } as AgeBuckets,
    openSinceConfirmedSend: { days0To6: 0, days7To29: 0, days30Plus: 0, unknown: 0 } as AgeBuckets,
    sendingEvidence: input.communications === null ? 'partial' as const : 'available' as const,
    acceptanceEvidence: hasAcceptanceSource ? 'available' as const : 'unavailable' as const,
  };
  const confirmedSendFacts: { id: string; occurredAt: string }[] = [];
  const byFamily = new Map<string, {
    name: string; quoted: Set<string>; accepted: Set<string>; units: Map<QuantityUnit, bigint>; specifications: Map<string, number>; missingQuantityLines: number;
  }>();
  const missingFamily = { quoted: 0, accepted: 0 };
  const unmappedProductLines = { quoted: 0, accepted: 0 };
  const quotedValues: MoneyRecord[] = [];
  const acceptedValues: MoneyRecord[] = [];
  let missingQuoted = 0;
  let missingAccepted = 0;

  function quoteVersion(quote: PackagingQuoteRow, versionId: string) {
    const version = versions.get(versionId);
    const versionAt = instant(version?.created_at);
    return version?.quote_id === quote.id && trustedDate(versionAt) ? version : null;
  }

  function versionLines(version: PackagingQuoteVersion): PackagingQuoteVersionLine[] | null {
    if (!hasLineSource || !Number.isInteger(version.total_line_count) || version.total_line_count <= 0) return null;
    const indexed = uniqueRows(lines.get(version.id) ?? [], r => JSON.stringify([
      r.display_currency, String(r.extended_amount ?? ''), r.packaging_family_id, r.line_type,
      r.line_role, String(r.quantity ?? ''), r.quantity_unit, recordedSpec(r),
    ]));
    if (indexed.size !== version.total_line_count) return null;
    const rows = [...indexed.values()];
    return rows.every(row => row !== null) ? rows : null;
  }

  function versionValue(version: PackagingQuoteVersion | null, rows: PackagingQuoteVersionLine[] | null): MoneyRecord | null {
    if (!version || !rows || !IMMUTABLE.has(key(version.status))) return null;
    const currency = currencyCode(version.display_currency);
    if (!currency) return null;
    let value = BigInt(0);
    for (const row of rows) {
      const amount = decimal(row.extended_amount);
      if (amount === null || currencyCode(row.display_currency) !== currency) return null;
      value += amount;
    }
    return { currency, value };
  }

  function captureFamilies(quoteId: string, rows: PackagingQuoteVersionLine[] | null, lane: 'quoted' | 'accepted') {
    let found = false;
    for (const row of rows ?? []) {
      if (key(row.line_type) !== 'packaging' || row.line_role === 'charge') continue;
      const familyId = clean(row.packaging_family_id);
      const name = namedFamilies.get(familyId);
      if (!name) { unmappedProductLines[lane]++; continue; }
      found = true;
      const item = byFamily.get(familyId) ?? {
        name, quoted: new Set<string>(), accepted: new Set<string>(), units: new Map<QuantityUnit,bigint>(), specifications: new Map<string,number>(), missingQuantityLines: 0,
      };
      item[lane].add(quoteId);
      if (lane === 'quoted') {
        const specification = recordedSpec(row);
        if (specification) item.specifications.set(specification, (item.specifications.get(specification) ?? 0) + 1);
        const unit = unitCode(row.quantity_unit);
        const quantity = decimal(row.quantity);
        if (unit && quantity !== null && quantity > BigInt(0)) item.units.set(unit, (item.units.get(unit) ?? BigInt(0)) + quantity);
        else item.missingQuantityLines++;
      }
      byFamily.set(familyId, item);
    }
    if (!found) missingFamily[lane]++;
  }

  for (const [id, quote] of quotes) {
    if (!quote) { lifecycle.conflictingQuoteRows++; continue; }
    const created = instant(quote.created_at);
    const cohort = inPeriod(created);
    const comms = communications.get(id) ?? [];
    const confirmedComms = comms.filter(isProviderConfirmed);
    const providerTimes: number[] = [];
    const firstSendByReceipt = new Map<string, number>();
    const recordSend = (time: unknown, channel: string, providerId: string | null) => {
      const at = instant(time);
      if (at === null || at > asOf) return;
      if (!providerId) {
        providerTimes.push(at);
        return;
      }
      const receiptKey = channel + ':' + providerId;
      const existing = firstSendByReceipt.get(receiptKey);
      if (existing === undefined || at < existing) firstSendByReceipt.set(receiptKey, at);
    };
    for (const row of confirmedComms) {
      const channel = key(row.channel);
      recordSend(row.sent_at, channel, recordedReceiptId(row, channel));
    }
    const parentReview = record(quote.industry_metadata);
    const reviewReceiptId = clean(parentReview.customer_review_provider_id);
    const reviewConfirmed = Boolean(reviewReceiptId);
    // This field is set only by customer quotation email writers. They also
    // write the same receipt to communications using a separate clock.
    if (reviewConfirmed) recordSend(parentReview.customer_review_sent_at, 'email', reviewReceiptId);
    for (const at of firstSendByReceipt.values()) providerTimes.push(at);
    if (!providerTimes.length && (confirmedComms.length || reviewConfirmed)) lifecycle.confirmedSendTimeUnavailable++;
    const sentInPeriod = providerTimes.filter(inPeriod);
    const sentThisPeriod = sentInPeriod.length > 0;
    const manualThisPeriod = comms.some(c => manualPrepared(c) && inPeriod(instant(c.created_at) ?? instant(c.sent_at)));
    if (sentThisPeriod) {
      lifecycle.confirmedSent++;
      confirmedSendFacts.push({ id, occurredAt: new Date(sentInPeriod.reduce((first, time) => Math.min(first, time))).toISOString() });
    }
    if (manualThisPeriod) {
      lifecycle.manualPrepared++;
      if (!sentThisPeriod) lifecycle.manualPreparedUnconfirmed++;
    }
    if (!sentThisPeriod && inPeriod(instant(quote.sent_at))) lifecycle.markedSentWithoutProof++;

    if (cohort) {
      lifecycle.created++;
      // The quoted value is the recorded current commercial snapshot for this created cohort,
      // observed as of now, not an as-of reconstruction for the historical creation instant.
      const current = quoteVersion(quote, clean(quote.current_version_id));
      const currentLines = current ? versionLines(current) : null;
      captureFamilies(id, currentLines, 'quoted');
      const evidence = versionValue(current, currentLines);
      if (evidence) quotedValues.push(evidence);
      else missingQuoted++;
    }
    const status = key(quote.status);
    if (!quote.archived_at && OPEN.has(status)) {
      lifecycle.open++;
      age(lifecycle.openQuoteAge, created, asOf);
      age(lifecycle.openSinceConfirmedSend, providerTimes.length ? providerTimes.reduce((first,at) => Math.min(first,at)) : null, asOf);
    } else if (!quote.archived_at && !['accepted','rejected','expired','cancelled','canceled','archived','lost','won','declined'].includes(status)) {
      lifecycle.unknownCurrentStatus++;
    }

    const acceptedId = clean(quote.accepted_version_id);
    let acceptedAt = Infinity;
    for (const contract of contracts.get(id) ?? []) {
      const at = instant(contract.accepted_at);
      if (acceptedId && contract.accepted_quote_version_id === acceptedId && at !== null && at <= asOf) acceptedAt = Math.min(at, acceptedAt);
    }
    for (const event of outcomes.get(id) ?? []) {
      const meta = record(event.metadata);
      const at = instant(event.created_at);
      if (acceptedId && key(event.event_type) === 'quote_outcome' && key(event.outcome) === 'accepted_handoff'
        && key(meta.next_status) === 'accepted' && clean(meta.quote_version_id) === acceptedId && at !== null && at <= asOf) {
        acceptedAt = Math.min(at, acceptedAt);
      }
    }
    const originalVersion = acceptedId ? versions.get(acceptedId) : undefined;
    if (originalVersion && originalVersion.quote_id !== id) acceptedAt = Infinity;
    if (acceptedAt === Infinity && (status === 'accepted' || acceptedId)) lifecycle.acceptanceTimeUnavailable++;
    if (acceptedAt !== Infinity && inPeriod(acceptedAt)) {
      lifecycle.accepted++;
      const accepted = quoteVersion(quote, acceptedId);
      const versionDate = instant(accepted?.created_at);
      const immutable = accepted && key(accepted.status) === 'accepted' && versionDate !== null && versionDate <= acceptedAt ? accepted : null;
      const rows = immutable ? versionLines(immutable) : null;
      captureFamilies(id, rows, 'accepted');
      const evidence = versionValue(immutable, rows);
      if (evidence) acceptedValues.push(evidence);
      else missingAccepted++;
    }
  }

  function suppliedValues(source: readonly PackagingCommercialValue[] | null | undefined, lane: 'won' | 'realized') {
    const kinds = lane === 'won' ? ['won_deal'] : ['cash_received','invoice_paid'];
    const validScope = (source ?? []).filter(row => row.organization_id === input.organizationId && inPeriod(instant(row.occurred_at)));
    const distinct = uniqueRows(validScope, r => JSON.stringify([r.occurred_at, r.currency, String(r.amount ?? ''), r.evidence_kind]));
    const values: MoneyRecord[] = [];
    let missing = 0;
    for (const evidence of distinct.values()) {
      const currency = currencyCode(evidence?.currency);
      const value = decimal(evidence?.amount);
      if (!evidence || !currency || value === null || !kinds.includes(evidence.evidence_kind)) missing++;
      else values.push({ currency, value });
    }
    return moneySummary(values, missing, source != null);
  }

  return {
    lifecycle,
    // Incomplete communications cannot establish the full confirmed-send cohort.
    confirmedSendFacts: input.communications === null ? null : confirmedSendFacts,
    values: {
      quoted: moneySummary(quotedValues, missingQuoted, hasLineSource),
      accepted: moneySummary(acceptedValues, missingAccepted, hasLineSource && hasAcceptanceSource),
      won: suppliedValues(input.wonValues, 'won'),
      realized: suppliedValues(input.realizedValues, 'realized'),
    },
    products: {
      status: !hasLineSource || input.families === null ? 'unavailable' as const
        : missingFamily.quoted || missingFamily.accepted || unmappedProductLines.quoted || unmappedProductLines.accepted
          ? 'partial' as const : 'available' as const,
      rows: [...byFamily].sort(([aId, a], [bId, b]) => b.quoted.size - a.quoted.size || a.name.localeCompare(b.name) || aId.localeCompare(bId))
        .map(([familyId, item]) => ({
          familyId, name: item.name, quotedQuotes: item.quoted.size, acceptedQuotes: item.accepted.size,
          quotedQuantityByUnit: [...item.units].sort(([a],[b]) => a.localeCompare(b))
            .map(([unit, quantity]) => ({ unit, amount: display(quantity) })),
          missingQuantityLines: item.missingQuantityLines,
          recordedSpecifications: [...item.specifications].sort((a,b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .map(([label, lines]) => ({ label, lines })),
        })),
      quotesWithoutMappedFamily: missingFamily.quoted,
      acceptedQuotesWithoutMappedFamily: missingFamily.accepted,
      unmappedProductLines,
    },
  };
}
