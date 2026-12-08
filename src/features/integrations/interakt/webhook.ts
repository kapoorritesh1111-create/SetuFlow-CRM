import { isInboundSupportAssignee } from '@/features/integrations/interakt/inbound-owner-policy';
import 'server-only';

import crypto from 'crypto';

import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { dispatchLeadNotification } from '@/lib/notifications/lead-notification-routing';
import { analyzeInteraktCustomerImage, extractExplicitCompanyFromText, normalizeWorkflowCompanyAnswer } from '@/features/integrations/interakt/intelligence';
import type { InteraktCompanyIntelligence } from '@/features/integrations/interakt/intelligence';
import type { InteraktWebhookPayload } from '@/features/integrations/interakt/types';
import { INTERAKT_CONTEXT_GAP, interaktReferenceIsFromCustomer, readInteraktReplyReference } from './conversation-reconciliation';

import { saveInteraktOutboundEvidence } from './outbound-message-evidence';

const STARK_PACKMATE_ORG_ID = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const SOURCE_PROVIDER = 'interakt';

function clean(value: unknown) { const text = String(value ?? '').trim(); return text || null; }
function iso(value: unknown) { const text = clean(value); if (!text) return null; const date = new Date(text); return Number.isNaN(date.getTime()) ? null : date.toISOString(); }
function normalizePhone(value: unknown) { const raw = clean(value); if (!raw) return null; return `+${raw.replace(/[^0-9]/g, '')}`; }
function safeObject(value: unknown): Record<string, unknown> { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; }

function recursiveFindString(value: unknown, keys: string[]): string | null {
  if (!value || typeof value !== 'object') return null;
  if (Array.isArray(value)) { for (const item of value) { const found = recursiveFindString(item, keys); if (found) return found; } return null; }
  const row = value as Record<string, unknown>;
  for (const key of keys) { const candidate = clean(row[key]); if (candidate) return candidate; }
  for (const candidate of Object.values(row)) { const found = recursiveFindString(candidate, keys); if (found) return found; }
  return null;
}

function findSocialUrl(value: unknown): string | null {
  if (typeof value === 'string') { const match = value.match(/https?:\/\/[^\s"']+/i); if (match && /(instagram\.com|facebook\.com|fb\.me)/i.test(match[0])) return match[0].replace(/[)\],.]+$/, ''); return null; }
  if (!value || typeof value !== 'object') return null;
  const values = Array.isArray(value) ? value : Object.values(value as Record<string, unknown>);
  for (const item of values) { const found = findSocialUrl(item); if (found) return found; }
  return null;
}

function attributionFromPayload(payload: Record<string, unknown>) {
  const serialized = JSON.stringify(payload).toLowerCase();
  const adUrl = findSocialUrl(payload);
  const hasCtwa = serialized.includes('ctwa') || serialized.includes('click-to-whatsapp') || serialized.includes('click to whatsapp') || Boolean(adUrl);
  const platform = adUrl?.includes('instagram.com') || serialized.includes('instagram') ? 'instagram' : adUrl?.includes('facebook.com') || serialized.includes('facebook') ? 'facebook' : null;
  return {
    channel_source: 'whatsapp',
    acquisition_type: hasCtwa ? 'ctwa' : 'organic',
    ad_network: hasCtwa ? 'meta' : null,
    ad_platform: platform,
    ad_url: adUrl,
    meta_campaign_id: recursiveFindString(payload, ['campaign_id', 'campaignId', 'meta_campaign_id']),
    meta_adset_id: recursiveFindString(payload, ['adset_id', 'ad_set_id', 'adsetId', 'meta_adset_id']),
    meta_ad_id: recursiveFindString(payload, ['ad_id', 'adId', 'meta_ad_id']),
  };
}

function mergeAttribution(intake: any, incoming: ReturnType<typeof attributionFromPayload>) {
  const currentIsCtwa = String(intake.acquisition_type ?? '').toLowerCase() === 'ctwa';
  const nextIsCtwa = incoming.acquisition_type === 'ctwa';
  return {
    channel_source: incoming.channel_source || intake.channel_source || 'whatsapp',
    acquisition_type: currentIsCtwa && !nextIsCtwa ? 'ctwa' : incoming.acquisition_type || intake.acquisition_type || 'organic',
    ad_network: currentIsCtwa && !nextIsCtwa ? intake.ad_network || 'meta' : incoming.ad_network ?? intake.ad_network ?? null,
    ad_platform: incoming.ad_platform ?? intake.ad_platform ?? null,
    ad_url: incoming.ad_url ?? intake.ad_url ?? null,
    meta_campaign_id: incoming.meta_campaign_id ?? intake.meta_campaign_id ?? null,
    meta_adset_id: incoming.meta_adset_id ?? intake.meta_adset_id ?? null,
    meta_ad_id: incoming.meta_ad_id ?? intake.meta_ad_id ?? null,
  };
}

function isBrandQuestion(question: string) {
  const q = question.toLowerCase();
  return /brand\s*name|what(?:'s| is)?\s+your\s+brand|your\s+brand\b/.test(q);
}

function qualificationPatchFromAnswer(question: string, answer: string) {
  const q = question.toLowerCase().replace(/[*_]/g, ' ').replace(/\s+/g, ' ').trim();
  const questionLike = question.includes('?')
    || /^(?:what|which|select|choose|enter|provide|share|tell|please\s+(?:select|choose|enter|provide|share)|how\s+(?:many|much)|where|when)\b/.test(q)
    || (q.length <= 80 && /^(?:quantity|moq|industry|pouch type|packaging type|delivery location|timeline|size|dimensions?)\b/.test(q));
  if (!questionLike) return {};
  if (/packaging type|packaging category/.test(q)) return { packaging_type: answer };
  if (/what type of pouch|pouch type/.test(q)) return { pouch_type: answer };
  if (/quantity|moq/.test(q)) return { quantity_text: answer };
  if (/dimension|size|print|printing|finish|colour|color/.test(q)) return { dimensions_print: answer };
  if (/deliver|destination|location|city|country|ship/.test(q)) return { delivery_location: answer };
  if (/timeline|when.*need|required by|delivery date|buying/.test(q)) return { buying_timeline: answer };
  if (/industry|business type|segment/.test(q)) return { industry: answer };
  return {};
}

function identityQuestion(question: string) {
  const q = question.toLowerCase();
  if (/company|business name|organisation|organization/.test(q)) return 'company' as const;
  if (isBrandQuestion(question)) return 'brand' as const;
  return null;
}

function visibleMessageText(textValue: unknown) {
  const text = String(textValue ?? '').trim();
  if (!text.startsWith('{')) return text;
  try {
    const parsed = JSON.parse(text) as Record<string, any>;
    return String(parsed?.list_reply?.title ?? parsed?.button_reply?.title ?? '').trim();
  } catch {
    return text;
  }
}

function quantityFromMessage(textValue: unknown) {
  const text = visibleMessageText(textValue);
  if (!text) return null;
  const withUnits = text.match(/\b(\d[\d,.]*(?:\s*(?:-|to)\s*\d[\d,.]*)?\s*(?:pcs?|pieces?|units?|pouches?|bags?|kg|kgs|mt|tons?))\b/i);
  if (withUnits?.[1]) return withUnits[1].trim();
  const bareRange = text.match(/^\s*(\d{3,}[\d,.]*\s*(?:-|to)\s*\d{3,}[\d,.]*)\s*$/i);
  return bareRange?.[1]?.trim() ?? null;
}

function packagingTypeFromMessage(textValue: unknown) {
  const text = visibleMessageText(textValue).replace(/\s+/g, ' ').trim().toLowerCase();
  if (!text) return null;
  if (/\bstand\s*[- ]?up\s+pouch(?:es)?\b/.test(text)) return 'Pouches';
  if (/\b(?:3|three)\s*[- ]?side\s*seal\b/.test(text)) return 'Pouches';
  if (/\bpouch(?:es)?\b/.test(text)) return 'Pouches';
  if (/\blaminate(?:s)?\b/.test(text)) return 'Laminates';
  if (/\bshrink\s+sleeve(?:s)?\b/.test(text)) return 'Shrink Sleeves';
  if (/\bpackaging\b/.test(text)) return 'Custom packaging';
  return null;
}

function industryFromMessage(textValue: unknown) {
  const text = visibleMessageText(textValue).replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const normalized = text.toLowerCase().replace(/&/g, 'and');
  const known = new Map<string, string>([
    ['food and beverage', 'Food and Beverage'],
    ['health / supplements', 'Health / supplements'],
    ['health and supplements', 'Health / supplements'],
    ['supplements', 'Health / supplements'],
    ['pharma', 'Pharma'],
    ['pharmaceutical', 'Pharma'],
    ['cosmetics', 'Cosmetics / Beauty'],
    ['beauty', 'Cosmetics / Beauty'],
    ['personal care', 'Personal Care'],
    ['pet food', 'Pet Food'],
    ['spices', 'Spices'],
    ['snacks', 'Snacks'],
    ['tea and coffee', 'Tea & Coffee'],
    ['dry fruits', 'Dry Fruits'],
    ['confectionery', 'Confectionery'],
    ['frozen food', 'Frozen Food'],
    ['dairy', 'Dairy'],
  ]);
  const exact = known.get(normalized);
  if (exact) return exact;
  if (/\b(?:makhana|snack|snacks|food|foods|beverage|spice|spices|tea|coffee|dry fruit|dry fruits|confectionery)\b/.test(normalized)) return 'Food and Beverage';
  if (/\b(?:supplement|supplements|protein|nutraceutical)\b/.test(normalized)) return 'Health / supplements';
  if (/\b(?:cosmetic|cosmetics|beauty)\b/.test(normalized)) return 'Cosmetics / Beauty';
  return null;
}

function assigneeFromTraits(traits: Record<string, unknown>) {
  const assignee = safeObject(traits.chat_assignee);
  return [clean(assignee.first_name), clean(assignee.last_name)].filter(Boolean).join(' ').trim() || clean(assignee.email);
}

async function initialSetuOwnerFromInterakt(db: any, assigneeName: string | null | undefined) {
  const normalized = String(clean(assigneeName) ?? '').toLowerCase().replace(/\s+/g, ' ');
  if (!normalized) return null;

  const { data: members, error } = await db
    .from('organization_members')
    .select('user_id,is_internal_support,profiles!inner(id,email,full_name),user_roles!inner(roles!inner(name,organization_id))')
    .eq('organization_id', STARK_PACKMATE_ORG_ID)
    .eq('is_active', true);

  if (error) throw new Error(`Unable to resolve Interakt assignee: ${String(error.message ?? 'unknown database error')}`);

  for (const member of members ?? []) {
    const profile = Array.isArray(member.profiles) ? member.profiles[0] : member.profiles;
    const roles = Array.isArray(member.user_roles) ? member.user_roles : [];
    const eligible = roles.some((link: any) => {
      const role = Array.isArray(link.roles) ? link.roles[0] : link.roles;
      return ['sales', 'field_sales'].includes(String(clean(role?.name) ?? '').toLowerCase())
        && (!role?.organization_id || role.organization_id === STARK_PACKMATE_ORG_ID);
    });
    if (!eligible || isInboundSupportAssignee({ internalSupport: member.is_internal_support, email: profile?.email, name: profile?.full_name })) continue;

    const fullName = String(clean(profile?.full_name) ?? '').toLowerCase().replace(/\s+/g, ' ');
    const email = String(clean(profile?.email) ?? '').toLowerCase();
    const matches =
      normalized === email ||
      (Boolean(fullName) && (normalized === fullName || normalized.startsWith(`${fullName} `))) ||
      (normalized === 'simran simran' && email === 'cse@starkpackmate.com') ||
      (normalized === 'anita singh' && email === 'anita.singh@starkpackmate.com');

    if (matches) {
      return {
        userId: member.user_id,
        email,
        displayName: clean(profile?.full_name) || email,
      };
    }
  }

  return null;
}

function evidenceEntry(intelligence: InteraktCompanyIntelligence, input: { messageId?: string | null; mediaUrl?: string | null; question?: string | null; at?: string | null }) {
  return { source: intelligence.source, company_name: intelligence.companyName, brand_name: intelligence.brandName, confidence: intelligence.confidence, evidence: intelligence.evidence, model: intelligence.model, message_id: input.messageId ?? null, media_url: input.mediaUrl ?? null, question: input.question ?? null, observed_at: input.at ?? new Date().toISOString() };
}
function evidenceFingerprint(value: unknown) {
  const entry = safeObject(value);
  return [entry.source, entry.company_name, entry.brand_name, entry.evidence, entry.message_id, entry.media_url, entry.question, entry.observed_at].map((part) => String(part ?? '')).join('|');
}
function mergeEvidence(existing: unknown, next: Record<string, unknown>) {
  const current = safeObject(existing);
  const nextKey = evidenceFingerprint(next);
  const history = (Array.isArray(current.history) ? current.history : []).filter((entry) => evidenceFingerprint(entry) !== nextKey).slice(-19);
  return { latest: next, history: [...history, next] };
}


// Supabase builders resolve to { data, error }; awaiting them without inspecting
// error can acknowledge a webhook whose mandatory writes were silently rejected.
async function requiredWrite(promise: PromiseLike<{ error?: { message?: string; code?: string } | null }>, operation: string) {
  const result = await promise;
  if (result.error) throw new Error(`Interakt ${operation} failed: ${String(result.error.message ?? result.error.code ?? 'database error')}`);
  return result;
}

async function findOrCreateIntake(db: any, input: { customerId?: string | null; phone?: string | null; name?: string | null; email?: string | null; sourcePayload?: Record<string, unknown> }) {
  let row: any = null;
  if (input.customerId) { const result = await db.from('lead_intake_staging').select('*').eq('organization_id', STARK_PACKMATE_ORG_ID).eq('source_provider', SOURCE_PROVIDER).eq('external_contact_id', input.customerId).maybeSingle(); row = result.data; }
  if (!row && input.phone) { const result = await db.from('lead_intake_staging').select('*').eq('organization_id', STARK_PACKMATE_ORG_ID).eq('source_provider', SOURCE_PROVIDER).eq('full_phone_number', input.phone).order('updated_at', { ascending: false }).limit(1).maybeSingle(); row = result.data; }
  if (row?.id) return row;
  const attribution = attributionFromPayload(input.sourcePayload ?? {});
  const externalContactId = input.customerId || input.phone || crypto.randomUUID();
  const now = new Date().toISOString();
  const { data, error } = await db.from('lead_intake_staging').insert({ organization_id: STARK_PACKMATE_ORG_ID, source_provider: SOURCE_PROVIDER, source_account: 'stark-packmate', external_contact_id: externalContactId, external_user_id: input.customerId ?? null, full_phone_number: input.phone, contact_name: input.name, person_name: input.name, email: input.email, source_created_at: now, source_modified_at: now, source_created_via: 'webhook', intake_status: 'new', fetched_at: now, updated_at: now, raw_payload: input.sourcePayload ?? {}, traits: {}, ...attribution }).select('*').single();
  if (error) throw error;
  return data;
}

async function processWorkflowResponse(db: any, payload: InteraktWebhookPayload) {
  const data = safeObject(payload.data);
  const customerId = clean(data.customer_id);
  const phone = normalizePhone(data.customer_number);
  const customerName = clean(data.customer_name);
  const intake = await findOrCreateIntake(db, { customerId, phone, name: customerName, sourcePayload: data });
  const responses = Array.isArray(data.data) ? data.data : [];
  const patch: Record<string, unknown> = {};
  let latestInboundAt: string | null = intake.last_inbound_at ?? null;
  let companyEvidence = intake.company_evidence ?? {};
  let companyIntelligenceUpdatedAt: string | null = intake.company_intelligence_updated_at ?? null;

  for (const item of responses) {
    const row = safeObject(item); const question = safeObject(row.question); const answer = safeObject(row.answer);
    const questionText = clean(question.message) ?? 'Workflow question'; const answerText = clean(answer.message); const answeredAt = iso(answer.received_at_utc ?? answer.created_at_utc);
    const evidenceKey = clean(answer.id) || `${clean(data.id) ?? 'workflow'}:${clean(question.id) ?? questionText}:${answerText ?? ''}`; const now = new Date().toISOString();
    await requiredWrite(db.from('lead_intake_workflow_answers').upsert({ organization_id: STARK_PACKMATE_ORG_ID, intake_id: intake.id, provider: SOURCE_PROVIDER, workflow_id: clean(data.workflow_id), workflow_run_id: clean(data.id), question_id: clean(question.id), question_text: questionText, answer_text: answerText, response_type: clean(answer.message_content_type), answered_at: answeredAt, evidence_key: evidenceKey, raw_payload: row, updated_at: now }, { onConflict: 'organization_id,provider,intake_id,evidence_key' }), 'workflow answer');
    const questionId = clean(question.id);
    const questionAt = iso(question.created_at_utc);
    if (questionId && questionText && questionText !== 'Workflow question') {
      await requiredWrite(db.from('lead_intake_messages').upsert({
        organization_id: STARK_PACKMATE_ORG_ID,
        intake_id: intake.id,
        provider: SOURCE_PROVIDER,
        external_message_id: `workflow-question:${questionId}`,
        event_type: 'workflow_prompt',
        direction: 'outbound',
        actor_type: 'bot',
        actor_name: 'Stark Packmate Bot',
        message_type: clean(question.message_type) || 'WorkflowPrompt',
        message_text: questionText,
        message_payload: question,
        sent_at: questionAt ?? now,
        status: 'sent',
        updated_at: now,
      }, { onConflict: 'organization_id,provider,external_message_id' }), 'workflow prompt');
      await requiredWrite(db.from('lead_intake_messages')
        .delete()
        .eq('organization_id', STARK_PACKMATE_ORG_ID)
        .eq('provider', SOURCE_PROVIDER)
        .eq('intake_id', intake.id)
        .eq('event_type', INTERAKT_CONTEXT_GAP)
        .eq('external_message_id', `interakt-context-gap:${questionId}`), 'workflow gap cleanup');
    }
    if (answerText) {
      const identityKind = identityQuestion(questionText);
      if (!identityKind) {
        Object.assign(patch, qualificationPatchFromAnswer(questionText, answerText));
      } else if (identityKind === 'company') {
        const normalizedCompany = normalizeWorkflowCompanyAnswer(answerText);
        if (normalizedCompany?.companyName && !intake.company_name && !patch.company_name) {
          patch.company_name = normalizedCompany.companyName;
        }
        const intelligence: InteraktCompanyIntelligence = normalizedCompany ?? {
          companyName: null,
          brandName: null,
          confidence: 0.25,
          evidence: answerText,
          source: 'message_text',
          model: null,
        };
        companyEvidence = mergeEvidence(companyEvidence, evidenceEntry(intelligence, { question: questionText, at: answeredAt ?? now }));
        companyIntelligenceUpdatedAt = now;
      } else {
        if (!intake.brand_name && !patch.brand_name) patch.brand_name = answerText;
        const intelligence: InteraktCompanyIntelligence = {
          companyName: null,
          brandName: answerText,
          confidence: 0.98,
          evidence: answerText,
          source: 'message_text',
          model: null,
        };
        companyEvidence = mergeEvidence(companyEvidence, evidenceEntry(intelligence, { question: questionText, at: answeredAt ?? now }));
        companyIntelligenceUpdatedAt = now;
      }
    }
    if (answeredAt && (!latestInboundAt || answeredAt > latestInboundAt)) latestInboundAt = answeredAt;
  }

  const attribution = mergeAttribution(intake, attributionFromPayload(data));
  await requiredWrite(db.from('lead_intake_staging').update({ ...patch, person_name: intake.person_name ?? customerName, first_inquiry_at: intake.first_inquiry_at ?? latestInboundAt, last_inbound_at: latestInboundAt, source_modified_at: iso(data.modified_at_utc) ?? intake.source_modified_at ?? new Date().toISOString(), company_evidence: companyEvidence, company_intelligence_updated_at: companyIntelligenceUpdatedAt, updated_at: new Date().toISOString(), ...attribution }).eq('id', intake.id).eq('organization_id', STARK_PACKMATE_ORG_ID), 'workflow staging');
}

function messageText(message: Record<string, unknown>) { if (typeof message.message === 'string') return message.message; return recursiveFindString(message.message, ['text', 'caption', 'message']) ?? ''; }
function messageMediaUrl(message: Record<string, unknown>) { const url = recursiveFindString(message, ['media_url', 'mediaUrl']); return url && /^https:\/\//i.test(url) ? url : null; }
function isImageMessage(message: Record<string, unknown>, mediaUrl: string | null) { if (!mediaUrl) return false; const type = clean(message.message_content_type ?? message.chat_message_type)?.toLowerCase() ?? ''; return type.includes('image') || /\.(?:png|jpe?g|webp|gif)(?:\?|$)/i.test(mediaUrl); }

async function preserveUnknownInteraktReplyContext(db: any, input: { intakeId: string; message: Record<string, unknown>; receivedAt: string | null; customerPhone: string | null }) {
  const { id: contextId, from } = readInteraktReplyReference(input.message);
  // The provider can quote an earlier customer message. Never store that reference as outbound evidence.
  if (!contextId || interaktReferenceIsFromCustomer(from, input.customerPhone)) return;

  const scope = (table: string) => db.from(table).select('id')
    .eq('organization_id', STARK_PACKMATE_ORG_ID).eq('provider', SOURCE_PROVIDER).eq('intake_id', input.intakeId);
  const lookups = await Promise.all([
    scope('lead_intake_messages').in('external_message_id', [contextId, `workflow-question:${contextId}`]).limit(1),
    scope('lead_intake_workflow_answers').eq('question_id', contextId).limit(1),
    scope('lead_intake_workflow_answers').eq('raw_payload->question->>id', contextId).limit(1),
  ]);
  if (lookups.some(result => result.error || result.data?.length)) return;

  const base = input.receivedAt ? new Date(input.receivedAt).getTime() : Date.now();
  const sentAt = new Date(Math.max(0, base - 1)).toISOString();
  await requiredWrite(db.from('lead_intake_messages').upsert({
    organization_id: STARK_PACKMATE_ORG_ID,
    intake_id: input.intakeId,
    provider: SOURCE_PROVIDER,
    external_message_id: `interakt-context-gap:${contextId}`,
    event_type: INTERAKT_CONTEXT_GAP,
    direction: 'outbound',
    actor_type: 'agent',
    actor_name: null,
    message_type: 'InteraktInbox',
    message_text: null,
    message_payload: { context_id: contextId, source: 'reply_context_reconciliation' },
    sent_at: sentAt,
    status: 'sent',
    updated_at: new Date().toISOString(),
  }, { onConflict: 'organization_id,provider,external_message_id' }), 'context gap');
}

async function notifyInboundLeadRecipients(db: any, input: { intake: any; messageId: string; customerName: string | null; visibleText: string; mediaUrl: string | null }) {
  const assignedUserIds = [input.intake.setu_assigned_user_id ?? null];
  if (input.intake.qualified_lead_id) {
    const { data: lead } = await db
      .from('leads')
      .select('owner_user_id')
      .eq('id', input.intake.qualified_lead_id)
      .eq('organization_id', STARK_PACKMATE_ORG_ID)
      .maybeSingle();
    if (lead?.owner_user_id) assignedUserIds.push(lead.owner_user_id);
  }

  const customer = input.customerName || input.intake.person_name || input.intake.contact_name || input.intake.full_phone_number || 'WhatsApp customer';
  const snippet = (input.visibleText || (input.mediaUrl ? 'Sent an attachment.' : 'Sent a new WhatsApp message.')).replace(/\s+/g, ' ').trim().slice(0, 180);
  const title = `New WhatsApp message · ${customer}`;
  const actionUrl = `/leads/inbound?review=${encodeURIComponent(String(input.intake.id))}`;
  await dispatchLeadNotification(db, {
    organizationId: STARK_PACKMATE_ORG_ID,
    assignedUserIds,
    type: 'inbound_message',
    title,
    body: snippet,
    icon: 'comments-o',
    priority: 'high',
    entityType: 'lead',
    entityId: input.intake.qualified_lead_id ?? null,
    entityRef: `interakt-message:${input.messageId}`,
    actionUrl,
  });
}

async function processMessageEvent(db: any, payload: InteraktWebhookPayload) {
  const data = safeObject(payload.data); const customer = safeObject(data.customer); const message = safeObject(data.message); const traits = safeObject(customer.traits);
  const customerId = clean(customer.id); const phone = normalizePhone(customer.channel_phone_number); const name = clean(traits.name); const email = clean(traits.email); const messageId = clean(message.id); if (!messageId) return;
  const eventType = clean(payload.type) ?? 'message_received';
  const incoming = eventType === 'message_received';
  const receivedAt = iso(message.received_at_utc);
  const deliveredAt = iso(message.delivered_at_utc);
  const readAt = iso(message.seen_at_utc);
  const status = incoming ? 'received' : eventType.endsWith('_read') ? 'read' : eventType.endsWith('_delivered') ? 'delivered' : eventType.endsWith('_failed') ? 'failed' : 'sent';
  const callbackData = recursiveFindString(message.meta_data, ['callback_data']);
  const text = messageText(message);
  const visibleText = visibleMessageText(text);
  const mediaUrl = messageMediaUrl(message);
  const now = new Date().toISOString();
  let recordedIntakeId: string | null = null;
  if (!incoming) {
    const existing = await db.from('lead_intake_messages').select('intake_id,direction')
      .eq('organization_id', STARK_PACKMATE_ORG_ID).eq('provider', SOURCE_PROVIDER)
      .eq('external_message_id', messageId).maybeSingle();
    if (existing.error || (existing.data && existing.data.direction !== 'outbound')) throw new Error('Unable to match the outbound delivery to its original conversation.');
    recordedIntakeId = existing.data?.intake_id ?? null;
    if (!recordedIntakeId && !customerId && !phone) throw new Error('Outbound delivery has no recorded message or customer reference.');
  }
  // Provider callbacks for a known message always belong to that exact intake,
  // including WhatsApp replies sent from an IndiaMART/CRM-linked inquiry.
  let intake: any;
  if (recordedIntakeId) {
    const found = await db.from('lead_intake_staging').select('*')
      .eq('organization_id', STARK_PACKMATE_ORG_ID).eq('id', recordedIntakeId)
      .in('source_provider', ['interakt','indiamart']).maybeSingle();
    if (found.error || !found.data?.id) throw new Error('The originally recorded outbound conversation is unavailable.');
    intake = found.data;
  } else {
    intake = await findOrCreateIntake(db, { customerId, phone, name, email, sourcePayload: data });
  }
  const assignee = assigneeFromTraits(traits) || intake.interakt_assignee_name || null;
  if (incoming) await preserveUnknownInteraktReplyContext(db, { intakeId: intake.id, message, receivedAt, customerPhone: phone ?? intake.full_phone_number ?? null });
  const textIntelligence = incoming ? extractExplicitCompanyFromText(visibleText) : null; const imageIntelligence = incoming && isImageMessage(message, mediaUrl) ? await analyzeInteraktCustomerImage(mediaUrl, visibleText) : null; const intelligence = textIntelligence ?? imageIntelligence;
  const messageData = {
    organization_id: STARK_PACKMATE_ORG_ID, intake_id: intake.id, provider: SOURCE_PROVIDER, external_message_id: messageId,
    event_type: eventType, message_type: clean(message.message_content_type ?? message.chat_message_type),
    message_text: text || (mediaUrl ? '[Customer media]' : ''), message_payload: message, media_url: mediaUrl,
    delivered_at: deliveredAt, read_at: readAt, callback_data: callbackData, updated_at: now,
  };
  if (status === 'received') {
    await requiredWrite(db.from('lead_intake_messages').upsert({
      ...messageData, direction: 'inbound', actor_type: 'customer', actor_name: name,
      intelligence: intelligence ?? {}, received_at: receivedAt, sent_at: null, failed_at: null, status,
    }, { onConflict: 'organization_id,provider,external_message_id' }), 'message');
  } else {
    await saveInteraktOutboundEvidence(db, {
      ...messageData, provider: SOURCE_PROVIDER, direction: 'outbound', actor_type: 'agent', actor_name: null,
      sent_at: receivedAt, failed_at: status === 'failed' ? now : null, status,
    }, false);
    // A sparse status-only callback cannot change an inquiry's details or owner,
    // nor can Interakt delivery alter IndiaMART routing.
    if ((!customerId && !phone) || intake.source_provider !== SOURCE_PROVIDER) return;
  }

  const identityPatch: Record<string, unknown> = {};
  if (textIntelligence?.companyName && !intake.company_name) identityPatch.company_name = textIntelligence.companyName;
  if (textIntelligence?.brandName && !intake.brand_name) identityPatch.brand_name = textIntelligence.brandName;
  if (imageIntelligence?.companyName && !intake.company_name) identityPatch.proposed_company_name = imageIntelligence.companyName;
  if (imageIntelligence?.brandName && !intake.brand_name) identityPatch.proposed_brand_name = imageIntelligence.brandName;
  const quantity = incoming && !intake.quantity_text ? quantityFromMessage(visibleText) : null;
  if (quantity) identityPatch.quantity_text = quantity;
  const packagingType = incoming && !intake.packaging_type ? packagingTypeFromMessage(visibleText) : null;
  if (packagingType) identityPatch.packaging_type = packagingType;
  const industry = incoming && !intake.industry ? industryFromMessage(visibleText) : null;
  if (industry) identityPatch.industry = industry;
  let companyEvidence = intake.company_evidence ?? {};
  if (textIntelligence) companyEvidence = mergeEvidence(companyEvidence, evidenceEntry(textIntelligence, { messageId, mediaUrl, at: receivedAt ?? now }));
  if (imageIntelligence) companyEvidence = mergeEvidence(companyEvidence, evidenceEntry(imageIntelligence, { messageId, mediaUrl, at: receivedAt ?? now }));
  const attribution = mergeAttribution(intake, attributionFromPayload(data));
  // Interakt owns explicit provider assignments. Never impose IndiaMART's Anita-only policy here.
  // A provider assignee arriving after an automatic SETU allocation takes precedence,
  // unless an Owner/Admin already reassigned the lead.
  const eligibleForInitialAssignment = !intake.setu_assigned_user_id
    && !intake.setu_assigned_invitation_id
    && !intake.setu_assigned_email;
  // Provider ownership may change after the first sync. A previous Interakt owner
  // must not permanently lock the staging assignment to that salesperson.
  // Do not change qualified CRM leads or override an explicit SETU reassignment.
  const eligibleForProviderSync = !intake.qualified_lead_id
    && ['setu_auto', 'interakt'].includes(intake.setu_assignment_origin);
  let hasManualAssignment = false;
  if ((eligibleForInitialAssignment || eligibleForProviderSync) && assignee) {
    const { data: manualHistory, error: auditError } = await db
      .from('audit_logs')
      .select('id')
      .eq('organization_id', STARK_PACKMATE_ORG_ID)
      .eq('entity_id', intake.id)
      .eq('action', 'inbound_lead_reassigned')
      .limit(1);
    if (auditError) throw new Error(`Unable to verify inbound assignment history: ${auditError.message}`);
    hasManualAssignment = (manualHistory?.length ?? 0) > 0;
  }
  const resolvedOwner = assignee && !hasManualAssignment
    && (eligibleForInitialAssignment || eligibleForProviderSync)
    ? await initialSetuOwnerFromInterakt(db, assignee)
    : null;
  // Avoid rewriting assignment timestamps for duplicate/delivery/read events.
  const initialOwner = resolvedOwner && resolvedOwner.userId !== intake.setu_assigned_user_id
    ? resolvedOwner
    : null;
  const ownerPatch = initialOwner ? {
    setu_assigned_user_id: initialOwner.userId,
    setu_assigned_invitation_id: null,
    setu_assigned_email: initialOwner.email,
    setu_assigned_name: initialOwner.displayName,
    setu_assigned_at: now,
    setu_assignment_origin: 'interakt',
  } : {};

  await requiredWrite(db.from('lead_intake_staging').update({
    contact_name: intake.contact_name ?? name,
    person_name: intake.person_name ?? name,
    email: intake.email ?? email,
    full_phone_number: intake.full_phone_number ?? phone,
    // Inquiry chronology is updated atomically by the message trigger.
    source_modified_at: iso(data.modified_at_utc) ?? intake.source_modified_at ?? now,
    raw_payload: data,
    company_evidence: companyEvidence,
    company_intelligence_updated_at: intelligence ? now : intake.company_intelligence_updated_at,
    interakt_assignee_name: assignee,
    updated_at: now,
    ...ownerPatch,
    ...identityPatch,
    ...attribution,
  }).eq('id', intake.id).eq('organization_id', STARK_PACKMATE_ORG_ID), 'message staging');

  if (incoming) {
    try {
      await notifyInboundLeadRecipients(db, { intake, messageId, customerName: name, visibleText, mediaUrl });
    } catch (error) {
      console.warn('[stark-inbound:notification] delivery failed', { messageId, error: error instanceof Error ? error.message : String(error) });
    }
  }
}

export function verifyInteraktSignature(rawBody: string, signature: string | null) { const secret = process.env.INTERAKT_STARK_PACKMATE_WEBHOOK_SECRET?.trim(); if (!secret || !signature) return false; const expected = `sha256=${crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')}`; try { return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature)); } catch { return false; } }
function webhookEventKey(eventType: string, data: Record<string, unknown>, rawBody: string) { const messageId = clean(safeObject(data.message).id); if (messageId && eventType !== 'workflow_response_update') return `${eventType}:${messageId}`; const bodyHash = crypto.createHash('sha256').update(rawBody).digest('hex'); return `${eventType}:${clean(data.id) ?? 'event'}:${bodyHash}`; }

export async function processInteraktWebhook(rawBody: string, signature: string | null) {
  const valid = verifyInteraktSignature(rawBody, signature); if (!valid) return { ok: false as const, status: 401, error: 'Invalid Interakt signature.' };
  let payload: InteraktWebhookPayload; try { payload = JSON.parse(rawBody) as InteraktWebhookPayload; } catch { return { ok: false as const, status: 400, error: 'Invalid JSON.' }; }
  const db = createAdminSupabaseClient() as any; if (!db) return { ok: false as const, status: 503, error: 'Database admin client unavailable.' };
  const eventType = clean(payload.type) ?? 'unknown'; const data = safeObject(payload.data); const eventKey = webhookEventKey(eventType, data, rawBody);
  const { data: existing, error: previousEventError } = await db.from('lead_intake_webhook_events').select('id, processed_at').eq('organization_id', STARK_PACKMATE_ORG_ID).eq('provider', SOURCE_PROVIDER).eq('event_key', eventKey).maybeSingle(); if (previousEventError) throw new Error(`Unable to read Interakt webhook ledger: ${previousEventError.message}`); if (existing?.processed_at) return { ok: true as const, duplicate: true };
  await requiredWrite(db.from('lead_intake_webhook_events').upsert({ organization_id: STARK_PACKMATE_ORG_ID, provider: SOURCE_PROVIDER, event_key: eventKey, event_type: eventType, signature_valid: true, payload }, { onConflict: 'organization_id,provider,event_key' }), 'webhook ledger');
  try { if (eventType === 'workflow_response_update') await processWorkflowResponse(db, payload); else if (eventType === 'message_received' || eventType.startsWith('message_api_') || eventType.startsWith('message_campaign_')) await processMessageEvent(db, payload); await requiredWrite(db.from('lead_intake_webhook_events').update({ processed_at: new Date().toISOString(), processing_error: null }).eq('organization_id', STARK_PACKMATE_ORG_ID).eq('provider', SOURCE_PROVIDER).eq('event_key', eventKey), 'webhook completion'); return { ok: true as const, duplicate: false }; }
  catch (error) { const errorMessage = error instanceof Error ? error.message : 'Webhook processing failed.'; await db.from('lead_intake_webhook_events').update({ processing_error: errorMessage }).eq('organization_id', STARK_PACKMATE_ORG_ID).eq('provider', SOURCE_PROVIDER).eq('event_key', eventKey); return { ok: false as const, status: 500, error: errorMessage }; }
}
