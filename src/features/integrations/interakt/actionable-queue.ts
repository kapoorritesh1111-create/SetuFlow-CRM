/** S52-PBI-020 — fail-closed, read-only classification from conversation evidence. */
export type InboundActionQueue = 'reply_now' | 'waiting' | 'follow_up' | 'review' | 'linked_converted' | 'excluded';
export type InboundActionReason =
  | 'customer_waiting_open_window' | 'customer_waiting_closed_window' | 'marketplace_enquiry'
  | 'human_reply_already_sent' | 'workflow_or_automation_only' | 'no_customer_message'
  | 'follow_up_scheduled' | 'follow_up_due' | 'manual_review' | 'manual_review_evidence_missing'
  | 'conversation_evidence_incomplete' | 'unknown_message_evidence' | 'unknown_intake_state'
  | 'outbound_provenance_unknown' | 'chronology_uncertain' | 'follow_up_evidence_missing'
  | 'browsing_only' | 'suppressed' | 'bad_inquiry' | 'duplicate' | 'converted_or_linked'
  | 'inactive_inquiry' | 'outside_organization';

export type InboundActionIntake = {
  id: string;
  organization_id: string;
  intake_status?: string | null;
  qualified_lead_id?: string | null;
  bad_inquiry_at?: string | null;
  sales_queue_suppressed?: boolean | null;
  sales_queue_suppressed_reason?: string | null;
  browsing_only?: boolean | null;
  /** Legacy compatibility only; never read by the classifier. */
  needs_reply?: boolean | null;
};

type VerifiedMessageKind = 'customer_request' | 'workflow_only' | 'browsing' | 'human_reply' | 'automation' | 'ambiguous';
export type InboundActionMessage = {
  id: string;
  organization_id: string;
  intake_id: string;
  provider?: string | null;
  event_type?: string | null;
  direction?: string | null;
  actor_type?: string | null;
  message_type?: string | null;
  status?: string | null;
  received_at?: string | null;
  sent_at?: string | null;
  updated_at?: string | null;
  external_message_id?: string | null;
  callback_data?: unknown;
  /**
   * Optional checked evidence from an authoritative workflow (e.g. same-message
   * workflow-answer match, or provider-recorded human sender). Do not derive it
   * from guessed content, actor name, or legacy needs_reply.
   */
  verifiedKind?: VerifiedMessageKind | null;
};

export type InboundActionInput = {
  nowUtc: string;
  organizationId: string;
  intake: InboundActionIntake;
  messages: readonly InboundActionMessage[];
  /** Complete relevant history through now; a capped display transcript is partial. */
  coverage: 'complete' | 'partial' | 'unavailable';
  manualReview?: { active: boolean; reason?: string | null; markedAt?: string | null } | null;
  followUp?: { status?: string | null; scheduled_at?: string | null } | null;
};

export type InboundActionResult = {
  queue: InboundActionQueue;
  reason: InboundActionReason;
  /** False also covers unknown/incomplete provider evidence; not permission to send. */
  whatsappReplyWindowOpen: boolean;
  latestCustomerMessageAt: string | null;
  latestHumanReplyAt: string | null;
  followUpDue: boolean;
};

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const CONFIRMED_SEND_STATUS = new Set(['sent', 'delivered', 'read']);
const OPERATOR_API_EVENTS = new Set(['message_api_send_requested', 'message_api_sent', 'message_api_delivered', 'message_api_read']);
const CUSTOMER_MEDIA_TYPES = new Set(['text', 'image', 'document', 'audio', 'video', 'voice', 'voice_note']);
const WORKFLOW_MESSAGE_TYPES = new Set(['interactive', 'interactivebuttonreply', 'interactivelistreply', 'interactiveflowreply', 'workflowprompt']);
const WORKFLOW_EVENTS = new Set(['workflow_prompt', 'workflow_response', 'workflow_answer', 'workflow_answer_received']);
const ACTIVE_INTAKE = new Set(['new', 'needs_info', 'ready_to_qualify', 'reviewing', 'contacted', 'open']);
const FOLLOW_UP_OPEN = new Set(['scheduled', 'pending', 'open']);
const FOLLOW_UP_CLOSED = new Set(['done', 'completed', 'cancelled', 'canceled', 'transferred']);

function key(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase().replace(/[\s-]+/g, '_') : '';
}
function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
function date(value: unknown): number | null {
  const timestamp = text(value);
  if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp)) return null;
  const parsed = Date.parse(timestamp);
  return Number.isFinite(parsed) ? parsed : null;
}
function iso(value: number | null) { return value === null ? null : new Date(value).toISOString(); }

function setuOperatorCallbackActor(row: InboundActionMessage): string | null {
  let value = row.callback_data;
  if (typeof value === 'string') {
    if (value.length > 8192) return null;
    try { value = JSON.parse(value); } catch { return null; }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const callback = value as Record<string, unknown>;
  return ['setu_flow_inbound_sales', 'setu_flow_lead_detail'].includes(text(callback.source))
    && text(callback.intake_id) === row.intake_id ? (text(callback.actor_user_id) || null) : null;
}

/** Positive application callback evidence; never infer the sender from today's owner or provider status alone. */
export function recordedInboundOperatorReply(row: InboundActionMessage): { userId: string; at: string; messageId: string } | null {
  const userId = setuOperatorCallbackActor(row);
  const at = date(row.sent_at);
  const messageId = text(row.external_message_id);
  if (!userId || at === null || !messageId || key(row.provider) !== 'interakt' || key(row.direction) !== 'outbound'
    || key(row.actor_type) !== 'agent' || !OPERATOR_API_EVENTS.has(key(row.event_type)) || !CONFIRMED_SEND_STATUS.has(key(row.status))) return null;
  return { userId, at: new Date(at).toISOString(), messageId };
}

type Fact = {
  kind: 'customer' | 'human_outbound' | 'automation' | 'unknown_customer' | 'unknown_outbound' | 'ignored';
  at: number | null;
  opensWhatsAppWindow: boolean;
  customerChannel?: 'whatsapp' | 'marketplace';
};

function fact(row: InboundActionMessage): Fact {
  const provider = key(row.provider);
  const event = key(row.event_type);
  const direction = key(row.direction);
  const actor = key(row.actor_type);
  const media = key(row.message_type);
  const status = key(row.status);
  const incoming = direction === 'inbound';
  const outgoing = direction === 'outbound';
  const at = date(incoming ? row.received_at : row.sent_at);
  const ignored = { kind: 'ignored', at, opensWhatsAppWindow: false } as const;
  if ((!incoming && !outgoing) || ['failed', 'error', 'cancelled', 'queued', 'draft'].includes(status)) return ignored;

  // A real inbound customer WhatsApp event can open the service window even
  // if it is a button/flow response that does not itself require a human reply.
  const whatsAppReceipt = incoming && provider === 'interakt' && event === 'message_received'
    && actor === 'customer' && status === 'received' && Boolean(text(row.external_message_id));
  const marketplaceReceipt = incoming && provider === 'indiamart' && event === 'indiamart_enquiry'
    && actor === 'customer' && status === 'received';
  if (actor === 'bot' || WORKFLOW_EVENTS.has(event)
      || row.verifiedKind === 'automation' || row.verifiedKind === 'workflow_only' || row.verifiedKind === 'browsing'
      || (whatsAppReceipt && WORKFLOW_MESSAGE_TYPES.has(media) && row.verifiedKind !== 'customer_request')) {
    return { kind: 'automation', at, opensWhatsAppWindow: whatsAppReceipt };
  }
  if (incoming) {
    if (marketplaceReceipt) return { kind: 'customer', at, opensWhatsAppWindow: false, customerChannel: 'marketplace' };
    if (whatsAppReceipt && row.verifiedKind !== 'ambiguous'
      && (row.verifiedKind === 'customer_request' || CUSTOMER_MEDIA_TYPES.has(media))) {
      return { kind: 'customer', at, opensWhatsAppWindow: true, customerChannel: 'whatsapp' };
    }
    return { kind: 'unknown_customer', at, opensWhatsAppWindow: whatsAppReceipt };
  }
  if (actor === 'agent' && provider === 'interakt' && event !== 'interakt_manual_outbound_gap'
    && CONFIRMED_SEND_STATUS.has(status) && Boolean(text(row.external_message_id))
    && (row.verifiedKind === 'human_reply' || (OPERATOR_API_EVENTS.has(event) && Boolean(setuOperatorCallbackActor(row))))) {
    return { kind: 'human_outbound', at, opensWhatsAppWindow: false };
  }
  return { kind: 'unknown_outbound', at, opensWhatsAppWindow: false };
}

/** Only genuine customer WhatsApp messages with a recorded receipt and provider ID. */
export function recordedCustomerWhatsAppMessage(row: InboundActionMessage): { at: string; messageId: string } | null {
  const event = fact(row);
  return event.kind === 'customer' && event.customerChannel === 'whatsapp' && event.at !== null
    ? { at: new Date(event.at).toISOString(), messageId: text(row.external_message_id) }
    : null;
}

function latestFacts(messages: readonly InboundActionMessage[], organizationId: string, intakeId: string): { facts: Fact[]; conflicting: boolean } {
  const byId = new Map<string, { fact: Fact; revision: number; conflicting: boolean }>();
  for (const message of messages) {
    if (message.organization_id !== organizationId || message.intake_id !== intakeId) continue;
    const id = text(message.external_message_id)
      ? `${key(message.provider)}:provider-id:${text(message.external_message_id)}`
      : `internal-id:${text(message.id)}`;
    const revision = date(message.updated_at) ?? -Infinity;
    const existing = byId.get(id);
    if (existing && revision < existing.revision) continue;
    const next = fact(message);
    if (!existing || revision > existing.revision) byId.set(id, { fact: next, revision, conflicting: false });
    else if (JSON.stringify(existing.fact) !== JSON.stringify(next)) existing.conflicting = true;
  }
  return { facts: [...byId.values()].map(value => value.fact), conflicting: [...byId.values()].some(value => value.conflicting) };
}

export function classifyInboundAction(input: InboundActionInput): InboundActionResult {
  const now = date(input.nowUtc);
  if (now === null) throw new Error('Inbound action classification requires a valid as-of timestamp.');
  let latestCustomer: number | null = null;
  let latestHuman: number | null = null;
  let latestWindow: number | null = null;
  let lastCustomerChannel: Fact['customerChannel'];
  let followUpDue = false;
  const result = (queue: InboundActionQueue, reason: InboundActionReason): InboundActionResult => ({
    queue, reason,
    whatsappReplyWindowOpen: queue !== 'excluded' && queue !== 'linked_converted'
      && input.coverage === 'complete' && latestWindow !== null && now >= latestWindow && now - latestWindow < ONE_DAY_MS,
    latestCustomerMessageAt: iso(latestCustomer),
    latestHumanReplyAt: iso(latestHuman),
    followUpDue,
  });

  const intake = input.intake;
  if (!input.organizationId || intake.organization_id !== input.organizationId || !text(intake.id)) {
    return result('excluded', 'outside_organization');
  }
  const intakeStatus = key(intake.intake_status);
  const suppressionReason = key(intake.sales_queue_suppressed_reason);
  if (intakeStatus === 'duplicate' || (intake.sales_queue_suppressed && suppressionReason === 'indiamart_same_buyer_event_grouped')) {
    return result('excluded', 'duplicate');
  }
  if (text(intake.qualified_lead_id) || ['qualified', 'converted', 'existing_customer'].includes(intakeStatus)
      || (intake.sales_queue_suppressed && suppressionReason === 'indiamart_same_buyer_session_converted')) {
    return result('linked_converted', 'converted_or_linked');
  }
  if (text(intake.bad_inquiry_at)) return result('excluded', 'bad_inquiry');
  if (['not_relevant', 'ignored', 'archived', 'closed'].includes(intakeStatus)) return result('excluded', 'inactive_inquiry');
  if (intake.sales_queue_suppressed === true) {
    return result('excluded', suppressionReason === 'just_browsing_waiting_for_requirements' ? 'browsing_only' : 'suppressed');
  }

  if (!ACTIVE_INTAKE.has(intakeStatus)) return result('review', 'unknown_intake_state');
  if (input.manualReview?.active) {
    const reviewed = date(input.manualReview.markedAt);
    return result('review', text(input.manualReview.reason) && reviewed !== null && reviewed <= now ? 'manual_review' : 'manual_review_evidence_missing');
  }
  const { facts, conflicting } = latestFacts(input.messages, input.organizationId, intake.id);
  if (input.coverage !== 'complete') return result('review', 'conversation_evidence_incomplete');
  if (conflicting) return result('review', 'chronology_uncertain');
  let automation = false;
  let customerUncertainty: number | null = null;
  let outboundUncertainty: number | null = null;
  let undatedCustomer = false;
  let undatedHumanOrOutbound = false;
  for (const message of facts) {
    const at = message.at;
    if (message.kind === 'ignored' || (at !== null && at > now)) continue;
    if (message.opensWhatsAppWindow && at !== null && (latestWindow === null || at > latestWindow)) latestWindow = at;
    switch (message.kind) {
      case 'automation':
        automation = true;
        break;
      case 'customer':
        if (at === null) undatedCustomer = true;
        if (at !== null && (latestCustomer === null || at > latestCustomer)) {
          latestCustomer = at;
          lastCustomerChannel = message.customerChannel;
        } else if (at !== null && at === latestCustomer && message.customerChannel !== lastCustomerChannel) {
          // Do not guess which transport needs an answer if both are tied.
          customerUncertainty = at;
        }
        break;
      case 'human_outbound':
        if (at === null) undatedHumanOrOutbound = true;
        if (at !== null && (latestHuman === null || at > latestHuman)) latestHuman = at;
        break;
      case 'unknown_customer':
        if (at === null) undatedCustomer = true;
        else if (customerUncertainty === null || at > customerUncertainty) customerUncertainty = at;
        break;
      case 'unknown_outbound':
        if (at === null) undatedHumanOrOutbound = true;
        else if (outboundUncertainty === null || at > outboundUncertainty) outboundUncertainty = at;
        break;
    }
  }

  const followUpStatus = key(input.followUp?.status);
  const followUpAt = date(input.followUp?.scheduled_at);
  const followUpOpen = FOLLOW_UP_OPEN.has(followUpStatus);
  followUpDue = followUpOpen && followUpAt !== null && followUpAt <= now;
  if ((followUpOpen && followUpAt === null) || (input.followUp && !followUpOpen && !FOLLOW_UP_CLOSED.has(followUpStatus))) {
    return result('review', 'follow_up_evidence_missing');
  }

  if (undatedCustomer || (customerUncertainty !== null &&
    (latestCustomer === null || customerUncertainty >= latestCustomer) &&
    (latestHuman === null || customerUncertainty >= latestHuman))) {
    return result('review', 'unknown_message_evidence');
  }
  if (latestCustomer !== null && latestCustomer === latestHuman) return result('review', 'chronology_uncertain');
  if (latestCustomer !== null && (latestHuman === null || latestCustomer > latestHuman)) {
    if (undatedHumanOrOutbound || (outboundUncertainty !== null && outboundUncertainty >= latestCustomer)) {
      return result('review', 'outbound_provenance_unknown');
    }
    if (intake.browsing_only === true) {
      // browsing_only can be sticky for a contact that later re-engaged. Without
      // a dated browsing disposition, route contrary meaningful evidence to Review.
      return result('review', 'browsing_only');
    }
    if (lastCustomerChannel === 'marketplace') return result('follow_up', 'marketplace_enquiry');
    if (latestWindow !== null && now - latestWindow < ONE_DAY_MS) return result('reply_now', 'customer_waiting_open_window');
    return result('follow_up', 'customer_waiting_closed_window');
  }

  if (followUpOpen) return result('follow_up', followUpDue ? 'follow_up_due' : 'follow_up_scheduled');
  // A legacy browsing flag without a recorded suppression never adds a new reply.
  if (intake.browsing_only === true) return result('waiting', 'browsing_only');
  if (latestHuman !== null) return result('waiting', 'human_reply_already_sent');
  if (outboundUncertainty !== null || undatedHumanOrOutbound) return result('review', 'outbound_provenance_unknown');
  return result('waiting', automation ? 'workflow_or_automation_only' : 'no_customer_message');
}
