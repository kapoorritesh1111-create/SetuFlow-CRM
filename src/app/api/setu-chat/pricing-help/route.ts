import { NextResponse } from 'next/server';
import { canUseStarkChatProductionPilot, CHAT_CONVERSATION_ID, isSetuChatPricingHelpEnabled, STARK_CHAT_ORG } from '@/features/setu-chat/pilot';
import { parsePricingHelpApprovedUnit } from '@/features/setu-chat/pricing-help-contract';
import { getChatPricingHelpAccess, guruRequestOriginOk } from '@/lib/setu-guru/learning-access.server';
import { parseGuruExpertInput } from '@/lib/setu-guru/learning-expert.server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };
const json = (value: unknown, status = 200) => NextResponse.json(value, { status, headers });

type CaseRow = { case_id: string; conversation_id: string; question: string; answer: string | null };
type OpenRow = { case_id: string | null; conversation_id: string | null; message_id: string | null; approved_unit?: unknown };

async function accessForPricingHelp() {
  const access = await getChatPricingHelpAccess();
  return access?.organizationId === STARK_CHAT_ORG && canUseStarkChatProductionPilot(access.userId)
    && canUseStarkChatProductionPilot(access.expertUserId) ? access : null;
}

export async function GET() {
  if (!isSetuChatPricingHelpEnabled()) return json({}, 404);
  const access = await accessForPricingHelp();
  if (!access) return json({}, 403);
  const { data, error } = await access.service.rpc('app_s52_list_chat_pricing_help', {
    p_organization_id: access.organizationId, p_actor: access.userId,
  });
  if (error || !Array.isArray(data)) return json({ error: 'Pricing Help is temporarily unavailable.' }, 503);
  return json({
    userId: access.userId, isExpert: access.expertUserId === access.userId, mode: 'learning',
    cases: (data as CaseRow[]).map(row => ({
      caseId: row.case_id, conversationId: row.conversation_id, question: row.question,
      status: row.answer ? 'answered' : 'sent', ...(row.answer ? { answer: row.answer } : {}),
    })),
  });
}

export async function POST(request: Request) {
  if (!isSetuChatPricingHelpEnabled()) return json({}, 404);
  const fetchSite = request.headers.get('sec-fetch-site');
  if (!guruRequestOriginOk(request) || (process.env.VERCEL_ENV === 'production' && (
    !request.headers.get('origin') || (fetchSite !== null && fetchSite !== 'same-origin')
  ))) return json({}, 403);
  const access = await accessForPricingHelp();
  if (!access || access.userId === access.expertUserId) return json({}, 403);
  const input = parseGuruExpertInput(await request.json().catch(() => null));
  if (!input) return json({ error: 'Enter a valid pricing question.' }, 400);

  // Do not forward caller contextPath, organization, participant, nor expert IDs.
  // The existing expert transaction validates the configured Akshay account and daily limit.
  const useApprovedAnswers = process.env.VERCEL_ENV === 'production'
    || process.env.SETU_CHAT_PRICING_HELP_APPROVED_ANSWERS_PREVIEW_ENABLED === '1';
  const { data, error } = await access.service.rpc(useApprovedAnswers
    ? 'app_s54_submit_chat_pricing_help' : 'app_s52_open_chat_pricing_help', {
    p_organization_id: access.organizationId, p_requester_id: access.userId,
    p_expert_id: access.expertUserId, p_request_id: input.requestId, p_question: input.question,
  });
  const row = (data as OpenRow[] | null)?.[0];
  if (error || !row) {
    if (error?.code === '54000') return json({ error: 'Daily new-question limit reached.' }, 429);
    if (error?.code === '42501') return json({}, 403);
    if (error?.code === '23505') return json({ error: 'This request ID was already used.' }, 409);
    if (error?.code === '22023') return json({ error: 'Enter a valid pricing question.' }, 400);
    return json({ error: 'Your question could not be confirmed. Please retry.' }, 503);
  }
  const unit = useApprovedAnswers ? parsePricingHelpApprovedUnit(row.approved_unit) : null;
  if (unit && row.case_id === null && row.conversation_id === null && row.message_id === null) {
    return json({ kind: 'approved_unit', unit });
  }
  if (row.approved_unit != null || !row.case_id || !CHAT_CONVERSATION_ID.test(row.case_id)
    || !row.conversation_id || !CHAT_CONVERSATION_ID.test(row.conversation_id)
    || !row.message_id || !CHAT_CONVERSATION_ID.test(row.message_id)) {
    return json({ error: 'Your question could not be confirmed. Please retry.' }, 503);
  }
  await import('@/lib/notifications/setu-chat-push.server').then(({ sendSetuChatPricingPush }) =>
    sendSetuChatPricingPush(access.service, { organizationId: access.organizationId, actorId: access.userId,
      expertId: access.expertUserId, conversationId: row.conversation_id!, messageId: row.message_id! })).catch(() => {});
  return json({ kind: 'routed', caseId: row.case_id, conversationId: row.conversation_id, messageId: row.message_id }, 201);
}
