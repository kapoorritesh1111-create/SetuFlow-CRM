import type { QuoteWorkspaceListItem } from '../types/workspace';

type Item = Pick<QuoteWorkspaceListItem, 'status' | 'hasAcceptedContract' | 'lineItems' | 'subtotal' | 'starkSendEvidence'> & {
  lifecycle_outcome?: string | null;
};

export type QuoteWorkState = 'cleanup' | 'revision_requested' | 'expired' | 'rejected' | 'accepted'
  | 'pending_approval' | 'sent' | 'marked_sent' | 'approved' | 'draft';
const clean = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const normalized = (value: unknown) => clean(value).toLowerCase();

export function hasStarkEmailReceipt(input: {
  versionId: string | null;
  receiptVersion?: string | null;
  receiptIssuance?: string | null;
  receiptProvider?: string | null;
  receiptAt?: string | null;
}) {
  const receivedAt = clean(input.receiptAt);
  return Boolean(input.versionId && input.versionId === clean(input.receiptVersion)
    && clean(input.receiptIssuance) && clean(input.receiptProvider)
    && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(receivedAt)
    && Number.isFinite(Date.parse(receivedAt)));
}

export function getQuoteWorkState(item: Item): QuoteWorkState {
  const status = normalized(item.status);
  const outcome = normalized(item.lifecycle_outcome);
  if (outcome === 'cleanup_void_candidate') return 'cleanup';
  if ((status === 'accepted' || outcome === 'accepted_handoff' || outcome === 'data_risk_review')
      && (!item.lineItems.length || item.subtotal <= 0)) return 'cleanup';
  if (status === 'expired' || outcome === 'expired_archived') return 'expired';
  if (status === 'rejected' || outcome === 'rejected_archived') return 'rejected';
  if (status === 'accepted' || item.hasAcceptedContract || outcome === 'accepted_handoff') return 'accepted';
  if (status === 'pending_approval' || status === 'approval_pending') return 'pending_approval';
  if (outcome === 'revision_requested') return 'revision_requested';
  if (item.starkSendEvidence === 'provider_receipt') return 'sent';
  if (status === 'sent' || status === 'negotiating') return item.starkSendEvidence ? 'marked_sent' : 'sent';
  if (status === 'approved') return 'approved';
  if (outcome === 'sent_follow_up' && !item.starkSendEvidence) return 'sent';
  return 'draft';
}

export function quoteWorkLabel(state: QuoteWorkState, evidence?: QuoteWorkspaceListItem['starkSendEvidence']) {
  if (state === 'approved') return 'Ready to send';
  if (state === 'marked_sent') return 'Marked sent · not verified';
  if (state === 'sent' && evidence === 'provider_receipt') return 'Send confirmed by provider';
  return state.replaceAll('_', ' ');
}

/** Provider proof in the Stark package does not itself transition its governed quote to raw sent. */
export function canLogBuyerOutcome(status: string, state: QuoteWorkState) {
  return normalized(status) === 'sent' && (state === 'sent' || state === 'marked_sent');
}

const QUOTE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function findRequestedQuote<T extends { id: string }>(
  requestedId: string,
  listed: readonly T[],
  readExact: (id: string) => Promise<{ data: T | null; error: unknown }>,
): Promise<T | null> {
  if (!QUOTE_ID.test(requestedId)) return null;
  try {
    const id = requestedId.toLowerCase();
    const cached = listed.find((item) => item.id === id);
    if (cached) return cached;
    const { data, error } = await readExact(id);
    return !error && data?.id === id ? data : null;
  } catch {
    return null;
  }
}

/** The current saved version/quote expiry is authoritative. Activity does not renew a quote. */
export function recordedQuoteDaysLeft(validUntil?: string | null, now = new Date(), timeZone = 'UTC') {
  const date = clean(validUntil).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const until = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(until.valueOf()) || until.toISOString().slice(0, 10) !== date) return null;
  if (!Number.isFinite(now.valueOf())) return null;
  const parts = new Intl.DateTimeFormat('en-GB', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).formatToParts(now);
  const read = (kind: string) => Number(parts.find((part) => part.type === kind)?.value);
  const today = Date.UTC(read('year'), read('month') - 1, read('day'));
  return (until.valueOf() - today) / 86_400_000;
}

type MoneyRow = Pick<QuoteWorkspaceListItem, 'subtotal' | 'currency' | 'lineItems'>;
export type QuoteCurrencyScope = { status:'one'; currency:string } | { status:'mixed' | 'unknown'; currency:null };
const currencyCode = (value: unknown) => {
  const code = clean(value).toUpperCase();
  return /^[A-Z]{3}$/.test(code) && code !== 'XXX' && code !== 'XTS' ? code : '';
};

/** No FX conversions belong in a quote worklist. Only sum compatible recorded line amounts. */
export function quoteCurrencyScope(rows: readonly MoneyRow[]): QuoteCurrencyScope {
  const pricedRows = rows.filter((row) => row.subtotal !== 0);
  const candidates = pricedRows.length ? pricedRows : rows;
  const currencies = new Set<string>();
  let unknown = !candidates.length;
  for (const row of candidates) {
    const parent = currencyCode(row.currency);
    if (!parent || !Number.isFinite(row.subtotal)) unknown = true;
    if (parent) currencies.add(parent);
    for (const line of row.lineItems) {
      if (!line.quantity || !line.unitPrice) continue;
      const code = currencyCode(line.currency);
      if (!code) unknown = true;
      else currencies.add(code);
    }
  }
  if (currencies.size > 1) return { status:'mixed', currency:null };
  if (unknown || currencies.size !== 1) return { status:'unknown', currency:null };
  return { status:'one', currency:[...currencies][0] };
}
