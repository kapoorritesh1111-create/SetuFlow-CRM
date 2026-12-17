import type { CommercialBandV5, CostMasterRateV5 } from './types';

const STARK_ORG = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const SPRINT_52 = 'feature/s52-packaging-business-intelligence';
const caps = [250, 500, 1000, 2000, 3000, 5000, 10000];
const reviewedPublishedSlugs: Record<string, string> = {
  center_seal_pouch: 'stark-center-seal-pouch-v5-review',
  three_side_seal_pouch: 'stark-3ss-pouch-v5-review',
  center_seal_roll: 'stark-center-seal-roll-v5-review',
  three_side_seal_roll: 'stark-3ss-roll-v5-review',
};

type PreviewEnvironment = { VERCEL_ENV?: string; VERCEL_GIT_COMMIT_REF?: string };
export function isScopedStarkPricingPreview(orgId: string, env: PreviewEnvironment) {
  return orgId === STARK_ORG && env.VERCEL_ENV === 'preview' && env.VERCEL_GIT_COMMIT_REF === SPRINT_52;
}
type ReviewedTemplate = { slug?: unknown; status?: unknown; production_rules_json?: { supply_form?: unknown } };
function reviewedForm(template: ReviewedTemplate) {
  const form = String(template.production_rules_json?.supply_form ?? '');
  return template.status === 'published' && reviewedPublishedSlugs[form] === template.slug ? form : '';
}
export function applyStarkFoilPreview(
  orgId: string, template: ReviewedTemplate, masters: CostMasterRateV5[], env: PreviewEnvironment,
): CostMasterRateV5[] {
  if(!isScopedStarkPricingPreview(orgId, env) || !reviewedForm(template).startsWith('three_side_seal_')) return masters;
  // Reuse the approved Center Seal GSM for identical 9 μm foil. Preserve the
  // actual configured rate, and never mask an explicit 3SS material override.
  return masters.map((master) => master.code === 'MAT_AL_FOIL_9' && master.micron === 9 &&
    master.gsm == null && master.density == null && Number(master.current_rate) > 0
    ? { ...master, gsm: 24.2, density: 24.2/9 } : master);
}

/**
 * Dec 17 reviewed schedule, for Stark acceptance only. Never edits the
 * published table shared by Preview and Production. Avoid guessing from PG
 * labels: scope by exact supply form and require the reviewed meterage ladder.
 */
export function applyStarkCommercialPreview(
  orgId: string, template: ReviewedTemplate, bands: CommercialBandV5[], env: PreviewEnvironment,
  reviewedCenterSealPouch: CommercialBandV5[] = [],
): CommercialBandV5[] {
  if (!isScopedStarkPricingPreview(orgId, env)) return bands;
  const supplyForm = reviewedForm(template);
  const isPouch = supplyForm === 'three_side_seal_pouch' || supplyForm === 'center_seal_pouch';
  if (!isPouch && supplyForm !== 'center_seal_roll') return bands;
  const byBucket = new Map<number, number[]>();
  for (const band of bands) {
    const bucket = byBucket.get(band.pricing_bucket) ?? [];
    bucket.push(band.run_length_max_m);
    byBucket.set(band.pricing_bucket, bucket);
  }
  const reviewedBuckets = new Set([...byBucket].filter(([, bucket]) =>
    bucket.length === caps.length && [...bucket].sort((a, b) => a - b).every((cap, i) => cap === caps[i]),
  ).map(([key]) => key));
  const source = new Map(reviewedCenterSealPouch.map(row=>[row.run_length_max_m,row]));
  if(isPouch && (reviewedCenterSealPouch.length !== caps.length || !caps.every(cap=>source.has(cap)))) {
    throw new Error('The reviewed Center Seal pouch schedule is not available in this preview.');
  }
  return bands.map((band) => {
    if (!reviewedBuckets.has(band.pricing_bucket)) return band;
    const i = caps.indexOf(band.run_length_max_m);
    if (!isPouch) return i < 2 ? { ...band, wastage_pct: Math.max(0, band.wastage_pct - 5) } : band;
    const row = source.get(band.run_length_max_m)!;
    return { ...band, wastage_pct: row.wastage_pct, margin_per_frame: row.margin_per_frame };
  });
}
