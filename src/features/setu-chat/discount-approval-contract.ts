import { isSetuChatPreview } from './pilot';

export function isSetuChatDiscountApprovalsPreview(
  environment = process.env.VERCEL_ENV,
  chatEnabled = process.env.SETU_CHAT_PILOT_ENABLED,
  approvalsEnabled = process.env.SETU_CHAT_DISCOUNT_APPROVALS_ENABLED,
) {
  return isSetuChatPreview(environment, chatEnabled) && approvalsEnabled === '1';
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
