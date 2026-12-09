import { createClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { getWorkspaceAccess } from '@/lib/workspace/auth';
import { hasWorkspaceCapability } from '@/lib/workspace/permissions';
import { readStarkQuotePdf } from '@/lib/quotes/stark-quote-issuance';
import { hasStarkEmailReceipt } from '@/features/quotes/logic/quote-work-state';
import { isGuruRecordId, type GuruRecordFaqIntent } from './guru-record-faq-intent';
import { readGuruIssuedPdfTotal } from './guru-issued-pdf-total';

const STARK_ORG = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const broadLeadRoles = new Set(['owner', 'admin', 'manager']);
const LEAD_LIMIT = 26;
const QUOTE_LIMIT = 40;
const COMM_LIMIT = 121;
const MAX_SHOWN = 3;
type RecordLink = { href: string; label: string };
export type GuruRecordFaqAnswer = { answer: string; recordHref?: string; recordLinkLabel?: string; recordLinks?: RecordLink[] };
type LeadRow = {
  id: string; organization_id: string; company_name: string | null; contact_name: string | null;
  owner_user_id: string | null; coordinator_user_id: string | null;
  phone: string | null; phone_country_code: string | null; phone_secondary: string | null;
  phone_secondary_country_code: string | null; whatsapp_number: string | null;
};
type QuoteRow = {
  id: string; organization_id: string; lead_id: string; quote_number: string | null;
  receipt_version?: string | null; receipt_issuance?: string | null; receipt_provider?: string | null; receipt_at?: string | null;
};
type CommRow = {
  organization_id: string; lead_id?: string | null; quote_id?: string | null; related_entity?: string | null; related_id?: string | null;
  direction?: string; channel?: string; status?: string; sent_at?: string | null;
  package_type?: string | null; issuance_id?: string | null; version_id?: string | null;
  provider_id?: string | null; provider_message_id?: string | null; manual?: string | null; delivery_mode?: string | null;
};
type Version = { id: string; quote_id: string; version_no: number; display_currency: string };
type Receipt = { quoteId: string; issuanceId: string; versionId: string; provider: string; sentAt: string };

const normalizeName = (value: string | null) => (value ?? '').trim().replace(/[’]/g, "'").replace(/\s+/g, ' ').toLocaleLowerCase();
const labelText = (value: string | null) => (value ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 100);
const digits = (value: string | null) => (value ?? '').replace(/\D/g, '');
const leadFields = 'id,organization_id,company_name,contact_name,owner_user_id,coordinator_user_id,phone,phone_country_code,phone_secondary,phone_secondary_country_code,whatsapp_number';

function leadName(lead: LeadRow) {
  const contact = labelText(lead.contact_name);
  const company = labelText(lead.company_name);
  return contact && company && normalizeName(contact) !== normalizeName(company) ? `${contact} (${company})` : contact || company || 'Lead';
}

function displayPhone(number: string | null, code: string | null) {
  const n = (number ?? '').trim();
  const d = digits(n);
  if (!/^\+?[\d ().-]+$/.test(n) || d.length < 7 || d.length > 15) return null;
  const c = digits(code);
  return c && c.length <= 3 && d.length <= 10 && !n.startsWith('+') ? `+${c} ${n}` : n;
}

function phoneIdentity(raw: string | null, code: string | null) {
  const primary = digits(raw).replace(/^00(?=\d{10,15}$)/, '');
  const national = primary.replace(/^0(?=\d{10}$)/, '');
  const codeDigits = digits(code);
  if (national.length < 10 || national.length > 15) return null;
  const full = national.length === 10 && /^\d{1,3}$/.test(codeDigits) ? codeDigits + national : national;
  return { national, full };
}

function matchesPhone(lead: LeadRow, value: string) {
  const requested = value.replace(/^\+|^00(?=\d{10,15}$)/, '').replace(/^0(?=\d{10}$)/, '');
  const explicitInternational = /^\+|^00(?=\d{10,15}$)/.test(value) || requested.length > 10;
  return ([[lead.phone, lead.phone_country_code], [lead.phone_secondary, lead.phone_secondary_country_code], [lead.whatsapp_number, null]] as const).some(([raw, code]) => {
    const identity = phoneIdentity(raw, code);
    if (!identity) return false;
    if (explicitInternational) return requested === identity.full;
    return requested === identity.national || (
      requested.length === 10 && identity.full.length > 10 && identity.full.slice(-10) === requested
    );
  });
}

function optionalLeadLinks(links: RecordLink[]) {
  return links.length === 1
    ? { recordHref: links[0].href, recordLinkLabel: links[0].label }
    : { recordLinks: links };
}

function leadLink(lead: LeadRow, name = 'Open lead'): RecordLink {
  return { href: `/leads/${lead.id}`, label: name };
}
function quoteLink(quote: QuoteRow): RecordLink {
  return { href: `/quotes?quoteId=${quote.id}`, label: `Open ${labelText(quote.quote_number) || 'quote'}` };
}

async function readLeadCandidates(db: any, userId: string, all: boolean, target: NonNullable<GuruRecordFaqIntent['target']>) {
  const scope = () => {
    const query = db.from('leads').select(leadFields).eq('organization_id', STARK_ORG);
    return all ? query : query.or(`owner_user_id.eq.${userId},coordinator_user_id.eq.${userId}`);
  };
  const limit = (q: any) => q.order('id', { ascending: true }).limit(LEAD_LIMIT).abortSignal(AbortSignal.timeout(3300));
  let responses: any[];
  if (target.kind === 'id') {
    responses = [await limit(scope().eq('id', target.value))];
  } else if (target.kind === 'phone') {
    // Bounded server-side candidate search followed by exact normalized comparison.
    const pattern = '%' + target.value.replace(/\D/g, '').slice(-10).split('').join('%') + '%';
    responses = await Promise.all(['phone', 'phone_secondary', 'whatsapp_number'].map(column => limit(scope().ilike(column, pattern))));
  } else {
    const pattern = '%' + target.value.replace(/[’']/g, '_').split(/\s+/).join('%') + '%';
    responses = await Promise.all(['company_name', 'contact_name'].map(column => limit(scope().ilike(column, pattern))));
  }
  if (responses.some(r => r?.error || !Array.isArray(r?.data))) throw new Error('lead query unavailable');
  const bounded = responses.some(r => r.data.length === LEAD_LIMIT);
  const distinct = new Map<string, LeadRow>();
  for (const response of responses) {
    for (const row of response.data as LeadRow[]) {
      if (row.organization_id !== STARK_ORG || !isGuruRecordId(row.id) ||
         (!all && row.owner_user_id !== userId && row.coordinator_user_id !== userId)) continue;
      distinct.set(row.id, row);
    }
  }
  const rows = [...distinct.values()];
  if (target.kind === 'id') return { rows: rows.filter(row => row.id === target.value), bounded };
  if (target.kind === 'phone') return { rows: rows.filter(row => matchesPhone(row, target.value)), bounded };
  const wanted = normalizeName(target.value);
  const exact = rows.filter(row => normalizeName(row.company_name) === wanted || normalizeName(row.contact_name) === wanted);
  if (exact.length) return { rows: exact, bounded };
  // Avoid treating PostgREST wildcard candidates as identified leads.
  const partial = rows.filter(row => [row.company_name, row.contact_name].some(name => normalizeName(name).includes(wanted)));
  return { rows: partial, bounded };
}

function validReceipt(quoteId: string, versionId: unknown, issuanceId: unknown, provider: unknown, sentAt: unknown): Receipt | null {
  if (!isGuruRecordId(versionId) || !isGuruRecordId(issuanceId) ||
      typeof provider !== 'string' || !provider.trim() || provider.length > 200 ||
      typeof sentAt !== 'string' || !Number.isFinite(Date.parse(sentAt)) || Date.parse(sentAt) > Date.now() ||
      !hasStarkEmailReceipt({ versionId, receiptVersion: versionId, receiptIssuance: issuanceId, receiptProvider: provider, receiptAt: sentAt })) return null;
  return { quoteId, versionId, issuanceId, provider, sentAt };
}

function readReceipts(quotes: QuoteRow[], rows: CommRow[], lead: LeadRow) {
  const quoteIds = new Set(quotes.map(row => row.id));
  const deduped = new Map<string, Receipt>();
  const binding = new Map<string, string>();
  const conflicts = new Set<string>();
  const add = (receipt: Receipt | null) => {
    if (!receipt) return;
    const artifact = `${receipt.quoteId}:${receipt.issuanceId}`;
    const previous = binding.get(artifact);
    if (previous && previous !== receipt.versionId) conflicts.add(artifact);
    else binding.set(artifact, receipt.versionId);
    const prior = deduped.get(artifact);
    if (!prior || Date.parse(prior.sentAt) < Date.parse(receipt.sentAt)) deduped.set(artifact, receipt);
  };
  for (const quote of quotes) add(validReceipt(quote.id, quote.receipt_version, quote.receipt_issuance, quote.receipt_provider, quote.receipt_at));
  for (const row of rows) {
    if (row.organization_id !== STARK_ORG || (row.lead_id && row.lead_id !== lead.id) ||
        row.direction !== 'outbound' || row.channel !== 'email' ||
        row.package_type !== 'stark_issued_quote' || row.manual === 'true' || row.delivery_mode === 'manual_share' ||
        !['sent', 'delivered', 'opened', 'read'].includes(row.status ?? '')) continue;
    const linked = row.related_entity === 'quote' ? row.related_id : null;
    if (row.quote_id && linked && row.quote_id !== linked) continue;
    const quoteId = row.quote_id ?? linked;
    if (!quoteId || !quoteIds.has(quoteId)) continue;
    if (row.provider_id && row.provider_message_id && row.provider_id !== row.provider_message_id) continue;
    add(validReceipt(quoteId, row.version_id, row.issuance_id, row.provider_id ?? row.provider_message_id, row.sent_at));
  }
  return [...deduped.entries()].filter(([artifact]) => !conflicts.has(artifact)).map(([, r]) => r)
    .sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt));
}

const cleanDate = (value: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value));
async function readConfirmedQuoteTotals(db: any, lead: LeadRow): Promise<GuruRecordFaqAnswer> {
  const quoteResult = await db.from('quotes')
    .select('id,organization_id,lead_id,quote_number,receipt_version:industry_metadata->>customer_review_sent_version_id,receipt_issuance:industry_metadata->>customer_review_sent_issuance_id,receipt_provider:industry_metadata->>customer_review_provider_id,receipt_at:industry_metadata->>customer_review_sent_at')
    .eq('organization_id', STARK_ORG).eq('lead_id', lead.id).order('updated_at', { ascending: false }).limit(QUOTE_LIMIT)
    .abortSignal(AbortSignal.timeout(3300));
  if (quoteResult.error || !Array.isArray(quoteResult.data)) throw new Error('quote query unavailable');
  const quotes = (quoteResult.data as QuoteRow[]).filter(row => row.organization_id === STARK_ORG && row.lead_id === lead.id && isGuruRecordId(row.id));
  if (!quotes.length) return { answer: `I found no confirmed sent quote for ${leadName(lead)}.`, ...optionalLeadLinks([leadLink(lead)]) };
  const ids = quotes.map(q => q.id).join(',');
  const communications = await db.from('communications')
    .select('organization_id,lead_id,quote_id,related_entity,related_id,direction,channel,status,sent_at,provider_message_id,provider_id:provider_payload->>provider_id,package_type:metadata->>package_type,issuance_id:metadata->>issuance_id,version_id:metadata->>quote_version_id,manual:metadata->>manual_send_required,delivery_mode:metadata->>delivery_mode')
    .eq('organization_id', STARK_ORG).eq('direction', 'outbound').eq('communication_type', 'quote_message').eq('channel', 'email')
    .or(`quote_id.in.(${ids}),and(related_entity.eq.quote,related_id.in.(${ids}))`)
    .eq('metadata->>package_type', 'stark_issued_quote').order('sent_at', { ascending: false, nullsFirst: false }).limit(COMM_LIMIT)
    .abortSignal(AbortSignal.timeout(3300));
  if (communications.error || !Array.isArray(communications.data)) throw new Error('receipt query unavailable');
  const receipts = readReceipts(quotes, communications.data as CommRow[], lead);
  const bounded = quoteResult.data.length === QUOTE_LIMIT || communications.data.length === COMM_LIMIT;
  if (!receipts.length) {
    return {
      answer: `I couldn’t verify a sent quote version for ${leadName(lead)}${bounded ? ' in the recent records I checked' : ''}. A draft or a prepared share link doesn’t confirm a send.`,
      ...optionalLeadLinks([leadLink(lead)]),
    };
  }
  const selected = receipts.slice(0, MAX_SHOWN);
  const versions = await db.from('quote_versions').select('id,quote_id,version_no,display_currency')
    .in('id', [...new Set(selected.map(r => r.versionId))])
    .in('quote_id', [...new Set(selected.map(r => r.quoteId))]).abortSignal(AbortSignal.timeout(3300));
  if (versions.error || !Array.isArray(versions.data)) throw new Error('version query unavailable');

  // The only privileged byte read is the existing exact issued-PDF adapter.
  // It is reached after scoped RLS on the lead, parent quote and pinned version,
  // plus constant workspace and viewer checks and provider receipt validation.
  const admin = createAdminSupabaseClient();
  const results = await Promise.all(selected.map(async receipt => {
    const version: Version | undefined = (versions.data as Version[]).find(v => v.id === receipt.versionId && v.quote_id === receipt.quoteId);
    const quote = quotes.find(q => q.id === receipt.quoteId)!;
    let formatted: string | null = null;
    if (admin && version) {
      try {
        const frozen = await readStarkQuotePdf(admin, { quoteId: receipt.quoteId, organizationId: STARK_ORG, issuanceId: receipt.issuanceId });
        if (frozen?.issuanceId === receipt.issuanceId && frozen.quoteVersionId === receipt.versionId) {
          const amount = readGuruIssuedPdfTotal(frozen.bytes);
          if (amount && amount.currency === version.display_currency?.trim().toUpperCase()) formatted = `${amount.currency} ${amount.amount}`;
        }
      } catch {
        // Do not substitute another version, subtotal, accepted order or draft value.
      }
    }
    const reference = labelText(quote.quote_number) || 'Quote';
    return {
      text: `${reference}${version?.version_no ? ` v${version.version_no}` : ''} (sent ${cleanDate(receipt.sentAt)}): ${formatted ?? 'confirmed send, but the exact total couldn’t be verified'}.`,
      link: formatted
        ? { href: `/api/quotes/${quote.id}/pdf?issuance=${receipt.issuanceId}`, label: `Open sent PDF: ${reference}${version?.version_no ? ` v${version.version_no}` : ''}` }
        : quoteLink(quote),
    };
  }));
  return {
    answer: [
      `For ${leadName(lead)}:`, ...results.map(x => x.text),
      ...(receipts.length > MAX_SHOWN || bounded ? ['Showing up to three recent confirmed sends. Open Quotes for the full history.'] : []),
    ].join('\n'),
    ...optionalLeadLinks([...new Map(results.map(x => [x.link.href, x.link])).values()]),
  };
}

export async function getGuruRecordFaqAnswer(intent: GuruRecordFaqIntent): Promise<GuruRecordFaqAnswer> {
  try {
    const ws = await getWorkspaceAccess();
    const userId = ws.user?.id;
    if (ws.organization?.id !== STARK_ORG || ws.membership?.is_active !== true || !isGuruRecordId(userId)
      || !hasWorkspaceCapability(ws.currentRoles, 'lead.manage')
      || (intent.kind === 'sent_quote_total'
        && !hasWorkspaceCapability(ws.currentRoles, 'quote.send') && !hasWorkspaceCapability(ws.currentRoles, 'packaging.order_entry'))) {
      return { answer: 'I can’t look up that record with your current workspace access.' };
    }
    if (intent.kind === 'lead_number') return { answer: intent.target
      ? 'Do you want the phone number or the CRM lead ID? Ask for that and the lead’s name.'
      : 'Which lead, and do you want their phone number or CRM lead ID?' };
    if (!intent.target) return { answer: 'What’s the lead’s name or full phone number?' };
    const all = ws.currentRoles.some(role => broadLeadRoles.has(role));
    const db = await createClient();
    const { rows, bounded } = await readLeadCandidates(db, userId, all, intent.target);
    if (rows.length > 1 || bounded) {
      return {
        answer: 'There may be more than one matching lead. Which company or full phone number should I use?',
        ...(rows.length ? optionalLeadLinks(rows.slice(0, MAX_SHOWN).map((lead, index) => leadLink(lead, `Match ${index + 1}: ${leadName(lead)}`))) : {}),
      };
    }
    const lead = rows[0];
    if (!lead) return { answer: 'I couldn’t find a matching lead you can access. Check the name or full phone number.' };
    if (intent.kind === 'sent_quote_total') return await readConfirmedQuoteTotals(db, lead);
    if (intent.kind === 'lead_id') return { answer: `${leadName(lead)}’s CRM lead ID is ${lead.id}.`, ...optionalLeadLinks([leadLink(lead)]) };
    const phone = displayPhone(lead.phone, lead.phone_country_code);
    const secondary = displayPhone(lead.phone_secondary, lead.phone_secondary_country_code);
    const whatsapp = displayPhone(lead.whatsapp_number, null);
    return {
      answer: phone ? `${leadName(lead)}’s phone number is ${phone}.`
        : secondary ? `${leadName(lead)} has an alternate phone number: ${secondary}.`
        : whatsapp ? `${leadName(lead)} has a WhatsApp number on file: ${whatsapp}.`
        : `There’s no phone number on file for ${leadName(lead)}.`,
      ...optionalLeadLinks([leadLink(lead)]),
    };
  } catch {
    return { answer: 'The live lookup didn’t finish. Try again or open the record directly.' };
  }
}
