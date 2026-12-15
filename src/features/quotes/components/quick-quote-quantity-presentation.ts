// These are presentation values from an engine result, never pricing inputs.
export type QuickQuoteRollDisplay = { weightKg: number | null; ratePerKg: number | null };

function positiveNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function quickQuoteRollDisplay(
  source: { weightKg?: unknown; ratePerKg?: unknown } | null | undefined,
  legacyNotes?: string,
): QuickQuoteRollDisplay {
  // Prior estimates persisted the engine weight only in the generated note.
  // Only accept the precisely formatted suffix written by the Quick Quote UI.
  const legacyWeight = legacyNotes?.match(/ · (\d+(?:\.\d{1,2})?) kg finished roll$/)?.[1];
  return {
    weightKg: positiveNumber(source?.weightKg) ?? positiveNumber(Number(legacyWeight)),
    ratePerKg: positiveNumber(source?.ratePerKg),
  };
}

export function quickQuoteQuantityWeight(weightKg: number | null): string {
  return weightKg == null ? 'Not available' : `${weightKg.toLocaleString('en-IN', { maximumFractionDigits: 2 })} kg`;
}

export function quickQuoteQuantityUnits(quantity: number): string {
  return Number.isSafeInteger(quantity) && quantity > 0 ? quantity.toLocaleString('en-IN') : 'Not available';
}
