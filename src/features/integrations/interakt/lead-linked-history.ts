import { describeUnavailableInteraktQuotes, reconcileInteraktConversation } from './conversation-reconciliation';
import { starkLeadActivityDisplay } from '@/lib/stark-lead-activity-display';
import type { LinkedLeadNote } from '@/lib/stark-linked-lead-notes';

export const STARK_INBOUND_HISTORY_PROVIDERS = ['interakt', 'indiamart'];
const LINK_LIMIT = 80;
const HISTORY_LIMIT = 500;
const INBOUND_COLUMNS = 'id,source_provider,qualified_lead_id,last_inbound_at,full_phone_number,packaging_type,pouch_type,quantity_text,dimensions_print,delivery_location,industry';
type LinkedIntake = {
  id: string; source_provider: string; qualified_lead_id: string | null;
  last_inbound_at: string | null; full_phone_number: string | null;
  packaging_type: string | null; pouch_type: string | null; quantity_text: string | null;
  dimensions_print: string | null; delivery_location: string | null; industry: string | null;
};
type IntakeHistoryRow = {
  id: string; intake_id: string; provider: string; external_message_id: string;
  event_type: string; direction: string; actor_name?: string | null; message_type?: string | null;
  message_text?: string | null; message_payload?: Record<string, unknown> | null;
  media_url?: string | null; status?: string | null;
  received_at?: string | null; sent_at?: string | null; created_at: string;
};
type LeadCommunication = {
  id: string; channel?: string | null; direction?: string | null; body?: string | null;
  summary?: string | null; subject?: string | null; sent_at?: string | null; created_at: string;
  communication_type?: string | null; status?: string | null; provider_message_id?: string | null;
  metadata?: unknown;
};
type LeadActivity = { id: string; kind: string; message?: string | null; occurred_at?: string | null; created_at: string };
const text = (v: unknown) => typeof v === 'string' ? v : '';
const objects = (v: unknown): Record<string, unknown> => v && typeof v === 'object' ? v as Record<string, unknown> : {};
function attachmentLink(value: unknown) {
  const candidate = text(value).trim();
  if (candidate.startsWith('/') && !candidate.startsWith('//') && !/[\\\u0000-\u001f\u007f]/.test(candidate)) return candidate;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch { return null; }
}
const at = (r: { sent_at?: string | null; received_at?: string | null; created_at: string }) =>
  r.sent_at || r.received_at || r.created_at;
const whatsappIdentity = (intake: string, external: string) =>
  intake && external ? JSON.stringify([intake, external]) : '';

export function buildLinkedLeadHistory(communications: LeadCommunication[], activities: LeadActivity[], rows: IntakeHistoryRow[], intakes: LinkedIntake[]) {
  const { messages, unresolvedQuotes, customerQuotes } = reconcileInteraktConversation(rows,
    new Map(intakes.map(r => [r.id, r.full_phone_number ?? ''])));
  const importedIds = new Set(messages.filter(r => r.provider === 'interakt')
    .map(r => whatsappIdentity(r.intake_id, r.external_message_id)));
  const mirrored = new Map(communications.flatMap(c => {
    const key = whatsappIdentity(text(objects(c.metadata).intake_id), text(c.provider_message_id));
    return c.channel === 'whatsapp' && key && importedIds.has(key) ? [[key, c] as const] : [];
  }));
  const items = communications.filter(c => mirrored.get(whatsappIdentity(
    text(objects(c.metadata).intake_id),text(c.provider_message_id)))?.id !== c.id)
    .map(c => {
      const m = objects(c.metadata);
      return { id: 'comm-' + c.id, channel: (c.channel || 'system').toLowerCase(),
        direction: (c.direction || 'internal').toLowerCase(), ...starkLeadActivityDisplay(c),
        occurredAt: at(c), actorName: null as string | null, status: c.status || null,
        attachmentName: text(m.attachment_name) || text(m.file_name) || null,
        attachmentUrl: attachmentLink(m.attachment_url) || attachmentLink(m.preview_url),
        messageType: text(m.attachment_mime_type) || c.communication_type || null };
    });
  const notes: LinkedLeadNote[] = [];
  for (const r of messages) {
    const payload = objects(r.message_payload);
    if (r.event_type === 'internal_note') {
      const { body } = starkLeadActivityDisplay({ body:r.message_text, direction:'internal' });
      if (body.trim()) notes.push({ id:'imported-note-' + r.id, message:body, occurred_at:at(r),
        actor_user_id:text(payload.actor_user_id) || null });
      continue;
    }
    const internal = r.direction === 'system' || r.direction === 'internal';
    const channel = internal ? (r.event_type === 'call_logged' ? 'call' : 'system')
      : r.provider === 'interakt' ? 'whatsapp' : 'system';
    const direction = internal ? 'internal' : r.direction.toLowerCase();
    const native = mirrored.get(whatsappIdentity(r.intake_id, r.external_message_id));
    const nativeMeta = objects(native?.metadata);
    const attachmentUrl = attachmentLink(r.media_url) || attachmentLink(nativeMeta.attachment_url);
    items.push({ id:'inbound-' + r.id, channel, direction,
      ...(internal ? starkLeadActivityDisplay({ body:r.message_text, channel, direction })
        : { body:r.message_text || r.message_type || 'Customer activity', subject:r.provider === 'indiamart' ? 'IndiaMART' : null }),
      occurredAt:at(r), actorName:r.actor_name || null, status:r.status || null, attachmentUrl,
      attachmentName: attachmentUrl ? text(payload.attachment_name) || text(nativeMeta.attachment_name) || text(payload.file_name) || (r.message_type || 'Inbound') + ' attachment' : null,
      messageType:text(payload.attachment_mime_type) || text(nativeMeta.attachment_mime_type) || r.message_type || null });
  }
  // Native CRM calls and meetings are stored separately from communications.
  for (const r of activities) {
    if (!/^(?:call(?:_|$)|meeting(?:_|$)|follow_up_)/.test(r.kind) || !r.message?.trim()) continue;
    const channel = r.kind.startsWith('call') ? 'call' : 'system';
    items.push({ id:'activity-' + r.id, channel, direction:'internal',
      ...starkLeadActivityDisplay({ body:r.message, channel,direction:'internal' }),
      occurredAt:r.occurred_at || r.created_at, actorName:null,status:null,
      attachmentName:null,attachmentUrl:null,messageType:channel === 'call' ? 'Call' : r.kind.startsWith('meeting') ? 'Meeting' : 'Follow-up' });
  }
  return {
    items: items.sort((a,b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt)),
    notes,
    quoteGap: describeUnavailableInteraktQuotes(unresolvedQuotes, customerQuotes),
  };
}

export async function getStarkLinkedLeadHistory(db: any, org: string, leadId: string, communications: LeadCommunication[], activities: LeadActivity[]) {
  let intake: LinkedIntake | undefined;
  let replyIntake: LinkedIntake | undefined;
  let intakes: LinkedIntake[] = [];
  let messages: IntakeHistoryRow[] = [];
  let partial = false;
  if (db) {
    const [direct, links, reply] = await Promise.all([
      db.from('lead_intake_staging').select(INBOUND_COLUMNS).eq('organization_id',org)
        .eq('qualified_lead_id',leadId).in('source_provider',STARK_INBOUND_HISTORY_PROVIDERS)
        .order('last_inbound_at',{ascending:false}).order('id',{ascending:true}).limit(LINK_LIMIT + 1),
      db.from('lead_intake_inquiries').select('intake_id').eq('organization_id',org)
        .eq('qualified_lead_id',leadId).in('provider',STARK_INBOUND_HISTORY_PROVIDERS)
        .order('last_activity_at',{ascending:false}).limit(LINK_LIMIT + 1),
      db.from('lead_intake_staging').select('id,last_inbound_at').eq('organization_id',org)
        .eq('qualified_lead_id',leadId).eq('source_provider','interakt')
        .order('last_inbound_at',{ascending:false}).order('id',{ascending:true}).limit(1),
    ]);
    intakes = (direct.data ?? []).slice(0, LINK_LIMIT);
    intake = intakes[0];
    // Only a linked Interakt thread can establish a WhatsApp reply window.
    replyIntake = reply.error ? undefined : reply.data?.[0];
    partial = Boolean(direct.error || links.error || reply.error || (direct.data?.length ?? 0) > LINK_LIMIT || (links.data?.length ?? 0) > LINK_LIMIT);
    const directIds = new Set(intakes.map(r => r.id));
    const fallbackIds: string[] = [...new Set<string>((links.data ?? []).slice(0, LINK_LIMIT)
      .map((r: { intake_id: string }) => r.intake_id))].filter(id => !directIds.has(id));
    if (fallbackIds.length) {
      const [legacy, conflicting] = await Promise.all([
        db.from('lead_intake_staging').select(INBOUND_COLUMNS).eq('organization_id',org)
          .in('id',fallbackIds).in('source_provider',STARK_INBOUND_HISTORY_PROVIDERS)
          .is('qualified_lead_id',null),
        db.from('lead_intake_inquiries').select('intake_id').eq('organization_id',org)
          .in('intake_id',fallbackIds).not('qualified_lead_id','is',null).neq('qualified_lead_id',leadId)
          .limit(1000),
      ]);
      if (legacy.error || conflicting.error || (conflicting.data?.length ?? 0) >= 1000) partial = true;
      else {
        const conflicts = new Set((conflicting.data ?? []).map((r: { intake_id: string }) => r.intake_id));
        const eligible = (legacy.data ?? []).filter((r: LinkedIntake) => !conflicts.has(r.id));
        partial ||= eligible.length < fallbackIds.length;
        intakes.push(...eligible);
      }
    }
    if (intakes.length) {
      const linkedIds = intakes.map(r => r.id);
      const read = () => db.from('lead_intake_messages')
        .select('id,intake_id,provider,external_message_id,event_type,direction,actor_name,message_type,message_text,message_payload,media_url,status,received_at,sent_at,created_at')
        .eq('organization_id',org).in('intake_id',linkedIds).in('provider',STARK_INBOUND_HISTORY_PROVIDERS)
        .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(HISTORY_LIMIT + 1);
      const [result, notes] = await Promise.all([
        read().neq('event_type','internal_note'),
        read().eq('event_type','internal_note'),
      ]);
      messages = [...(result.data ?? []).slice(0,HISTORY_LIMIT), ...(notes.data ?? []).slice(0,HISTORY_LIMIT)];
      partial ||= Boolean(result.error || notes.error || (result.data?.length ?? 0) > HISTORY_LIMIT || (notes.data?.length ?? 0) > HISTORY_LIMIT);
    }
  }
  const history = buildLinkedLeadHistory(communications,activities,messages,intakes);
  const t = replyIntake?.last_inbound_at ? Date.parse(replyIntake.last_inbound_at) : NaN;
  const age = Date.now() - t;
  return { items:history.items, linkedNotes:history.notes, linkedInterakt:Boolean(replyIntake),
    whatsappReplyWindowOpen:Number.isFinite(age) && age >= 0 && age <= 24 * 60 * 60 * 1000,
    intake, whatsappHistoryNotice:[history.quoteGap,partial && 'Some linked inbound history could not be shown.'].filter(Boolean).join(' ') || null };
}
