import { CHAT_CONVERSATION_ID, isSetuChatCoreEnabled, isSetuChatPreview } from './pilot';

export function isSetuChatDiscountApprovalsPreview(
  environment = process.env.VERCEL_ENV,
  chatEnabled = process.env.SETU_CHAT_PILOT_ENABLED,
  approvalsEnabled = process.env.SETU_CHAT_DISCOUNT_APPROVALS_ENABLED,
) {
  return isSetuChatPreview(environment, chatEnabled) && approvalsEnabled === '1';
}

/** Preview and Production are independently enabled; a Preview flag cannot arm Production. */
export function isSetuChatDiscountApprovalsEnabled(
  environment = process.env.VERCEL_ENV,
  chatPreviewEnabled = process.env.SETU_CHAT_PILOT_ENABLED,
  approvalsPreviewEnabled = process.env.SETU_CHAT_DISCOUNT_APPROVALS_ENABLED,
  chatProductionEnabled = process.env.SETU_CHAT_PRODUCTION_ENABLED,
  approvalsProductionEnabled = process.env.SETU_CHAT_DISCOUNT_APPROVALS_PRODUCTION_ENABLED,
) {
  return isSetuChatDiscountApprovalsPreview(environment, chatPreviewEnabled, approvalsPreviewEnabled)
    || (environment === 'production' && approvalsProductionEnabled === '1' &&
      isSetuChatCoreEnabled(environment, chatPreviewEnabled, chatProductionEnabled));
}

export type ChatDiscountApprovalCommand = 'approve' | 'reject' | 'read';

/** Only the explicit button action on a persisted card can request a decision. */
export function readDiscountApprovalAction(value: unknown): { id: string; command: ChatDiscountApprovalCommand } | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const { id, command, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length !== 0 || typeof id !== 'string' || !CHAT_CONVERSATION_ID.test(id)) return null;
  return command === 'approve' || command === 'reject' || command === 'read' ? { id, command } : null;
}

export type ChatDiscountStatus = 'pending' | 'approved' | 'rejected';

export type DiscountApprovalSummary = {
  id: string;
  quoteNumber: string;
  version: number | null;
  status: ChatDiscountStatus;
  unread: boolean;
  postedAt: string;
  canDecide: boolean;
};

export type DiscountApprovalThreadModel = DiscountApprovalSummary & {
  validUntil: string | null;
  terms: string | null;
  stale: boolean;
  decidedAt: string | null;
  lines: { product: string; quantity: number | null; currency: string; unitPrice: number | null; discountPercent: number | null }[];
};
