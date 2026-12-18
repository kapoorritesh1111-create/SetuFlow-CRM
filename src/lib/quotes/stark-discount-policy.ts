/** A tighter stored Stark policy wins. A missing/malformed value never permits >5%. */
export const STARK_QUOTE_MAX_SELF_DISCOUNT_PERCENT = 5;
export function starkQuoteDiscountThreshold(configured: unknown): number {
  if ((typeof configured !== 'number' && typeof configured !== 'string') ||
      (typeof configured === 'string' && !configured.trim())) return STARK_QUOTE_MAX_SELF_DISCOUNT_PERCENT;
  const percent = Number(configured);
  return Number.isFinite(percent) && percent >= 0
    ? Math.min(percent, STARK_QUOTE_MAX_SELF_DISCOUNT_PERCENT)
    : STARK_QUOTE_MAX_SELF_DISCOUNT_PERCENT;
}
