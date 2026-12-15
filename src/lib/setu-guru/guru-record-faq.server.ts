import { createClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { getWorkspaceAccess } from '@/lib/workspace/auth';
import { hasWorkspaceCapability } from '@/lib/workspace/permissions';
import { readStarkQuotePdf } from '@/lib/quotes/stark-quote-issuance';
import { hasStarkEmailReceipt } from '@/features/quotes/logic/quote-work-state';
import { STARK_WORK_TIME_ZONE } from '@/features/sales-meetings/stark-work-queue';
import { isGuruRecordId, type GuruRecordFaqIntent } from './guru-record-faq-intent';
import { readGuruIssuedPdfTotal } from './guru-issued-pdf-total';

const STARK_ORG = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const broadLeadRoles = new Set(['owner', 'admin', 'manager']);
const LEAD_LIMIT = 26;
const QUOTE_LIMIT = 40;
const COMM_LIMIT = 121;
const MAX_SHOWN = 3;
const MEETING_LIMIT = 8;
const INBOUND_MEETING_LIMIT = 81;
const MEETING_LINK = { recordHref: '/leads/meetings', recordLinkLabel: 'Open Customer Meetings' } as const;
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

const namePattern = (value: string) => '%' + value.replace(/[’']/g, '_').split(/\s+/).join('%') + '%';
const phonePattern = (value: string) => '%' + digits(value).slice(-10).split('').join('%') + '%';

async function readLeadCandidates(db: any, userId: string, all: boolean, target: NonNullable<GuruRecordFaqIntent['target']>, exactOnly = false) {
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
    const pattern = phonePattern(target.value);
    responses = await Promise.all(['phone', 'phone_secondary', 'whatsapp_number'].map(column => limit(scope().ilike(column, pattern))));
  } else {
    const pattern = namePattern(target.value);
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
  if (exact.length || exactOnly) return { rows: exact, bounded };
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

type RecordTarget = NonNullable<GuruRecordFaqIntent['target']>;
type MeetingAccess = { db: any; userId: string; all: boolean };
type InboundMeetingRow = {
  id: string; organization_id: string; setu_assigned_user_id: string | null; qualified_lead_id: string | null;
  person_name: string | null; contact_name: string | null; company_name: string | null; full_phone_number: string | null;
};
type StaffMeetingRow = {
  user_id: string; organization_id: string; is_active: boolean; is_internal_support: boolean;
  profiles: { full_name: string | null } | null;
};
type MeetingBinding = { organization_id: string; entity_type: string; entity_id: string };
type SalesMeeting = {
  id: string; organization_id: string; owner_user_id: string; visibility: string; starts_at: string; status: string; is_all_day: boolean;
  sales_meeting: string; meeting_status: string; entity_type: string; entity_id: string;
  calendar_event_links?: MeetingBinding[];
};
type MeetingSubject =
  | { type: 'lead'; id: string; label: string }
  | { type: 'inbound_lead'; id: string; label: string }
  | { type: 'assignee'; id: string; label: string };

function requireRows<T>(result: { data: T[] | null; error: unknown }, failure: string): T[] {
  if (result.error || !Array.isArray(result.data)) throw new Error(failure);
  return result.data;
}

async function readInboundMeetingCandidates(access: MeetingAccess, target: RecordTarget, now: Date) {
  const {db, userId, all} = access;
  // The staging inbox is large and its three display-name columns aren't indexed.
  // Resolve only intake IDs linked to upcoming visible meetings, using the
  // calendar's organization/start index; then fetch those intake PKs.
  let candidates = scheduledMeetingQuery(access, now, true)
    .eq('calendar_event_links.organization_id', STARK_ORG)
    .eq('calendar_event_links.entity_type', 'inbound_lead')
    .eq('meeting_metadata->>entity_type', 'inbound_lead');
  if (target.kind === 'id') candidates = candidates.eq('calendar_event_links.entity_id', target.value)
    .eq('meeting_metadata->>entity_id', target.value);
  const future = requireRows<SalesMeeting>(await candidates.order('starts_at').order('id').limit(INBOUND_MEETING_LIMIT)
    .abortSignal(AbortSignal.timeout(3300)), 'upcoming inbound meeting lookup unavailable');
  if (future.length >= INBOUND_MEETING_LIMIT) return { rows: [], bounded: true };
  const ids = [...new Set(future.filter(event => isScheduledVisible(event, access, now)
      && event.entity_type === 'inbound_lead' && isGuruRecordId(event.entity_id)
      && (target.kind !== 'id' || event.entity_id === target.value) && hasMatchingCalendarLink(event))
    .map(event => event.entity_id))];
  if (!ids.length) return { rows: [], bounded: false };
  let inbox = db.from('lead_intake_staging').select('id,organization_id,setu_assigned_user_id,qualified_lead_id,person_name,contact_name,company_name,full_phone_number')
    .eq('organization_id', STARK_ORG).is('qualified_lead_id', null).in('id', ids);
  if (!all) inbox = inbox.eq('setu_assigned_user_id', userId);
  const raw = requireRows<InboundMeetingRow>(await inbox.limit(INBOUND_MEETING_LIMIT).abortSignal(AbortSignal.timeout(3300)), 'inbound meeting contact lookup unavailable');
  const requested = digits(target.value).replace(/^00(?=\d{10,15}$)/, '').replace(/^0(?=\d{10}$)/, '');
  const explicitIntl = /^\+|^00(?=\d{10,15}$)/.test(target.value) || requested.length > 10;
  const rows = new Map<string, InboundMeetingRow>();
  for (const row of raw) {
    if (row.organization_id !== STARK_ORG || !ids.includes(row.id) || row.qualified_lead_id !== null
        || (!all && row.setu_assigned_user_id !== userId)) continue;
    const identity = target.kind === 'phone' ? phoneIdentity(row.full_phone_number, null) : null;
    const match = target.kind === 'id' ? row.id === target.value
      : target.kind === 'phone' ? identity && (requested === identity.full || (!explicitIntl && requested === identity.full.slice(-10)))
      : [row.person_name, row.contact_name, row.company_name].some(v => normalizeName(v) === normalizeName(target.value));
    if (match) rows.set(row.id, row);
  }
  return { rows: [...rows.values()], bounded: false };
}

async function readNamedSalesStaff(access: MeetingAccess, target: RecordTarget) {
  if (target.kind !== 'name') return { rows: [], bounded: false };
  const {db, userId, all} = access;
  let query = db.from('organization_members').select('organization_id,user_id,is_active,is_internal_support,profiles!inner(full_name)')
    .eq('organization_id', STARK_ORG).eq('is_active', true).eq('is_internal_support', false)
    .ilike('profiles.full_name', namePattern(target.value));
  // Only owner/admin/manager can see a teammate’s scheduled customer meetings.
  if (!all) query = query.eq('user_id', userId);
  const raw = requireRows<StaffMeetingRow>(await query.order('user_id').limit(LEAD_LIMIT).abortSignal(AbortSignal.timeout(3300)), 'staff lookup unavailable');
  const rows = raw.filter(row => row.organization_id === STARK_ORG && row.is_active === true
    && row.is_internal_support === false && isGuruRecordId(row.user_id) && (all || row.user_id === userId)
    && normalizeName(row.profiles?.full_name ?? null) === normalizeName(target.value));
  return { rows, bounded: raw.length === LEAD_LIMIT };
}

async function readMeetingHandoffIds(access: MeetingAccess, leadId: string) {
  // A converted intake remains attached to the lead workflow; the answer links to CRM, not to the old inbox.
  // Use signed-in RLS; do not force access to any previous owner's private intake.
  const {db} = access;
  const result = await db.from('lead_intake_staging').select('id,organization_id,qualified_lead_id')
    .eq('organization_id', STARK_ORG).eq('qualified_lead_id', leadId).order('id').limit(101)
    .abortSignal(AbortSignal.timeout(3300));
  const rows = requireRows<{ id: string; organization_id: string; qualified_lead_id: string }>(result, 'meeting handoff unavailable');
  if (rows.length === 101) throw new Error('too many meeting handoff candidates');
  return [...new Set(rows.filter(row => row.organization_id === STARK_ORG && row.qualified_lead_id === leadId && isGuruRecordId(row.id)).map(row => row.id))];
}

function scheduledMeetingQuery({db, userId, all}: MeetingAccess, now: Date, linked: boolean) {
  const cols = 'id,organization_id,owner_user_id,visibility,starts_at,status,is_all_day,sales_meeting:meeting_metadata->>sales_meeting,meeting_status:meeting_metadata->>meeting_status,entity_type:meeting_metadata->>entity_type,entity_id:meeting_metadata->>entity_id';
  // Return the time only. Never read titles, agenda, calendar connections, attendee identities or join links.
  let query = db.from('calendar_events')
    .select(linked ? cols + ',calendar_event_links!inner(organization_id,entity_type,entity_id)' : cols)
    .eq('organization_id', STARK_ORG).eq('visibility', 'organization').eq('is_all_day', false)
    .eq('status', 'confirmed').eq('meeting_metadata->>sales_meeting', 'true')
    .in('meeting_metadata->>meeting_status', ['scheduled', 'rescheduled']).gte('starts_at', now.toISOString());
  if (!all) query = query.eq('owner_user_id', userId);
  return query;
}

function isScheduledVisible(row: SalesMeeting, access: MeetingAccess, now: Date) {
  return row.organization_id === STARK_ORG && isGuruRecordId(row.id)
    && row.visibility === 'organization' && row.is_all_day === false && row.status === 'confirmed' && row.sales_meeting === 'true'
    && ['scheduled', 'rescheduled'].includes(row.meeting_status)
    && (access.all || row.owner_user_id === access.userId) && Date.parse(row.starts_at) >= now.getTime();
}

function hasMatchingCalendarLink(row: SalesMeeting) {
  return row.calendar_event_links?.some(link => link.organization_id === STARK_ORG
    && link.entity_type === row.entity_type && link.entity_id === row.entity_id) === true;
}

async function readScheduledMeetings(access: MeetingAccess, now: Date, scope: { type: 'lead' | 'inbound_lead'; ids: string[] } | { type: 'assignee'; id: string }) {
  if (scope.type !== 'assignee' && !scope.ids.length) return [];
  let query = scheduledMeetingQuery(access, now, scope.type !== 'assignee');
  if (scope.type === 'assignee') {
    query = query.eq('owner_user_id', scope.id).in('meeting_metadata->>entity_type', ['lead', 'inbound_lead']);
  } else {
    query = query.eq('calendar_event_links.organization_id', STARK_ORG)
      .eq('calendar_event_links.entity_type', scope.type).in('calendar_event_links.entity_id', scope.ids)
      .eq('meeting_metadata->>entity_type', scope.type).in('meeting_metadata->>entity_id', scope.ids);
  }
  const rows = requireRows<SalesMeeting>(await query.order('starts_at').order('id').limit(MEETING_LIMIT)
    .abortSignal(AbortSignal.timeout(3300)), 'calendar lookup unavailable');
  const visible = rows.filter(row => isScheduledVisible(row, access, now) && (scope.type === 'assignee'
    ? row.owner_user_id === scope.id && ['lead', 'inbound_lead'].includes(row.entity_type) && isGuruRecordId(row.entity_id)
    : row.entity_type === scope.type && scope.ids.includes(row.entity_id) && hasMatchingCalendarLink(row)));
  if (!visible.length && rows.length >= MEETING_LIMIT) throw new Error('calendar candidates could not be verified');
  return visible;
}

const meetingTime = new Intl.DateTimeFormat('en-IN', {
  timeZone: STARK_WORK_TIME_ZONE, weekday: 'long', day: 'numeric', month: 'short', year: 'numeric',
  hour: 'numeric', minute: '2-digit', hour12: true,
});

async function readNextMeeting(access: MeetingAccess, intent: GuruRecordFaqIntent): Promise<GuruRecordFaqAnswer> {
  const {target, meetingSubject} = intent;
  if (!target) return { answer: 'What’s the contact’s full name or phone number, or the salesperson’s full name?', ...MEETING_LINK };
  const now = new Date();
  const empty = { rows: [], bounded: false };
  const [leads, intakes, staff] = await Promise.all([
    meetingSubject === 'assignee' ? empty : readLeadCandidates(access.db, access.userId, access.all, target, true),
    meetingSubject === 'assignee' ? empty : readInboundMeetingCandidates(access, target, now),
    meetingSubject === 'contact' ? empty : readNamedSalesStaff(access, target),
  ]);
  const customers: MeetingSubject[] = [
    ...leads.rows.map((row): MeetingSubject => ({ type:'lead', id:row.id, label:leadName(row) })),
    ...intakes.rows.map((row): MeetingSubject => ({ type:'inbound_lead', id:row.id,
      label:labelText(row.person_name || row.contact_name || row.company_name) || 'Inbound contact' })),
  ];
  if (intakes.bounded) {
    return { answer: 'I couldn’t check all the upcoming inbound meetings. Try the CRM lead ID, or open Customer Meetings.', ...MEETING_LINK };
  }
  if (leads.bounded || staff.bounded || customers.length > 1 || staff.rows.length > 1) {
    return { answer: 'There may be more than one match. For a customer, give the full phone number or CRM lead ID. For staff, give their full name and say “assigned to”.', ...MEETING_LINK };
  }
  if (customers.length && staff.rows.length) {
    return { answer: 'Do you mean the CRM contact, or a customer meeting assigned to the salesperson with that name?', ...MEETING_LINK };
  }
  const member = staff.rows[0];
  const subject: MeetingSubject | undefined = customers[0] ?? (member
    ? { type:'assignee', id:member.user_id, label:labelText(member.profiles?.full_name ?? null) }
    : undefined);
  if (!subject) return {
    answer: meetingSubject === 'assignee'
      ? 'I couldn’t find an accessible sales schedule for that name. Check the salesperson’s full name.'
      : 'I couldn’t find an upcoming customer meeting for that name in the records you can access. Try the full contact name, phone number or CRM lead ID.',
    ...MEETING_LINK,
  };

  const matches = subject.type === 'lead'
    ? (await Promise.all([
      readScheduledMeetings(access, now, { type:'lead', ids:[subject.id] }),
      readMeetingHandoffIds(access, subject.id).then(ids => readScheduledMeetings(access, now, { type:'inbound_lead', ids })),
    ])).flat()
    : await readScheduledMeetings(access, now, subject.type === 'assignee'
      ? { type:'assignee', id:subject.id } : { type:'inbound_lead', ids:[subject.id] });
  const next = matches.sort((a,b) => Date.parse(a.starts_at) - Date.parse(b.starts_at) || a.id.localeCompare(b.id))[0];
  const who = subject.type === 'assignee' ? `assigned to ${subject.label}` : `for ${subject.label}`;
  if (!next) return {
    answer: `I found no upcoming customer meeting ${who} that you can access.`,
    ...MEETING_LINK,
  };
  const link = subject.type === 'lead'
    ? { recordHref:`/leads/${subject.id}#tasks`, recordLinkLabel:'Open Tasks & Meetings' }
    : subject.type === 'inbound_lead'
      ? { recordHref:`/leads/inbound?review=${subject.id}`, recordLinkLabel:'Open inbound inquiry' }
      : MEETING_LINK;
  return { answer:`The next customer meeting ${who} is ${meetingTime.format(new Date(next.starts_at))} IST.`, ...link };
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
    if (!intent.target && intent.kind !== 'next_meeting') return { answer: 'What’s the lead’s name or full phone number?' };
    const all = ws.currentRoles.some(role => broadLeadRoles.has(role));
    const db = await createClient();
    if (intent.kind === 'next_meeting') return await readNextMeeting({ db, userId, all }, intent);
    if (!intent.target) return { answer: 'What’s the lead’s name or full phone number?' };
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
    if (intent.kind === 'next_meeting') return { answer: 'I couldn’t verify the next meeting. Open Customer Meetings to check.', ...MEETING_LINK };
    return { answer: 'The live lookup didn’t finish. Try again or open the record directly.' };
  }
}
