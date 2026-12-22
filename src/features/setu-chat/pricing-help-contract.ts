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


const APPROVED_UNIT_COPY = {
  roll_form_per_kg: 'Quote roll form per kilogram (kg). Use the approved calculator for the actual price.',
  pouches_per_piece: 'Quote finished pouches per piece. Use the approved calculator for the actual price.',
} as const;

export type PricingHelpApprovedUnit = keyof typeof APPROVED_UNIT_COPY;

export function parsePricingHelpApprovedUnit(value: unknown): PricingHelpApprovedUnit | null {
  return value === 'roll_form_per_kg' || value === 'pouches_per_piece' ? value : null;
}

export function pricingHelpApprovedUnitCopy(unit: PricingHelpApprovedUnit) {
  return APPROVED_UNIT_COPY[unit];
}
