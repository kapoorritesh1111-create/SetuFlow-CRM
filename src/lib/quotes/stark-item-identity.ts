import { createHash } from 'node:crypto';

export const GST_HSN_SEARCH = 'https://services.gst.gov.in/services/searchhsnsac';
const GST_TARIFF_SOURCE = 'https://courier.cbic.gov.in/advisory/2025/NOTIFICATION%20NO.%209_2025-INTEGRATED%20TAX%20%28RATE%29%20-1759486719.pdf';

const plain = (v: unknown) => typeof v === 'string' ? v.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ') : '';
const scalar = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? String(v) : plain(v);
const record = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
const first = (...v: unknown[]) => v.map(scalar).find(Boolean) ?? '';
const digest = (v: string) => createHash('sha256').update(v).digest('hex');

const INDIAN_TARIFF_LINES = 'https://commerce.gov.in/wp-content/uploads/2024/03/2.C.2-Appendix-IN-Schedule-of-Tariff-Commitments-on-Goods-to-NO_India-EFTA-TEP-1.pdf#page=177';

// Existing Stark service-family IDs are stable even when a display label is edited.
const STARK_FAMILY_PREFIX: Record<string,string> = {
  'f078991a-f806-4e93-a960-f4f70bb1d488':'SUP',
  '225fc950-713a-400b-a5a6-18d6d83983c1':'CS',
  '52dd41a6-a4c8-4343-a356-808ea59e7c0d':'3S',
  'c2644d21-4a4b-4180-9806-b8431a150925':'FBP',
  '7b368711-a238-4898-834a-cc8f8d7d6713':'SHR',
  'e31f481e-dd42-4541-8945-ea6174a8322d':'CBG',
  '04298d84-c590-4515-ac51-af382c289320':'SPT',
  'ae7085a2-a9dd-4068-b49f-921d0171bb16':'LBL',
};

function dimension(v: unknown) {
  const n=Number(v);
  return Number.isFinite(n) && n>0 && n<=10000 ? String(n).replace('.', 'P') : '';
}

export function isFullIndianHsn(v: unknown) {
  return /^(?:\d{6}|\d{8})$/.test(normalizeIndianHsn(v));
}

export type StarkHsnCandidate = { heading: string; basis: string; url: string };

export function normalizeIndianHsn(v: unknown) {
  if (typeof v !== 'string') return '';
  const trimmed = v.trim();
  if (!/^[0-9][0-9. ]*[0-9]$/.test(trimmed)) return '';
  const digits = trimmed.replace(/[ .]/g, '');
  return /^(?:\d{4}|\d{6}|\d{8})$/.test(digits) && !/^0+$/.test(digits) ? digits : '';
}

type SaleForm = 'pouch' | 'roll' | 'ambiguous' | 'other';

function readSaleForm(value: string): SaleForm {
  const words = value.replace(/[_-]+/g, ' ');
  const roll = /\brolls?\b/.test(words);
  const pouch = /\b(?:pouch(?:es)?|bags?)\b|\bsup formula\b/.test(words);
  return roll && pouch ? 'ambiguous' : roll ? 'roll' : pouch ? 'pouch' : 'other';
}

// This is a compatibility veto, not a tariff classifier. An exact code still
// needs registry, verified catalog, or governed classification evidence.
export function isStarkHsnCompatibleWithSaleForm(identity: { saleForm?: SaleForm } | null | undefined, input: unknown) {
  const code = normalizeIndianHsn(input);
  if (!isFullIndianHsn(code)) return false;
  const heading = code.slice(0, 4);
  const isPlasticStock = ['3919', '3920', '3921'].includes(heading);
  if (identity?.saleForm === 'roll') return heading !== '3923';
  if (identity?.saleForm === 'pouch') {
    return !isPlasticStock && (heading !== '3923' || /^3923(?:21|29)/.test(code));
  }
  if (identity?.saleForm === 'ambiguous') return !(isPlasticStock || heading === '3923');
  return true;
}

// HSN syntax alone is not evidence of classification. Saved quote fields and
// unreviewed legacy catalog values can still exist in historical records.
export function resolveVerifiedStarkPackagingHsn(
  identity: { authoritativeHsn: string; saleForm?: SaleForm } | null | undefined,
  reviewed: unknown,
  catalog: { hsn_code?: unknown; hsn_review_status?: unknown } | null | undefined,
) {
  const verifiedCatalog = catalog?.hsn_review_status === 'verified' ? catalog.hsn_code : '';
  return [reviewed, verifiedCatalog, identity?.authoritativeHsn]
    .map(normalizeIndianHsn).find(code => isStarkHsnCompatibleWithSaleForm(identity,code)) ?? '';
}

export function resolveStarkPackagingIdentity(row: unknown, familyName?: unknown, savedSize?: unknown) {
  const line = record(row);
  if (line.line_type !== 'packaging') return null;
  const snap = record(line.input_snapshot_json), input = record(snap.input);
  if (['lead_requirement', 'quick_quote_pending_reprice'].includes(plain(snap.source))) return null;
  const pricing = record(line.pricing_breakdown_json), construction = record(pricing.construction);
  const requirements = record(pricing.customer_requirement);
  const custom = record(input.custom_size), manual = record(snap.dimensions_structured);
  const familyId = first(line.packaging_family_id, snap.family_id);
  const variation = first(line.packaging_product_variation_id, input.variation_id, snap.variation_id);
  const profile = first(line.packaging_size_profile_v5_id, input.size_profile_id);
  const w = first(custom.width_mm, manual.width_mm, input.actual_width_mm, input.width_mm, requirements.width_mm);
  const h = first(custom.height_mm, manual.height_mm, input.actual_height_mm, input.height_mm, requirements.height_mm);
  const g = first(custom.bottom_gusset_each_mm, manual.gusset_mm, input.bottom_gusset_each_mm, requirements.bottom_gusset_each_mm);
  const constructionId = first(construction.id, input.construction_id, snap.construction_id);
  const structure = first(construction.structure_label, input.material_construction, input.construction, input.substrate, snap.substrate);
  const finish = first(construction.finish_type, input.finish_type, input.finish);
  const engine = first(snap.calculation_engine_key);
  const form = first(input.supply_form, requirements.supply_form, snap.supply_form, engine);
  const labelSpec = engine.includes('label') ? first(pricing.specification, record(snap.result).specification) : '';
  const print = first(input.print, input.print_colors);
  const isCustomArtwork = Boolean(first(input.kld_file_id, input.artwork_id, snap.artwork_id, snap.kld_file_id));
  const material = [structure, first(construction.name)].filter(Boolean).join(' ');
  const label = first(familyName, snap.family_name, snap.product_name) || 'packaging item';

  // Deliberately do not use price, quantity, or free-form buyer information in
  // a reusable identity. Unspecified or artwork-specific jobs stay line-local.
  const physical = familyId && (profile || (Number(w)>0 && Number(h)>0)) &&
    (structure || labelSpec) && plain(snap.source) !== 'manual_packaging_price' && !isCustomArtwork;
  const lineId = first(line.id);
  const spec = [familyId, first(line.product_id), first(line.product_variant_id), variation, profile,
    w, h, g, constructionId, structure, finish, form, labelSpec, print];
  const key = physical
    ? digest(JSON.stringify(['stark-physical-v1', ...spec]))
    : lineId ? digest(JSON.stringify(['stark-line-v1', lineId, ...spec, first(snap.notes), first(input.kld_file_id, input.artwork_id, snap.artwork_id, snap.kld_file_id)])) : '';
  if (!key) return null;

  // The recorded supply form wins over an umbrella family name or engine
  // label, so 3 Side Seal Pouches can still be sold in roll form.
  const saleForm: SaleForm = [readSaleForm(form), readSaleForm(engine), readSaleForm(label)]
    .find(value => value !== 'other') ?? 'other';
  const isRoll = saleForm === 'roll';
  const isLabel = /\blabels?\b|label_/.test([label, form, engine].join(' '));
  const isPouch = saleForm === 'pouch';
  const ethylene = /\b(?:pe|hdpe|mdpe|ldpe|lldpe|polyethylene)\b/.test(material);
  const otherPlastic = /\b(?:bopp|mopp|opp|pet|metpet|metbopp|cpp|pp|polypropylene|polyester|pvc|nylon|polyamide|eva)\b/.test(material);
  const plastic = ethylene || otherPlastic;
  const mixedOrUnclear = /\b(?:paper|kraft|cellulose|foil|aluminium|aluminum|fabric)\b/.test(material);
  const candidates: StarkHsnCandidate[] = [];
  let authoritativeHsn = '';
  let supportedHeading = '';
  if (isPouch && plastic && !mixedOrUnclear) {
    const singleEthyleneSpec = ethylene && !otherPlastic && /^(?:[0-9.× x-]+\s*(?:microns?|µm|μm|mic|um|gsm)?\s*)?(?:hdpe|mdpe|ldpe|lldpe|pe|polyethylene)(?:\s+[0-9.]+\s*(?:microns?|µm|μm|mic|um|gsm)?)?$/.test(structure);
    if (singleEthyleneSpec) {
      if (physical) authoritativeHsn = '39232100';
      candidates.push({ heading:'39232100', basis:'Finished bags made of polymers of ethylene. Confirm the saved material represents the entire pouch if the code was not resolved automatically.', url:INDIAN_TARIFF_LINES });
    }
    supportedHeading = '3923';
    candidates.push({ heading:'3923', basis:'Finished plastic packaging articles. Confirm the exact subheading against the pouch construction and polymer before approval.', url:GST_TARIFF_SOURCE });
  } else if (isLabel && /\b(?:paper|paperboard)\b/.test(material + ' ' + labelSpec) && !plastic) {
    supportedHeading = '4821';
    candidates.push({ heading:'4821', basis:'Paper or paperboard labels, printed or unprinted. Verify the actual substrate and exact code.', url:GST_TARIFF_SOURCE });
  } else if (isRoll && plastic && !mixedOrUnclear) {
    candidates.push({ heading:'3920', basis:'A candidate only for non-cellular plastic stock that is not reinforced, laminated, supported or similarly combined. Verify before using.', url:GST_TARIFF_SOURCE },
      { heading:'3921', basis:'A different candidate for other plastic film or sheet. Check layers, backing and whether it is self-adhesive before classifying.', url:GST_TARIFF_SOURCE });
  }
  const byFamily = STARK_FAMILY_PREFIX[familyId] || (engine.includes('sup_formula') ? 'SUP' : '');
  const prefix = byFamily==='CS'||byFamily==='3S' ? byFamily + (isRoll?'R':'P') : byFamily || (isLabel?'LBL':isRoll?'ROL':'PKG');
  const sizeRow=record(savedSize);
  const width=dimension(w)||dimension(sizeRow.width_mm);
  const height=dimension(h)||dimension(sizeRow.height_mm);
  const gusset=dimension(g)||dimension(sizeRow.bottom_gusset_each_mm);
  const sizeCode=width&&height ? width+'X'+height+(gusset?'G'+gusset:'') : '';
  return { key, saleForm, codePrefix:sizeCode ? prefix+'-'+sizeCode : '', reusable:Boolean(physical), label, candidates, authoritativeHsn, supportedHeading };
}
