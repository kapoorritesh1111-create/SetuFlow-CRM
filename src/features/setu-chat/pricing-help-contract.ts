import { CHAT_CONVERSATION_ID } from './pilot';

export type PricingHelpCase = {
  caseId: string;
  conversationId: string;
  question: string;
  status: 'sent' | 'answered';
  answer?: string;
};

export function parsePricingHelpCases(payload: unknown): PricingHelpCase[] {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap((value: unknown) => {
    if (!value || typeof value !== 'object') return [];
    const row = value as Record<string, unknown>;
    if (typeof row.caseId !== 'string' || !CHAT_CONVERSATION_ID.test(row.caseId) ||
        typeof row.conversationId !== 'string' || !CHAT_CONVERSATION_ID.test(row.conversationId) ||
        typeof row.question !== 'string' || (row.status !== 'sent' && row.status !== 'answered')) return [];
    return [{
      caseId: row.caseId, conversationId: row.conversationId, question: row.question,
      status: row.status, ...(row.status === 'answered' && typeof row.answer === 'string' ? { answer: row.answer } : {}),
    }];
  });
}
