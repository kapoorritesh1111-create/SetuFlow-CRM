import 'server-only';
import { createServiceRoleClient } from '@/lib/supabase/service-role';

export const EXPERT_USER_NAME = 'Akshay';
export const EXPERT_CASE_ENTITY = 'guru_expert';
const REQUEST_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

const ALLOWED_CONTEXT_PATHS = new Set([
  '/setu-guru', '/mobile/guru', '/dashboard', '/leads', '/leads/inbound',
  '/quotes', '/orders', '/reports', '/analytics',
]);

export function guruExpertChatHref(conversationId: string) {
  return `/setu-guru?chat=open&conversation_id=${encodeURIComponent(conversationId)}`;
}

type ExpertInput = { requestId: string; question: string; contextPath: string | null };

export function parseGuruExpertInput(raw: unknown): ExpertInput | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { requestId, question, contextPath } = raw as Record<string, unknown>;
  if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId) || typeof question !== 'string') return null;
  const cleaned = question.replace(/\r\n/g, '\n').trim();
  if (cleaned.length < 2 || cleaned.length > 3000 || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(cleaned)) return null;
  return { requestId, question: cleaned, contextPath: typeof contextPath === 'string' && ALLOWED_CONTEXT_PATHS.has(contextPath) ? contextPath : null };
}

export type GuruExpertAccess = {
  organizationId: string;
  userId: string;
  expertUserId: string | null;
};
type ExpertCaseRow = { case_id: string; conversation_id: string; message_id: string };
type ExpertListRow = { case_id: string; conversation_id: string; question: string; answer: string | null; context_path: string | null };

export async function openGuruExpertCase(access: GuruExpertAccess, input: ExpertInput) {
  const service = createServiceRoleClient();
  if (!service || !access.expertUserId || access.expertUserId === access.userId) {
    return { ok: false as const, status: 403, error: 'Expert escalation is not available for this account.' };
  }
  const { data, error } = await service.rpc('app_s52_open_guru_expert_case', {
    p_organization_id: access.organizationId,
    p_requester_id: access.userId,
    p_expert_id: access.expertUserId,
    p_request_id: input.requestId,
    p_question: input.question,
    p_context_path: input.contextPath,
  });
  const row = (data as ExpertCaseRow[] | null)?.[0];
  if (error || !row) {
    if (error?.code === '23505') return { ok: false as const, status: 409, error: 'This question request was already used.' };
    if (error?.code === '42501') return { ok: false as const, status: 403, error: 'Expert escalation is no longer available for this account.' };
    if (error?.code === '22023') return { ok: false as const, status: 400, error: 'Enter a valid question.' };
    if (error?.code === '54000') return { ok: false as const, status: 429, error: 'You’ve reached the daily limit for new expert questions. Existing DMs are still available.' };
    return { ok: false as const, status: 503, error: 'Expert chat is temporarily unavailable.' };
  }
  return {
    ok: true as const, caseId: row.case_id, conversationId: row.conversation_id,
    messageId: row.message_id, href: guruExpertChatHref(row.conversation_id),
  };
}

export async function listGuruExpertCases(access: GuruExpertAccess) {
  const service = createServiceRoleClient();
  if (!service) return null;
  const { data, error } = await service.rpc('app_s52_list_guru_expert_cases', {
    p_organization_id: access.organizationId,
    p_user_id: access.userId,
  });
  if (error) return null;
  return ((data ?? []) as ExpertListRow[]).map((row) => ({
    caseId: row.case_id, href: guruExpertChatHref(row.conversation_id),
    question: row.question, status: row.answer ? 'answered' as const : 'asked' as const,
    ...(row.answer ? { answer: row.answer } : {}),
    ...(row.context_path ? { contextPath: row.context_path } : {}),
  }));
}

export async function postGuruExpertReply(access: GuruExpertAccess, input: { caseId: string; requestId: string; answer: string }) {
  const service = createServiceRoleClient();
  if (!service || access.expertUserId !== access.userId) {
    return { ok: false as const, status: 403, error: 'Only the case expert can send a reply.' };
  }
  const { data, error } = await service.rpc('app_s52_reply_guru_expert_case', {
    p_organization_id: access.organizationId,
    p_actor: access.userId,
    p_case: input.caseId,
    p_reply_id: input.requestId,
    p_answer: input.answer,
  });
  const row = (data as { conversation_id: string; message_id: string }[] | null)?.[0];
  if (error || !row) {
    if (error?.code === '23505') return { ok: false as const, status: 409, error: 'This reply request was already used.' };
    if (error?.code === '42501') return { ok: false as const, status: 403, error: 'Reply access could not be verified.' };
    if (error?.code === '22023') return { ok: false as const, status: 400, error: 'Enter a valid reply.' };
    return { ok: false as const, status: 503, error: 'Your reply could not be saved. Try again.' };
  }
  return { ok: true as const, messageId: row.message_id, href: guruExpertChatHref(row.conversation_id) };
}
