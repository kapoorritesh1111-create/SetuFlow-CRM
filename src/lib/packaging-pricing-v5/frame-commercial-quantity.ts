import type { CommercialBandV5 } from './types';

const one = BigInt(1);
const thousand = BigInt(1000);

// Production config/dimensions are decimal mm/m. Scale first, then compare
// integer products rather than a floating-point metres-per-unit quotient.
function scaled(value: number) {
  const signed = Math.round(value * 1_000_000);
  return Number.isSafeInteger(signed) && signed >= 0 ? BigInt(signed) : null;
}

function runTerms(maxMetres: number, unitsPerFrame: number, runMm: number) {
  const limit = scaled(maxMetres);
  const run = scaled(runMm);
  if (limit == null || run == null || run < one || !Number.isSafeInteger(unitsPerFrame) || unitsPerFrame <= 0) return null;
  return { limit: limit * thousand * BigInt(unitsPerFrame), run };
}

export function compareFrameRunLimit(quantity: number, unitsPerFrame: number, runMm: number, capMetres: number) {
  const terms = runTerms(capMetres, unitsPerFrame, runMm);
  if (!terms || !Number.isSafeInteger(quantity) || quantity < 0) return null;
  const measured = BigInt(quantity) * terms.run;
  return measured === terms.limit ? 0 : measured < terms.limit ? -1 : 1;
}

export function minimumFrameQuantityForRun(metres: number, unitsPerFrame: number, runMm: number, strictlyAbove = false) {
  const terms = runTerms(metres, unitsPerFrame, runMm);
  if (!terms) return null;
  const qty = Number(strictlyAbove
    ? terms.limit / terms.run + one
    : (terms.limit + terms.run - one) / terms.run);
  return Number.isSafeInteger(qty) ? qty : null;
}

/** First clean commercial quantity that still qualifies for each later band. */
export function frameBandOfferQuantities(
  bands: CommercialBandV5[], bucket: number | null, unitsPerFrame: number, runMm: number, cleanThousands: boolean,
) {
  if (bucket == null) return [];
  const limits = [...new Set(bands
    .filter((b) => Number(b.pricing_bucket) === bucket)
    .map((b) => Number(b.run_length_max_m))
    .filter((v) => Number.isFinite(v) && v >= 0))]
    .sort((a, b) => a - b);
  // Above the last cap the existing final band still applies. Do not offer a
  // fake price break there.
  return [...new Set(limits.slice(0, -1).flatMap((m) => {
    const qty = minimumFrameQuantityForRun(m, unitsPerFrame, runMm, true);
    if (!qty) return [];
    const offer = cleanThousands ? Math.ceil(qty / 1000) * 1000 : qty;
    return Number.isSafeInteger(offer) ? [offer] : [];
  }))];
}
