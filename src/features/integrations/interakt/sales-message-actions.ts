'use server';

import crypto from 'crypto';
import { revalidatePath } from 'next/cache';
import { revalidateInboundWork } from './inbound-work-cache';
import { saveInteraktOutboundEvidence } from './outbound-message-evidence';

import { createCatalogBrochureShare } from '@/features/catalog-brochures/server';
import { sendInteraktTemplate, sendInteraktText } from '@/features/integrations/interakt/client';
import { env } from '@/lib/env';
import { appendProfileSignatureText, loadRequiredProfileSignature, profileSignatureText } from '@/lib/messaging/profile-signature';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { requireWorkspace } from '@/lib/workspace/auth';

const STARK_PACKMATE_ORG_ID = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const STARK_PACKMATE_SLUG = 'starkpackmate';
const SOURCE_PROVIDER = 'interakt';
const SUPPORTED_INBOUND_PROVIDERS = ['interakt', 'indiamart'];
const WRITE_ROLES = new Set(['owner', 'admin', 'manager', 'sales', 'field_sales']);
const ASSIGNMENT_OVERRIDE_ROLES = new Set(['owner', 'admin']);
const WHATSAPP_REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;
const DUPLICATE_SEND_WINDOW_MS = 5 * 60 * 1000;

type SalesMessageActionResult = { ok: true; message: string } | { ok: false; message: string };
type AttachmentShare = { id: string; token: string; fileName: string; mimeType: string | null; fileSize: number | null; url: string };

const clean = (v: unknown) => String(v ?? '').trim();
const safeObject = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
const phoneDigits = (v: unknown) => clean(v).replace(/[^0-9]/g, '');
const replyWindowOpen = (v: unknown) => {
  const t = new Date(clean(v)).getTime();
  if (!Number.isFinite(t)) return false;
  const elapsed = Date.now() - t;
  return elapsed >= 0 && elapsed <= WHATSAPP_REPLY_WINDOW_MS;
};

function approvedFollowUpTemplate() {
  const templateName = clean(process.env.INTERAKT_STARK_PACKMATE_FOLLOW_UP_TEMPLATE) || 'qualification_follow_up';
  const languageCode = clean(process.env.INTERAKT_STARK_PACKMATE_FOLLOW_UP_TEMPLATE_LANGUAGE) || 'en';
  return { templateName, languageCode };
}

function approvedFollowUpBodyValues(templateName: string, customerName: string, context: string) {
  // Temporary approved Stark template while qualification_follow_up is awaiting Meta approval.
  // boost_conversion has exactly one body variable (customer name). The permanent
  // qualification_follow_up template has two body variables (customer name + context/signature).
  return templateName === 'boost_conversion' ? [customerName] : [customerName, context];
}

function assertDraftContext(formData: FormData, rowId: string) {
  const draftRowId = clean(formData.get('draftRowId'));
  if (!draftRowId || draftRowId !== rowId) throw new Error('Customer changed. The reply has been refreshed for the selected inquiry. Please review it before sending.');
}

function safeSalesError(error: unknown) {
  const message = error instanceof Error ? error.message : 'The message could not be sent.';
  if (/complete WhatsApp number|valid WhatsApp country code|phone number are required/i.test(message)) return 'This customer does not have a usable WhatsApp number yet.';
  if (/INTERAKT_STARK_PACKMATE_API_KEY|connector is restricted/i.test(message)) return 'WhatsApp messaging is not available right now. Ask an administrator to check the Interakt connection.';
  if (/Database admin client unavailable/i.test(message)) return 'Setu Flow could not prepare this message. Please try again.';
  if (/No approved template found/i.test(message)) return 'The configured WhatsApp template is not approved or no longer exists in Interakt. Update the Stark Packmate template in Admin → Integrations.';
  return message;
}

async function requireStarkSalesAccess() {
  const workspace = await requireWorkspace();
  const organization = workspace.organization;
  const isStark = organization?.id === STARK_PACKMATE_ORG_ID || String(organization?.slug ?? '').toLowerCase() === STARK_PACKMATE_SLUG;
  if (!isStark || !workspace.user || !organization) throw new Error('This Interakt connector is restricted to Stark Packmate.');
  if (!workspace.currentRoles.some((role) => WRITE_ROLES.has(String(role)))) throw new Error('Sales or Field Sales permission is required to message this customer.');
  return workspace;
}

async function loadSenderSignature(db: any, workspace: Awaited<ReturnType<typeof requireStarkSalesAccess>>) {
  return loadRequiredProfileSignature(db, {
    userId: workspace.user!.id,
    organizationId: workspace.organization!.id,
    fallbackName: workspace.profile?.full_name ?? workspace.profile?.username ?? null,
    fallbackEmail: workspace.profile?.email ?? workspace.user?.email ?? null,
    fallbackOrganizationName: workspace.organization?.name ?? null,
  });
}

function salesFollowUpContext(row: any) {
  const blockers = [!clean(row.company_name) ? 'Company' : null, !(clean(row.packaging_type) || clean(row.pouch_type)) ? 'Product / pouch type' : null].filter(Boolean) as string[];
  if (blockers.length) return blockers.join(', ');
  return [row.pouch_type || row.packaging_type, row.quantity_text].map(clean).filter(Boolean).join(' · ') || 'Follow-up';
}

function resolveWhatsAppRecipient(row: any) {
  const raw = safeObject(row.raw_payload);
  const customer = safeObject(raw.customer);
  const fullPhone = clean(row.full_phone_number) || clean(customer.channel_phone_number);
  const fullDigits = phoneDigits(fullPhone);
  const storedCountry = clean(row.country_code) || clean(customer.country_code);
  const storedPhone = clean(row.phone_number) || clean(customer.phone_number);
  const storedCountryDigits = phoneDigits(storedCountry);
  const storedPhoneDigits = phoneDigits(storedPhone);
  const isoCountryDialCode: Record<string, string> = { IN: '91', US: '1', CA: '1', GB: '44', AE: '971' };
  const isoDial = isoCountryDialCode[storedCountry.toUpperCase()] || '';

  if (fullDigits.length === 12 && fullDigits.startsWith('91')) {
    return { countryCode: '+91', phoneNumber: fullDigits.slice(2) };
  }
  if (fullDigits.length === 11 && fullDigits.startsWith('1')) {
    return { countryCode: '+1', phoneNumber: fullDigits.slice(1) };
  }

  const countryDigits = storedCountryDigits || isoDial;
  if (countryDigits && storedPhoneDigits) {
    const local = storedPhoneDigits.startsWith(countryDigits) && storedPhoneDigits.length > countryDigits.length
      ? storedPhoneDigits.slice(countryDigits.length)
      : storedPhoneDigits;
    return { countryCode: `+${countryDigits}`, phoneNumber: local };
  }

  if (isoDial && storedPhoneDigits) {
    return { countryCode: `+${isoDial}`, phoneNumber: storedPhoneDigits.startsWith(isoDial) ? storedPhoneDigits.slice(isoDial.length) : storedPhoneDigits };
  }

  if (fullDigits && storedPhoneDigits && fullDigits.endsWith(storedPhoneDigits)) {
    const prefix = fullDigits.slice(0, fullDigits.length - storedPhoneDigits.length);
    if (prefix.length >= 1 && prefix.length <= 3) return { countryCode: `+${prefix}`, phoneNumber: storedPhoneDigits };
  }

  if (storedPhoneDigits.length === 10) return { countryCode: '+91', phoneNumber: storedPhoneDigits };
  throw new Error('This customer does not have a complete WhatsApp number.');
}

function canOverrideAssignment(workspace: Awaited<ReturnType<typeof requireStarkSalesAccess>>) {
  return workspace.currentRoles.some((role) => ASSIGNMENT_OVERRIDE_ROLES.has(String(role).toLowerCase()));
}

function assertInboundOwner(workspace: Awaited<ReturnType<typeof requireStarkSalesAccess>>, row: any) {
  if (canOverrideAssignment(workspace)) return;
  if (!workspace.currentRoles.some(role => String(role).toLowerCase() === 'sales')) throw new Error('Inbound Sales access is required.');
  const assignedUserId = clean(row?.setu_assigned_user_id);
  if (!assignedUserId || assignedUserId !== workspace.user!.id) {
    throw new Error('This inquiry is assigned to another salesperson. Only the assigned salesperson, Owner, or Admin can message it.');
  }
}

async function assertLeadOwner(db: any, workspace: Awaited<ReturnType<typeof requireStarkSalesAccess>>, leadId: string) {
  if (canOverrideAssignment(workspace)) return;
  const { data: lead, error } = await db
    .from('leads')
    .select('id,owner_user_id')
    .eq('organization_id', workspace.organization!.id)
    .eq('id', leadId)
    .maybeSingle();
  if (error || !lead?.id) throw new Error('Lead not found.');
  if (clean(lead.owner_user_id) !== workspace.user!.id) {
    throw new Error('This lead is assigned to another salesperson. Only the assigned salesperson, Owner, or Admin can message it.');
  }
}

async function loadInboundRow(db: any, organizationId: string, rowId: string) {
  const { data: row, error } = await db.from('lead_intake_staging').select('*').eq('id', rowId).eq('organization_id', organizationId).in('source_provider', SUPPORTED_INBOUND_PROVIDERS).maybeSingle();
  if (error || !row?.id) throw new Error('Inbound inquiry not found.');
  return row;
}

async function loadLeadInboundRow(db: any, organizationId: string, leadId: string) {
  const { data: row, error } = await db.from('lead_intake_staging').select('*').eq('organization_id', organizationId).eq('source_provider', 'interakt').eq('qualified_lead_id', leadId).order('last_inbound_at', { ascending: false }).order('id', { ascending: true }).limit(1).maybeSingle();
  if (error || !row?.id) throw new Error('This lead does not have a linked WhatsApp conversation.');
  return row;
}

async function persistResolvedRecipient(db: any, organizationId: string, row: any, recipient: { countryCode: string; phoneNumber: string }) {
  const countryCode = clean(recipient.countryCode);
  const phoneNumber = clean(recipient.phoneNumber);
  if (clean(row.country_code) === countryCode && clean(row.phone_number) === phoneNumber) return;
  await db.from('lead_intake_staging').update({ country_code: countryCode, phone_number: phoneNumber, updated_at: new Date().toISOString() }).eq('id', row.id).eq('organization_id', organizationId);
}

async function discardUnsentBrochureShare(db: any, organizationId: string, shareId: string | null | undefined) {
  if (shareId) await db.from('catalog_brochure_shares').delete().eq('id', shareId).eq('organization_id', organizationId);
}

function attachmentUrl(token: string) {
  return `${env.appUrl.replace(/\/$/, '')}/api/public/whatsapp-attachments/${token}`;
}

function outboundDedupeKey(input: { intakeId: string; actorUserId: string; message: string; brochureId?: string; attachmentId?: string; mode?: string }) {
  const normalized = [input.intakeId, input.actorUserId, input.mode ?? 'text', input.message.replace(/\s+/g, ' ').trim(), input.brochureId ?? '', input.attachmentId ?? ''].join('|');
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

async function assertNotRecentDuplicate(db: any, organizationId: string, intakeId: string, dedupeKey: string) {
  const cutoff = new Date(Date.now() - DUPLICATE_SEND_WINDOW_MS).toISOString();
  const { data, error } = await db.from('lead_intake_messages')
    .select('id,sent_at')
    .eq('organization_id', organizationId)
    .eq('intake_id', intakeId)
    .eq('direction', 'outbound')
    .eq('message_payload->>dedupe_key', dedupeKey)
    .gte('sent_at', cutoff)
    .order('sent_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Unable to validate duplicate WhatsApp send: ${String(error.message ?? 'unknown database error')}`);
  if (data?.id) throw new Error('This same WhatsApp message was already sent in the last 5 minutes. Refresh the conversation before sending it again.');
}


// Check the live owner again immediately before contacting Interakt. Preparing
// brochures/attachments can take time while provider ownership is changing.
async function assertCurrentOutboundOwner(
  db: any, workspace: Awaited<ReturnType<typeof requireStarkSalesAccess>>,
  rowId: string, leadId?: string,
) {
  const current = await loadInboundRow(db, workspace.organization!.id, rowId);
  assertInboundOwner(workspace, current);
  if (leadId) {
    if (clean(current.qualified_lead_id) !== leadId) {
      throw new Error('This conversation is no longer linked to the selected lead. Refresh before sending.');
    }
    await assertLeadOwner(db, workspace, leadId);
  }
}

// Prevent a second salesperson sending essentially the same sales reply under
// another signature and brochure share URL. Historical messages are read-only.
async function assertNotRepeatedCustomerReply(
  db: any, organizationId: string, intakeId: string, originalMessage: string,
) {
  const normalized = originalMessage.replace(/\s+/g, ' ').trim().toLowerCase();
  if (normalized.length < 40) return; // Short acknowledgements may legitimately repeat.
  const cutoff = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  const { data, error } = await db.from('lead_intake_messages')
    .select('id,message_text,sent_at')
    .eq('organization_id', organizationId)
    .eq('intake_id', intakeId)
    .eq('direction', 'outbound')
    .gte('sent_at', cutoff)
    .order('sent_at', { ascending: false })
    .limit(30);
  if (error) throw new Error('Unable to verify recent customer replies. Please retry.');
  if ((data ?? []).some((item: any) =>
    clean(item.message_text).replace(/\s+/g, ' ').trim().toLowerCase().startsWith(normalized)
  )) {
    throw new Error('This customer already received the same sales reply in the last 30 minutes. Review the conversation before sending another message.');
  }
}


async function reserveInboundSend(db: any, workspace: Awaited<ReturnType<typeof requireStarkSalesAccess>>, rowId: string, intent: string, windowSeconds: number): Promise<string> {
  const fingerprint = crypto.createHash('sha256').update(intent.replace(/\s+/g, ' ').trim().toLowerCase()).digest('hex');
  const { data, error } = await db.rpc('reserve_stark_inbound_send', {
    p_organization_id: workspace.organization!.id, p_intake_id: rowId,
    p_actor_user_id: workspace.user!.id, p_fingerprint: fingerprint,
    p_window_seconds: windowSeconds, p_owner_override: canOverrideAssignment(workspace),
  });
  if (error || !data) throw new Error(String(error?.message ?? 'Unable to reserve WhatsApp send. Refresh before retrying.'));
  return String(data);
}
async function finishInboundSend(db: any, workspace: Awaited<ReturnType<typeof requireStarkSalesAccess>>, reservationId: string, state: 'sent' | 'uncertain', providerMessageId?: string) {
  const { error } = await db.rpc('finish_stark_inbound_send', {
    p_organization_id: workspace.organization!.id, p_reservation_id: reservationId,
    p_state: state, p_provider_message_id: providerMessageId ?? null,
  });
  if (error) throw new Error('Unable to confirm WhatsApp send state. Check Interakt before retrying.');
}

async function loadAttachmentShare(db: any, organizationId: string, attachmentId: string, context: { intakeId?: string; leadId?: string }): Promise<AttachmentShare | null> {
  if (!attachmentId) return null;
  const { data: row, error } = await db.from('whatsapp_attachment_shares')
    .select('id,token,file_name,mime_type,file_size,status,intake_id,lead_id,expires_at')
    .eq('id', attachmentId)
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (error || !row?.id) throw new Error('The selected attachment is no longer available. Please attach it again.');
  if (row.status !== 'staged') throw new Error('This attachment has already been sent. Please attach the file again if you need to resend it.');
  if (new Date(String(row.expires_at)).getTime() <= Date.now()) throw new Error('The staged attachment expired. Please attach it again.');
  if (context.intakeId && String(row.intake_id ?? '') !== context.intakeId) throw new Error('The attachment belongs to a different inbound inquiry.');
  if (context.leadId && String(row.lead_id ?? '') !== context.leadId) throw new Error('The attachment belongs to a different lead.');
  return { id: String(row.id), token: String(row.token), fileName: String(row.file_name), mimeType: row.mime_type ? String(row.mime_type) : null, fileSize: row.file_size == null ? null : Number(row.file_size), url: attachmentUrl(String(row.token)) };
}

async function markAttachmentSent(db: any, organizationId: string, attachment: AttachmentShare | null, providerMessageId: string) {
  if (!attachment) return;
  await db.from('whatsapp_attachment_shares').update({ status: 'sent', provider_message_id: providerMessageId, sent_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', attachment.id).eq('organization_id', organizationId);
}

async function recordOutboundMessage({ db, workspace, row, result, messageType, messageText, callbackData, payload, attachment }: {
  db: any;
  workspace: Awaited<ReturnType<typeof requireStarkSalesAccess>>;
  row: any;
  result: { id: string; message: string | null };
  messageType: 'Text' | 'Template';
  messageText: string;
  callbackData: string;
  payload: Record<string, unknown>;
  attachment?: AttachmentShare | null;
}) {
  const now = new Date().toISOString();
  try {
    await saveInteraktOutboundEvidence(db, {
      organization_id: workspace.organization!.id,
      intake_id: row.id,
      provider: SOURCE_PROVIDER,
      external_message_id: result.id,
      event_type: 'message_api_send_requested',
      direction: 'outbound',
      actor_type: 'agent',
      actor_name: workspace.profile?.full_name ?? workspace.user?.email ?? 'Setu Flow user',
      message_type: messageType,
      message_text: messageText,
      message_payload: payload,
      media_url: attachment?.url ?? null,
      sent_at: now,
      status: 'sent',
      callback_data: callbackData,
      updated_at: now,
    }, true);
  } catch (error) {
    const cause = error instanceof Error ? error.message : 'Outbound evidence unavailable.';
    throw new Error(`WhatsApp sent but the Setu Flow conversation log could not be updated: ${cause}`);
  }

  // The message trigger advances chronology and never clears a newer unanswered customer message.
  if (row.qualified_lead_id) {
    await db.from('communications').insert({
      organization_id: workspace.organization!.id,
      lead_id: row.qualified_lead_id,
      related_entity: 'lead',
      related_id: row.qualified_lead_id,
      communication_type: 'follow_up',
      direction: 'outbound',
      channel: 'whatsapp',
      body: messageText,
      status: 'sent',
      sent_at: now,
      created_by: workspace.user!.id,
      provider_message_id: result.id,
      metadata: {
        source: 'interakt_lead_detail',
        intake_id: row.id,
        ...(attachment ? { attachment_id: attachment.id, attachment_name: attachment.fileName, attachment_url: attachment.url, attachment_mime_type: attachment.mimeType, attachment_size: attachment.fileSize } : {}),
      },
    });
  }
}

async function performStarkInteraktSalesText(formData: FormData) {
  const workspace = await requireStarkSalesAccess();
  const organizationId = workspace.organization!.id;
  const rowId = clean(formData.get('rowId'));
  const originalMessage = clean(formData.get('message'));
  const brochureId = clean(formData.get('brochureId'));
  const attachmentId = clean(formData.get('attachmentId'));
  if (!rowId) throw new Error('Inbound inquiry is required.');
  assertDraftContext(formData, rowId);
  if (!originalMessage && !brochureId && !attachmentId) throw new Error('Type a WhatsApp message or add an attachment before sending.');

  const db = createAdminSupabaseClient() as any;
  if (!db) throw new Error('Database admin client unavailable.');
  const row = await loadInboundRow(db, organizationId, rowId);
  assertInboundOwner(workspace, row);
  const recipient = resolveWhatsAppRecipient(row);
  await persistResolvedRecipient(db, organizationId, row, recipient);
  if (!replyWindowOpen(row.last_inbound_at)) throw new Error('The 24-hour WhatsApp reply window has closed. Use an approved follow-up template instead.');

  const attachment = await loadAttachmentShare(db, organizationId, attachmentId, { intakeId: row.id });
  const senderSignature = await loadSenderSignature(db, workspace);
  const dedupeKey = outboundDedupeKey({ intakeId: row.id, actorUserId: workspace.user!.id, message: originalMessage, brochureId, attachmentId, mode: 'inbound_free_text' });
  await assertNotRecentDuplicate(db, organizationId, row.id, dedupeKey);
  await assertNotRepeatedCustomerReply(db, organizationId, row.id, originalMessage);
  let brochureShare: { id: string; url: string; brochureName: string } | null = null;
  const parts = [originalMessage].filter(Boolean);
  if (brochureId) {
    brochureShare = await createCatalogBrochureShare({ brochureId, intakeId: row.id, channel: 'whatsapp' });
    parts.push(`View our ${brochureShare.brochureName} catalog: ${brochureShare.url}`);
  }
  if (attachment) parts.push(`Attachment — ${attachment.fileName}: ${attachment.url}`);
  const message = appendProfileSignatureText(parts.join('\n\n'), senderSignature);
  if (message.length > 4096) {
    await discardUnsentBrochureShare(db, organizationId, brochureShare?.id);
    throw new Error('This message is too long after adding the brochure, attachment link and sender signature.');
  }

  const mode = attachment ? (brochureShare ? 'attachment_brochure' : 'attachment') : (brochureShare ? 'brochure' : 'free_text');
  const callbackData = JSON.stringify({ source: 'setu_flow_inbound_sales', intake_id: row.id, actor_user_id: workspace.user!.id, mode, brochure_share_id: brochureShare?.id ?? null, attachment_id: attachment?.id ?? null });
  let result: { id: string; message: string | null };
  let reservation: string | null = null;
  try {
    await assertCurrentOutboundOwner(db, workspace, row.id);
    reservation = await reserveInboundSend(db, workspace, row.id,
      originalMessage.length >= 40 ? `long:${originalMessage}` : `short:${workspace.user!.id}:${originalMessage}:${brochureId}:${attachmentId}`,
      originalMessage.length >= 40 ? 1800 : 300);
    result = await sendInteraktText({ countryCode: recipient.countryCode, phoneNumber: recipient.phoneNumber, message, callbackData });
    await finishInboundSend(db, workspace, reservation, 'sent', result.id);
  } catch (error) {
    if (reservation) await finishInboundSend(db, workspace, reservation, 'uncertain').catch(() => {});
    await discardUnsentBrochureShare(db, organizationId, brochureShare?.id);
    throw error;
  }

  await recordOutboundMessage({ db, workspace, row, result, messageType: 'Text', messageText: message, callbackData, attachment, payload: { mode, message, dedupe_key: dedupeKey, brochure_id: brochureId || null, brochure_share_id: brochureShare?.id ?? null, brochure_url: brochureShare?.url ?? null, attachment_id: attachment?.id ?? null, attachment_name: attachment?.fileName ?? null, attachment_url: attachment?.url ?? null, attachment_mime_type: attachment?.mimeType ?? null } });
  await markAttachmentSent(db, organizationId, attachment, result.id);
  revalidateInboundWork(organizationId);
}

export async function sendStarkInteraktSalesText(formData: FormData): Promise<SalesMessageActionResult> {
  try {
    const hasBrochure = Boolean(clean(formData.get('brochureId')));
    const hasAttachment = Boolean(clean(formData.get('attachmentId')));
    await performStarkInteraktSalesText(formData);
    return { ok: true, message: hasAttachment && hasBrochure ? 'WhatsApp message, brochure, attachment and profile signature sent.' : hasAttachment ? 'WhatsApp message, attachment and profile signature sent.' : hasBrochure ? 'WhatsApp message, brochure and profile signature sent.' : 'WhatsApp message and profile signature sent.' };
  } catch (error) {
    return { ok: false, message: safeSalesError(error) };
  }
}

export async function sendStarkLeadWhatsApp(formData: FormData): Promise<SalesMessageActionResult> {
  try {
    const workspace = await requireStarkSalesAccess();
    const leadId = clean(formData.get('leadId'));
    const originalMessage = clean(formData.get('message'));
    const brochureId = clean(formData.get('brochureId'));
    const attachmentId = clean(formData.get('attachmentId'));
    if (!leadId) throw new Error('Lead is required.');
    if (!originalMessage && !brochureId && !attachmentId) throw new Error('Type a WhatsApp message or add an attachment before sending.');

    const db = createAdminSupabaseClient() as any;
    if (!db) throw new Error('Database admin client unavailable.');
    const row = await loadLeadInboundRow(db, workspace.organization!.id, leadId);
    await assertLeadOwner(db, workspace, leadId);
    if (!replyWindowOpen(row.last_inbound_at)) throw new Error('The 24-hour WhatsApp reply window has closed. Use an approved follow-up template instead.');
    const recipient = resolveWhatsAppRecipient(row);
    await persistResolvedRecipient(db, workspace.organization!.id, row, recipient);

    const attachment = await loadAttachmentShare(db, workspace.organization!.id, attachmentId, { leadId });
    const senderSignature = await loadSenderSignature(db, workspace);
    const dedupeKey = outboundDedupeKey({ intakeId: row.id, actorUserId: workspace.user!.id, message: originalMessage, brochureId, attachmentId, mode: 'lead_free_text' });
    await assertNotRecentDuplicate(db, workspace.organization!.id, row.id, dedupeKey);
  await assertNotRepeatedCustomerReply(db, workspace.organization!.id, row.id, originalMessage);
    let brochureShare: { id: string; url: string; brochureName: string } | null = null;
    const parts = [originalMessage].filter(Boolean);
    if (brochureId) {
      brochureShare = await createCatalogBrochureShare({ brochureId, leadId, intakeId: row.id, channel: 'whatsapp' });
      parts.push(`View our ${brochureShare.brochureName} catalog: ${brochureShare.url}`);
    }
    if (attachment) parts.push(`Attachment — ${attachment.fileName}: ${attachment.url}`);
    const message = appendProfileSignatureText(parts.join('\n\n'), senderSignature);
    if (message.length > 4096) {
      await discardUnsentBrochureShare(db, workspace.organization!.id, brochureShare?.id);
      throw new Error('WhatsApp message is too long after adding the brochure, attachment link and sender signature.');
    }

    const mode = attachment ? (brochureShare ? 'attachment_brochure' : 'attachment') : (brochureShare ? 'brochure' : 'free_text');
    const callbackData = JSON.stringify({ source: 'setu_flow_lead_detail', intake_id: row.id, lead_id: leadId, actor_user_id: workspace.user!.id, mode, brochure_share_id: brochureShare?.id ?? null, attachment_id: attachment?.id ?? null });
    let result: { id: string; message: string | null };
    let reservation: string | null = null;
  try {
      await assertCurrentOutboundOwner(db, workspace, row.id, leadId);
      reservation = await reserveInboundSend(db, workspace, row.id,
        originalMessage.length >= 40 ? `long:${originalMessage}` : `short:${workspace.user!.id}:${originalMessage}:${brochureId}:${attachmentId}`,
        originalMessage.length >= 40 ? 1800 : 300);
      result = await sendInteraktText({ countryCode: recipient.countryCode, phoneNumber: recipient.phoneNumber, message, callbackData });
      await finishInboundSend(db, workspace, reservation, 'sent', result.id);
    } catch (error) {
      if (reservation) await finishInboundSend(db, workspace, reservation, 'uncertain').catch(() => {});
      await discardUnsentBrochureShare(db, workspace.organization!.id, brochureShare?.id);
      throw error;
    }

    await recordOutboundMessage({ db, workspace, row, result, messageType: 'Text', messageText: message, callbackData, attachment, payload: { mode, message, dedupe_key: dedupeKey, lead_id: leadId, brochure_id: brochureId || null, brochure_share_id: brochureShare?.id ?? null, brochure_url: brochureShare?.url ?? null, attachment_id: attachment?.id ?? null, attachment_name: attachment?.fileName ?? null, attachment_url: attachment?.url ?? null, attachment_mime_type: attachment?.mimeType ?? null } });
    await markAttachmentSent(db, workspace.organization!.id, attachment, result.id);
    revalidatePath(`/leads/${leadId}`);
    return { ok: true, message: attachment && brochureShare ? 'WhatsApp message, brochure, attachment and profile signature sent and added to the customer timeline.' : attachment ? 'WhatsApp message, attachment and profile signature sent and added to the customer timeline.' : brochureShare ? 'WhatsApp message, brochure and profile signature sent and added to the customer timeline.' : 'WhatsApp message and profile signature sent and added to the customer timeline.' };
  } catch (error) {
    return { ok: false, message: safeSalesError(error) };
  }
}

export async function sendStarkLeadWhatsAppTemplate(formData: FormData): Promise<SalesMessageActionResult> {
  try {
    const workspace = await requireStarkSalesAccess();
    const leadId = clean(formData.get('leadId'));
    if (!leadId) throw new Error('Lead is required.');
    const preset = approvedFollowUpTemplate();
    const db = createAdminSupabaseClient() as any;
    if (!db) throw new Error('Database admin client unavailable.');
    const row = await loadLeadInboundRow(db, workspace.organization!.id, leadId);
    await assertLeadOwner(db, workspace, leadId);
    const recipient = resolveWhatsAppRecipient(row);
    await persistResolvedRecipient(db, workspace.organization!.id, row, recipient);
    const customerName = clean(row.person_name || row.contact_name) || 'Customer';
    const senderSignature = await loadSenderSignature(db, workspace);
    const context = `${salesFollowUpContext(row)}\n\n${profileSignatureText(senderSignature)}`;
    const callbackData = JSON.stringify({ source: 'setu_flow_lead_detail', intake_id: row.id, lead_id: leadId, actor_user_id: workspace.user!.id, mode: 'template_restart' });
    const bodyValues = approvedFollowUpBodyValues(preset.templateName, customerName, context);
    await assertCurrentOutboundOwner(db, workspace, row.id, leadId);
  const reservation = await reserveInboundSend(db, workspace, row.id, `template:${preset.templateName}:${bodyValues.join('|')}`, 300);
    let result: { id: string; message: string | null };
    try {
      result = await sendInteraktTemplate({ countryCode: recipient.countryCode, phoneNumber: recipient.phoneNumber, templateName: preset.templateName, languageCode: preset.languageCode, bodyValues, callbackData });
      await finishInboundSend(db, workspace, reservation, 'sent', result.id);
    } catch (error) {
      await finishInboundSend(db, workspace, reservation, 'uncertain').catch(() => {});
      throw error;
    }
    await recordOutboundMessage({ db, workspace, row, result, messageType: 'Template', messageText: `WhatsApp approved follow-up\n\n${profileSignatureText(senderSignature)}`, callbackData, payload: { mode: 'template_restart', lead_id: leadId, templateName: preset.templateName, languageCode: preset.languageCode, bodyValues } });
    revalidatePath(`/leads/${leadId}`);
    return { ok: true, message: 'Approved WhatsApp follow-up sent with profile signature. Free-text messaging will reopen after the customer replies.' };
  } catch (error) {
    return { ok: false, message: safeSalesError(error) };
  }
}

export async function logStarkExternalEmailSent(formData: FormData): Promise<SalesMessageActionResult> {
  try {
    const workspace = await requireStarkSalesAccess();
    const leadId = clean(formData.get('leadId'));
    const toEmail = clean(formData.get('toEmail')).toLowerCase();
    const subject = clean(formData.get('subject'));
    const body = clean(formData.get('body'));
    if (!leadId || !toEmail || !body) throw new Error('Lead, recipient and email body are required.');
    const db = createAdminSupabaseClient() as any;
    if (!db) throw new Error('Database admin client unavailable.');
    const { data: lead } = await db.from('leads').select('id,email').eq('organization_id', workspace.organization!.id).eq('id', leadId).maybeSingle();
    if (!lead?.id) throw new Error('Lead not found.');
    if (clean(lead.email).toLowerCase() !== toEmail) throw new Error('Email recipient no longer matches this lead. Refresh before logging.');
    const now = new Date().toISOString();
    const { error } = await db.from('communications').insert({ organization_id: workspace.organization!.id, lead_id: leadId, related_entity: 'lead', related_id: leadId, communication_type: 'follow_up', direction: 'outbound', channel: 'email', subject: subject || null, body, status: 'sent', sent_at: now, created_by: workspace.user!.id, email_delivery_status: 'external_unverified', metadata: { source: 'lead_detail_mailto', to_email: toEmail, delivery_note: 'User confirmed this email was sent from an external email client; provider delivery is not verified by Setu Flow.' } });
    if (error) throw error;
    revalidatePath(`/leads/${leadId}`);
    return { ok: true, message: 'Email recorded in the customer timeline. Delivery is marked external/unverified.' };
  } catch (error) {
    return { ok: false, message: safeSalesError(error) };
  }
}

async function performStarkInteraktSalesFollowUp(formData: FormData) {
  const workspace = await requireStarkSalesAccess();
  const organizationId = workspace.organization!.id;
  const rowId = clean(formData.get('rowId'));
  if (!rowId) throw new Error('Inbound inquiry is required.');
  assertDraftContext(formData, rowId);
  const preset = approvedFollowUpTemplate();
  const db = createAdminSupabaseClient() as any;
  if (!db) throw new Error('Database admin client unavailable.');
  const row = await loadInboundRow(db, organizationId, rowId);
  assertInboundOwner(workspace, row);
  const recipient = resolveWhatsAppRecipient(row);
  await persistResolvedRecipient(db, organizationId, row, recipient);
  const customerName = clean(row.person_name || row.contact_name) || 'Customer';
  const senderSignature = await loadSenderSignature(db, workspace);
  const context = `${salesFollowUpContext(row)}\n\n${profileSignatureText(senderSignature)}`;
  const callbackData = JSON.stringify({ source: 'setu_flow_inbound_sales', intake_id: row.id, actor_user_id: workspace.user!.id, mode: 'template_restart' });
  const bodyValues = approvedFollowUpBodyValues(preset.templateName, customerName, context);
  await assertCurrentOutboundOwner(db, workspace, row.id);
  const reservation = await reserveInboundSend(db, workspace, row.id, `template:${preset.templateName}:${bodyValues.join('|')}`, 300);
  let result: { id: string; message: string | null };
  try {
    result = await sendInteraktTemplate({ countryCode: recipient.countryCode, phoneNumber: recipient.phoneNumber, templateName: preset.templateName, languageCode: preset.languageCode, bodyValues, callbackData });
    await finishInboundSend(db, workspace, reservation, 'sent', result.id);
  } catch (error) {
    await finishInboundSend(db, workspace, reservation, 'uncertain').catch(() => {});
    throw error;
  }
  await recordOutboundMessage({ db, workspace, row, result, messageType: 'Template', messageText: `WhatsApp approved follow-up\n\n${profileSignatureText(senderSignature)}`, callbackData, payload: { templateName: preset.templateName, languageCode: preset.languageCode, bodyValues } });
  revalidateInboundWork(organizationId);
}

export async function sendStarkInteraktSalesFollowUp(formData: FormData): Promise<SalesMessageActionResult> {
  try {
    await performStarkInteraktSalesFollowUp(formData);
    return { ok: true, message: 'Approved WhatsApp follow-up sent with profile signature.' };
  } catch (error) {
    return { ok: false, message: safeSalesError(error) };
  }
}
