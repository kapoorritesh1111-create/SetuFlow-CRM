import 'server-only';

import { createClient } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/service-role';
import { getWorkspaceAccess } from '@/lib/workspace/auth';
import { canShareStarkCustomerQuote } from '@/lib/workspace/permissions';
import { sendSetuChatApprovalPush } from '@/lib/notifications/setu-chat-push.server';
import { canUseStarkChatProductionPilot, CHAT_CONVERSATION_ID, STARK_CHAT_ORG } from './pilot';
import { isSetuChatDiscountApprovalsEnabled, type ChatDiscountApprovalCommand, type ChatDiscountStatus, type DiscountApprovalSummary, type DiscountApprovalThreadModel } from './discount-approval-contract';

const fingerprintPattern = /^[a-f0-9]{64}$/;
function uuid(value: unknown): value is string { return typeof value === 'string' && CHAT_CONVERSATION_ID.test(value); }

export async function getDiscountChatContext() {
  if (!isSetuChatDiscountApprovalsEnabled()) return null;
  const workspace = await getWorkspaceAccess();
  const member = workspace.membership as typeof workspace.membership & { is_internal_support?: boolean };
  const id = workspace.user?.id;
  if (!id || !canUseStarkChatProductionPilot(id) || workspace.organization?.id !== STARK_CHAT_ORG || member?.user_id !== id ||
    member?.organization_id !== STARK_CHAT_ORG || member.is_active !== true || member.is_internal_support !== false) return null;

  const admin = createServiceRoleClient();
  if (!admin) return null;
  const service = admin as any;
  const { data: assignment, error } = await service.from('stark_quote_discount_approvers')
    .select('user_id').eq('organization_id', STARK_CHAT_ORG).maybeSingle();
  if (error) throw new Error('Discount reviewer unavailable');
  const reviewerId = uuid(assignment?.user_id) ? assignment.user_id : undefined;
  if (process.env.VERCEL_ENV === 'production' && !canUseStarkChatProductionPilot(reviewerId)) return null;
  return { id, reviewerId, roles: workspace.currentRoles, service, user: await createClient() };
}

type Context = NonNullable<Awaited<ReturnType<typeof getDiscountChatContext>>>;

async function assertQuoteVisible(context: Context, quoteId: string, leadId: string) {
  if (!uuid(quoteId) || !uuid(leadId)) return null;
  const [quote, lead] = await Promise.all([
    context.user.from('quotes').select('id,current_version_id').eq('organization_id', STARK_CHAT_ORG)
      .eq('id', quoteId).eq('lead_id', leadId).maybeSingle(),
    context.user.from('leads').select('id').eq('organization_id', STARK_CHAT_ORG).eq('id', leadId).maybeSingle(),
  ]);
  return quote.error || lead.error || !quote.data || !lead.data ? null : quote.data as { id: string; current_version_id: string | null };
}

export async function requestDiscountCard(quoteId: string, leadId: string, fingerprint: string) {
  if (!fingerprintPattern.test(fingerprint)) return null;
  const ctx = await getDiscountChatContext();
  if (!ctx || !canShareStarkCustomerQuote(STARK_CHAT_ORG, ctx.roles) ||
      !await assertQuoteVisible(ctx, quoteId, leadId)) return null;

  const { data, error } = await ctx.service.rpc('app_s52_post_stark_chat_discount_card', {
    p_org: STARK_CHAT_ORG, p_quote: quoteId, p_lead: leadId, p_actor: ctx.id, p_fingerprint: fingerprint,
  });
  const row = Array.isArray(data) ? data[0] : null;
  if (error || !row || !uuid(row.card_id) || !uuid(row.reviewer_user_id)) return null;
  if (row.first_post === true) {
    // The card and request committed atomically. A missing or unavailable phone
    // subscription never rolls back the request or affects a retry.
    await sendSetuChatApprovalPush(ctx.service, {
      organizationId: STARK_CHAT_ORG, approverUserId: row.reviewer_user_id, approvalId: row.card_id,
    }).catch(() => {});
  }
  return { id: row.card_id as string };
}

type CardRow = {
  id: string; requester_id: string; reviewer_id: string; quote_id: string; lead_id: string;
  snapshot: { quote_number?: unknown; version?: unknown; valid_until?: unknown; terms?: unknown; lines?: unknown };
  posted_at: string; read_at: string | null;
};
type DecisionRow = {
  id: string; quote_id: string; quote_version_id: string; source_fingerprint: string;
  status: ChatDiscountStatus; decided_at: string | null; approval_cap: number | string;
};
function cardSelect(ctx: Context) {
  // Active reviewer and requester are the only possible viewers. An admin or
  // Support account is not a substitute for either participant.
  const participant = ctx.id === ctx.reviewerId ? `requester_id.eq.${ctx.id},reviewer_id.eq.${ctx.id}` : `requester_id.eq.${ctx.id}`;
  return ctx.service.from('stark_chat_discount_cards')
    .select('id,requester_id,reviewer_id,quote_id,lead_id,snapshot,posted_at,read_at')
    .eq('organization_id', STARK_CHAT_ORG).or(participant);
}
function num(value: unknown): number | null {
  return (typeof value === 'number' || (typeof value === 'string' && value.trim())) && Number.isFinite(Number(value)) ? Number(value) : null;
}
function summarize(ctx: Context, card: CardRow, decision: DecisionRow): DiscountApprovalSummary {
  const isReviewer = ctx.id === ctx.reviewerId && ctx.id === card.reviewer_id && ctx.id !== card.requester_id;
  return {
    id: card.id,
    quoteNumber: typeof card.snapshot.quote_number === 'string' ? card.snapshot.quote_number : 'Quote',
    version: num(card.snapshot.version),
    status: decision.status,
    unread: isReviewer && !card.read_at && decision.status === 'pending',
    postedAt: card.posted_at,
    canDecide: isReviewer && decision.status === 'pending',
  };
}

export async function listDiscountApprovalConversations(ctx: Context) {
  const { data, error } = await cardSelect(ctx).order('posted_at', { ascending: false }).limit(50);
  if (error) throw new Error('Approval conversations unavailable');
  const rows = (data ?? []) as CardRow[];
  if (!rows.length) return [];

  const [decisionResult, quoteResult, leadResult] = await Promise.all([
    ctx.service.from('stark_quote_discount_decisions').select('id,quote_id,quote_version_id,status')
      .eq('organization_id', STARK_CHAT_ORG).in('id', rows.map(row => row.id)),
    ctx.user.from('quotes').select('id,lead_id').eq('organization_id', STARK_CHAT_ORG).in('id', [...new Set(rows.map(row => row.quote_id))]),
    ctx.user.from('leads').select('id').eq('organization_id', STARK_CHAT_ORG).in('id', [...new Set(rows.map(row => row.lead_id))]),
  ]);
  if (decisionResult.error || quoteResult.error || leadResult.error) throw new Error('Approval conversations unavailable');
  const decisions = new Map<string, DecisionRow>(((decisionResult.data ?? []) as DecisionRow[]).map(d => [d.id, d]));
  const visibleQuotes = (quoteResult.data ?? []) as { id: string; lead_id: string | null }[];
  const visibleLeads = (leadResult.data ?? []) as { id: string }[];
  const quotes = new Map(visibleQuotes.map(q => [q.id, q.lead_id]));
  const leads = new Set(visibleLeads.map(l => l.id));
  return rows.flatMap(row => {
    const decision = decisions.get(row.id);
    return decision?.quote_id === row.quote_id && quotes.get(row.quote_id) === row.lead_id && leads.has(row.lead_id)
      ? [summarize(ctx, row, decision)] : [];
  });
}

async function readCard(ctx: Context, cardId: string) {
  if (!uuid(cardId)) return null;
  const { data, error } = await cardSelect(ctx).eq('id', cardId).maybeSingle();
  if (error) throw new Error('Approval conversation unavailable');
  const card = data as CardRow | null;
  if (!card) return null;
  const quote = await assertQuoteVisible(ctx, card.quote_id, card.lead_id);
  if (!quote) return null;
  const decisionResult = await ctx.service.from('stark_quote_discount_decisions')
    .select('id,quote_id,quote_version_id,source_fingerprint,status,decided_at,approval_cap')
    .eq('organization_id', STARK_CHAT_ORG).eq('quote_id', card.quote_id).eq('id', card.id).maybeSingle();
  if (decisionResult.error) throw new Error('Approval decision unavailable');
  const decision = decisionResult.data as DecisionRow | null;
  return decision ? { card, quote, decision } : null;
}

export async function getDiscountApprovalReceiptHref(cardId: string, quoteId: string, leadId: string) {
  const ctx = await getDiscountChatContext();
  const row = ctx ? await readCard(ctx, cardId) : null;
  return row && row.card.requester_id === ctx?.id && row.card.quote_id === quoteId && row.card.lead_id === leadId
    ? `/setu-chat/inbox?approval=${encodeURIComponent(row.card.id)}` : null;
}

export async function getDiscountApprovalThread(ctx: Context, cardId: string): Promise<DiscountApprovalThreadModel | null> {
  const row = await readCard(ctx, cardId);
  if (!row) return null;
  const { card, decision, quote } = row;
  let stale = quote.current_version_id !== decision.quote_version_id;
  if (!stale) {
    const [review, policy] = await Promise.all([
      ctx.service.rpc('app_stark_quote_discount_review', {
        p_org: STARK_CHAT_ORG, p_quote: card.quote_id, p_lead: card.lead_id, p_actor: ctx.id,
        p_command: 'status', p_expected_fingerprint: null,
      }),
      ctx.service.from('stark_pricing_discount_policy').select('approval_threshold_percent')
        .eq('organization_id', STARK_CHAT_ORG).maybeSingle(),
    ]);
    if (review.error || policy.error) throw new Error('Approval decision unavailable');
    // The canonical transaction binds both the quote fingerprint AND its policy
    // cap. Identical amounts can have two pending snapshots when policy changes.
    // This is a presentation guard only; the RPC checks the live cap under lock.
    const rawCap = policy.data?.approval_threshold_percent;
    const configuredCap = rawCap == null ? 5 : num(rawCap);
    const currentCap = configuredCap === null ? null : Math.min(5, Math.max(0, configuredCap));
    stale = currentCap === null || num(decision.approval_cap) !== currentCap ||
      review.data?.[0]?.review_status !== decision.status || review.data?.[0]?.fingerprint !== decision.source_fingerprint;
  }
  const summary = summarize(ctx, card, decision);
  return {
    ...summary,
    canDecide: summary.canDecide && !stale,
    validUntil: typeof card.snapshot.valid_until === 'string' ? card.snapshot.valid_until : null,
    terms: typeof card.snapshot.terms === 'string' ? card.snapshot.terms : null,
    stale,
    decidedAt: decision.decided_at,
    lines: Array.isArray(card.snapshot.lines) ? card.snapshot.lines.map(line => ({
      product: String(line.product || 'Quote item'), quantity: num(line.quantity), currency: String(line.currency || ''),
      unitPrice: num(line.unit_price), discountPercent: num(line.discount_percent),
    })) : [],
  };
}

export async function changeDiscountApprovalThread(ctx: Context, cardId: string, command: ChatDiscountApprovalCommand) {
  const row = await readCard(ctx, cardId);
  if (!row || row.card.reviewer_id !== ctx.id || ctx.reviewerId !== ctx.id || row.card.requester_id === ctx.id) return null;
  if (command === 'read') {
    const { error } = await ctx.service.rpc('app_s52_mark_stark_chat_discount_card_read', {
      p_org: STARK_CHAT_ORG, p_card: cardId, p_actor: ctx.id,
    });
    return error ? { ok: false } : { ok: true };
  }
  if (row.quote.current_version_id !== row.decision.quote_version_id) return { ok: false };
  const { data, error } = await ctx.service.rpc('app_s52_decide_stark_chat_discount_card', {
    p_org: STARK_CHAT_ORG, p_card: cardId, p_actor: ctx.id, p_command: command,
  });
  const expected = command === 'approve' ? 'approved' : 'rejected';
  return error || data !== expected ? { ok: false } : { ok: true, path: `/leads/${row.card.lead_id}/quote` };
}
