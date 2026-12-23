/** Labels for already calculated quantities; never derive weight or yield from prices. */
export function packagingQuantityDisplay({
  unit, quantity, estimatedUnits, supplyForm, currency,
}: {
  unit: 'kg' | 'pcs';
  quantity: number;
  estimatedUnits?: number;
  supplyForm?: unknown;
  currency?: string | null;
}) {
  const locale = !currency || currency === 'INR' ? 'en-IN' : 'en-GB';
  const amount = Number.isFinite(quantity) && quantity > 0
    ? quantity.toLocaleString(locale, { maximumFractionDigits: 6 })
    : null;
  const hasEstimate = unit === 'kg' && amount !== null && typeof estimatedUnits === 'number'
    && Number.isSafeInteger(estimatedUnits) && estimatedUnits > 0;
  const isRoll = typeof supplyForm === 'string' && supplyForm.endsWith('_roll');
  return {
    quantityLabel: amount === null ? 'Quantity not available' : amount + (unit === 'kg' ? ' kg total weight' : ' pcs'),
    estimatedOutputLabel: hasEstimate
      ? 'Est. ' + estimatedUnits.toLocaleString(locale) + (isRoll ? ' units (roll repeats)' : ' pcs')
      : unit === 'pcs' && isRoll && amount !== null ? 'Pieces are printed repeats supplied on a roll.' : null,
  };
}
