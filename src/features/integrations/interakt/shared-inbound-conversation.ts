import 'server-only';

import { createClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/lib/workspace/auth';
import { reconcileInteraktConversation } from './conversation-reconciliation';

const STARK_PACKMATE_ORG_ID = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const STARK_PACKMATE_SLUG = 'starkpackmate';
const SUPPORTED_INBOUND_PROVIDERS = ['interakt', 'indiamart'];

const clean = (value: unknown) => String(value ?? '').trim();
const digits = (value: unknown) => clean(value).replace(/[^0-9]/g, '');

function normalizedPhone(row: any) {
  const full = digits(row?.full_phone_number);
  if (full) return full;
  const local = digits(row?.phone_number);
  if (!local) return '';
  if (local.length === 10) return `91${local}`;
  return local;
}

function normalizeIndiaMartMessage(value: unknown) {
  return clean(value)
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/\r/g, '')
    .replace(/\n\s+/g, '\n')
    .trim();
}

function messageTimestamp(message: any) {
  const value = message?.received_at || message?.sent_at || message?.created_at;
  const timestamp = value ? new Date(String(value)).getTime() : Number.NaN;
  return Number.isFinite(timestamp) ? timestamp : 0;
}

export async function readSharedInboundConversation(intakeId: string, options?: { exactIntakeOnly?: boolean }) {
  const workspace = await requireWorkspace();
  const organization = workspace.organization;
  const isStark = organization?.id === STARK_PACKMATE_ORG_ID || String(organization?.slug ?? '').toLowerCase() === STARK_PACKMATE_SLUG;
  if (!isStark || !organization) throw new Error('This inbound connector is restricted to Stark Packmate.');

  const db: any = await createClient();
  const { data: selected, error: selectedError } = await db
    .from('lead_intake_staging')
    .select('id,organization_id,source_provider,full_phone_number,phone_number,person_name,contact_name,first_inquiry_at,source_created_at,traits')
    .eq('organization_id', organization.id)
    .eq('id', intakeId)
    .in('source_provider', SUPPORTED_INBOUND_PROVIDERS)
    .maybeSingle();

  if (selectedError || !selected?.id) {
    return { messages: [], answers: [], unresolvedQuotes: 0, customerQuotes: 0, historyLimited: false, error: selectedError?.message ?? 'Inbound inquiry not found.' };
  }

  const selectedPhone = normalizedPhone(selected);
  let relatedRows: any[] = [selected];
  let relatedHistoryLimited = false;
  let relatedError: string | null = null;
  if (selectedPhone && !options?.exactIntakeOnly) {
    const { data, error } = await Promise.resolve(db.rpc('stark_inbound_related_phone_rows', {
      p_organization_id: organization.id,
      p_phone: selectedPhone,
    })).catch(() => ({ data: null, error: true }));
    if (error || !Array.isArray(data)) {
      // The selected inquiry is still authorized. Preserve its visible history,
      // but never imply that an unsuccessful lookup proved no related history.
      relatedHistoryLimited = true;
      relatedError = 'Related conversation history is temporarily unavailable.';
    } else {
      relatedHistoryLimited = data.length > 100;
      relatedRows = data.slice(0, 100).filter((row: any) => row?.id && normalizedPhone(row) === selectedPhone);
      if (relatedRows.length !== Math.min(data.length, 100) || (!relatedHistoryLimited && !relatedRows.some(row => row.id === selected.id))) {
        relatedHistoryLimited = true;
        relatedError = 'Related conversation history is temporarily incomplete.';
      }
      if (!relatedRows.some(row => row.id === selected.id)) relatedRows.push(selected);
    }
  }

  const intakeIds = [...new Set(relatedRows.map((row: any) => String(row.id)).filter(Boolean))];
  const [messagesResult, answersResult] = await Promise.all([
    db.from('lead_intake_messages').select('*').eq('organization_id', organization.id).in('intake_id', intakeIds).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(501),
    db.from('lead_intake_workflow_answers').select('*').eq('organization_id', organization.id).in('intake_id', intakeIds).order('answered_at', { ascending: true }).limit(501),
  ]);

  const receivedRows = messagesResult.data ?? [];
  const messages = receivedRows.slice(0, 500);

  const answerRows = answersResult.data ?? [];
  const answers = answerRows.slice(0, 500);

  // Interakt workflow webhooks historically stored the customer answer but not the bot prompt.
  // Reconstruct those prompts so the sales view shows the actual back-and-forth conversation.
  const existingWorkflowPromptIds = new Set(
    messages
      .filter((message: any) => message.event_type === 'workflow_prompt')
      .map((message: any) => String(message.external_message_id ?? ''))
  );
  for (const answer of answers) {
    const payload = answer?.raw_payload && typeof answer.raw_payload === 'object' ? answer.raw_payload as Record<string, any> : {};
    const question = payload.question && typeof payload.question === 'object' ? payload.question as Record<string, any> : {};
    const questionId = clean(question.id || answer.question_id);
    const questionText = clean(question.message || answer.question_text);
    if (!questionId || !questionText) continue;
    const externalId = `workflow-question:${questionId}`;
    if (existingWorkflowPromptIds.has(externalId)) continue;
    const sentAt = clean(question.created_at_utc) || answer.answered_at || selected.first_inquiry_at || selected.source_created_at;
    messages.push({
      id: `synthetic:${externalId}`,
      intake_id: answer.intake_id,
      provider: 'interakt',
      external_message_id: externalId,
      event_type: 'workflow_prompt',
      direction: 'outbound',
      actor_type: 'bot',
      actor_name: 'Stark Packmate Bot',
      message_type: clean(question.message_type) || 'WorkflowPrompt',
      message_text: questionText,
      media_url: null,
      intelligence: null,
      received_at: null,
      sent_at: sentAt,
      status: 'sent',
      created_at: sentAt,
    });
    existingWorkflowPromptIds.add(externalId);
  }

  if (String(selected.source_provider).toLowerCase() === 'indiamart') {
    for (const row of relatedRows.filter((item: any) => String(item.source_provider).toLowerCase() === 'indiamart')) {
      const traits = row.traits && typeof row.traits === 'object' ? row.traits as Record<string, unknown> : {};
      const inquiryText = normalizeIndiaMartMessage(traits.query_message);
      const queryType = clean(traits.query_type).toUpperCase();
      const hasSynthetic = messages.some((message: any) => message.event_type === 'indiamart_enquiry' && message.intake_id === row.id);
      if (!inquiryText || hasSynthetic) continue;
      messages.push({
        id: `indiamart:${row.id}:enquiry`,
        intake_id: row.id,
        provider: 'indiamart',
        event_type: 'indiamart_enquiry',
        direction: 'inbound',
        actor_type: 'customer',
        actor_name: row.person_name || row.contact_name || 'Customer',
        message_type: queryType === 'P' ? 'Buyer Call' : 'Inquiry',
        message_text: inquiryText,
        media_url: null,
        intelligence: null,
        received_at: row.first_inquiry_at || row.source_created_at,
        sent_at: null,
        status: 'received',
        created_at: row.first_inquiry_at || row.source_created_at,
      });
    }
  }

  messages.sort((a: any, b: any) => messageTimestamp(a) - messageTimestamp(b));
  const phones = new Map<string, string>(relatedRows.map(row => [String(row.id), normalizedPhone(row)]));
  return {
    ...reconcileInteraktConversation(messages, phones),
    historyLimited: relatedHistoryLimited || receivedRows.length > 500 || answerRows.length > 500 || Boolean(messagesResult.error || answersResult.error),
    answers,
    error: relatedError ?? messagesResult.error?.message ?? answersResult.error?.message ?? null,
  };
}
