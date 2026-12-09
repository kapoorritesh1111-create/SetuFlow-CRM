import { GURU_STARK_ORG, type GuruLearningAccess } from './learning-access.server';
import { resolveFrameFamilyGeometryV5 } from '@/lib/packaging-pricing-v5/frame-family-geometry';
import { readStarkCommercialIntent } from './stark-commercial-intent';
import { getWorkspaceAccess } from '@/lib/workspace/auth';
import { hasWorkspaceCapability } from '@/lib/workspace/permissions';
import { isPackagingPricingV5EnabledForOrg, listSalesPackagingPricingV5Options } from '@/lib/packaging-pricing-v5/sales-options';
import { listSalesPackagingFramePricingV5Options } from '@/lib/packaging-pricing-v5/frame-sales-options';

const manualTerms: Record<string, RegExp> = {
  'flat-bottom-pouches': /\bflat[ -]?bottom\b/,
  'spout-pouches': /\bspout\b/,
  'shrink-sleeves': /\bshrink[ -]?sleeves?\b/,
  'courier-bags': /\bcourier[ -]?bags?\b/,
};
const quoteLink = '/quick-quote' as const;
const citation = { title: 'Stark packaging and Quick Quote', version: 3 as const, source: 'stark_commercial' as const };
const result = (answer: string, withQuickQuote = true) => ({ answer, citation, ...(withQuickQuote ? { href: quoteLink } : {}) });
const quick = 'Use Quick Quote for an estimate; it won’t send the quote.';
const unavailable = 'I could not verify the current options. ' + quick;

type PricingLookup = { id: string; family_id: string; production_rules_json: Record<string, unknown> | null };
type PublishedPouchSize = { width: number; height: number; gusset: number };

async function getPublishedSizingTemplate(
  db: GuruLearningAccess['service'],
  organizationId: string,
  engine: 'sup_formula_v5' | 'frame_formula_v5',
  form?: string,
): Promise<PricingLookup | null> {
  // A dimension/MOQ request needs only the exact published rules, not every
  // frame template's full sales context and confidential pricing inputs.
  let query = (db as any).from('packaging_pricing_templates')
    .select('id,family_id,production_rules_json')
    .eq('organization_id', organizationId).eq('calculation_version', 5)
    .eq('calculation_engine_key', engine).eq('status', 'published').eq('is_active', true);
  if (form) query = query.eq('production_rules_json->>supply_form', form);
  const { data, error } = await query.limit(2);
  if (error || !Array.isArray(data) || data.length !== 1 || !data[0]?.id || !data[0]?.family_id) return null;
  const template = data[0] as PricingLookup;
  if (form && template.production_rules_json?.supply_form !== form) return null;
  const family = await (db as any).from('packaging_service_families')
    .select('id').eq('organization_id', organizationId).eq('id', template.family_id)
    .eq('is_active', true).eq('is_quoteable', true).maybeSingle();
  return !family.error && family.data?.id === template.family_id ? template : null;
}

function describePouchSize(size: PublishedPouchSize) {
  return `${size.width} × ${size.height} mm, bottom gusset ${size.gusset}+${size.gusset} mm`;
}

async function getPublishedStandUpExtremes(
  db: GuruLearningAccess['service'], organizationId: string, requested: 'smallest' | 'largest' | 'both',
) {
  const template = await getPublishedSizingTemplate(db, organizationId, 'sup_formula_v5');
  if (!template) return null;
  const { data, error } = await (db as any).from('packaging_size_profiles_v5')
    .select('width_mm,height_mm,bottom_gusset_each_mm,is_custom:metadata->>custom_size')
    .eq('organization_id', organizationId).eq('template_id', template.id)
    .eq('family_id', template.family_id).eq('is_active', true).eq('is_quoteable', true)
    .limit(257);
  // Never claim an extreme from a capped/partial result.
  if (error || !Array.isArray(data) || data.length > 256) return null;
  const sizes: PublishedPouchSize[] = data.filter((row) => row.is_custom == null || row.is_custom === false || row.is_custom === 'false')
    .map((row) => ({ width: Number(row.width_mm), height: Number(row.height_mm), gusset: Number(row.bottom_gusset_each_mm) }))
    .filter(({ width, height, gusset }) => [width, height, gusset].every((value) => Number.isFinite(value) && value > 0));
  if (!sizes.length) return null;
  sizes.sort((a, b) => a.width * a.height - b.width * b.height || a.width - b.width || a.height - b.height || a.gusset - b.gusset);
  const smallest = describePouchSize(sizes[0]);
  const largest = describePouchSize(sizes[sizes.length - 1]);
  const sentence = requested === 'both' ? `Smallest: ${smallest}. Largest: ${largest}.`
    : requested === 'smallest' ? `Smallest: ${smallest}.` : `Largest: ${largest}.`;
  return `Published standard Stand-Up Pouches, by width × height: ${sentence} These are published sizes, not manufacturing limits. Check a proposed custom size in Quick Quote.`;
}

function rollPriceInputs(question: string, alreadyHasDimensions: boolean) {
  const missing = [];
  if (!alreadyHasDimensions) missing.push('open web width × repeat length in mm');
  if (!/\b(?:construction|laminate|material)\s*(?::|=|is)\s*[^?,.]+|\b[a-z]{2,8}\s*\/\s*[a-z]{2,8}\b/.test(question)) missing.push('laminate construction');
  if (!/\bcmyk(?:\s*\+?\s*w)?\b/.test(question)) missing.push('print option');
  if (!/\b\d[\d,.]*\s*(?:kg|pcs|pieces)\b/.test(question)) missing.push('order quantity');
  return missing.length ? `For an estimate, enter ${missing.join(', ')} in Quick Quote.`
    : 'Enter those specifications in Quick Quote for a governed estimate.';
}

export async function getStarkCommercialAnswer(access: GuruLearningAccess, question: string) {
  const intent = readStarkCommercialIntent(question);
  if (!intent || access.organizationId !== GURU_STARK_ORG) return null;
  const {q,sup,center,three,labels,manual,scopes,catalog,privateCost,workbookReference,moq,dimensions,quoteCost,supSizeExtreme}=intent;
  const ws = await getWorkspaceAccess().catch(() => null);
  if (!ws || ws.user?.id !== access.userId || ws.organization?.id !== GURU_STARK_ORG || ws.membership?.is_active !== true) return null;
  if (!hasWorkspaceCapability(ws.currentRoles, 'packaging.order_entry') && !hasWorkspaceCapability(ws.currentRoles, 'quote.send') && !ws.currentRoles.includes('field_sales')) {
    return result('Your current role does not have access through Guru to Stark’s quoting options. Ask your sales coordinator. I did not look up pricing.', false);
  }
  if (privateCost) return result('Guru does not expose confidential costs, supplier rates or margins. Use the governed Pricing workspace if your role permits it.', false);
  const workbookComparison = workbookReference && labels && manual && !sup && !center && !three;
  if (scopes > 1 && !catalog && !workbookComparison) return result('Which format should I check: Stand Up Pouch, Center Seal, Three Side Seal, Labels or a manual family? For Center Seal and Three Side Seal, specify pouch or roll.');
  if (!scopes && !catalog) return result('Which packaging family and form do you need? Minimums depend on the published template and dimensions. ' + quick);
  const db = access.service as any;
  const activeFamilies = async () => {
    const {data, error} = await db.from('packaging_service_families').select('id,name,slug,is_quoteable')
      .eq('organization_id', GURU_STARK_ORG).eq('is_active', true);
    if (error || !Array.isArray(data)) throw new Error('Family lookup failed.');
    return data as {id:string; name:string; slug:string; is_quoteable:boolean}[];
  };
  try {
    if ((labels || manual) && !catalog) {
      const rows = await activeFamilies();
      const labelEnabled = rows.some(f => f.slug === 'labels' && f.is_quoteable);
      const labelAnswer = labelEnabled
        ? 'Labels use their separate pricing worksheet: Quick Quote calculates from Sheet 1, not the Sheet 3 reference. Enter the approved label code, dimensions and quantity to verify the available tier and price.' : 'I could not verify that automatic Label pricing is currently available.';
      // Mirror the Quick Quote manual-family allowlist, not the automatic templates.
      const requestedManual = Object.entries(manualTerms).filter(([,term]) => term.test(q)).map(([slug]) => slug);
      const chosen = rows.filter(f => requestedManual.includes(f.slug)).map(f => f.name);
      const manualAnswer = chosen.length
        ? `${chosen.join(', ')} use manual pricing, not an automatic estimate. Use an approved manual unit price in the governed quote builder, not a workbook reference rate.` : '';
      if (workbookComparison) {
        const missing = chosen.length !== requestedManual.length ? 'I could not confirm all of the requested manual families in the active catalog.' : '';
        return result([labelAnswer, manualAnswer, missing].filter(Boolean).join(' '));
      }
      if (labels) return result(labelEnabled ? labelAnswer : unavailable);
      return result(manualAnswer || unavailable);
    }
    if (catalog) {
      const [enabled,families] = await Promise.all([isPackagingPricingV5EnabledForOrg(GURU_STARK_ORG), activeFamilies()]);
      const [supOptions,frameOptions] = enabled ? await Promise.all([listSalesPackagingPricingV5Options(GURU_STARK_ORG), listSalesPackagingFramePricingV5Options(GURU_STARK_ORG)]) : [{families:[]},{templates:[]}];
      const automatic = [...(supOptions.families ?? []), ...(frameOptions.templates ?? [])].map((f: {name?:string; supply_label?:string}) => f.supply_label ?? f.name).filter(Boolean);
      if (families.some(f => f.slug === 'labels' && f.is_quoteable)) automatic.push('Labels (separate worksheet)');
      const manualNames = families.filter(f => Object.hasOwn(manualTerms,f.slug)).map(f => f.name);
      if (!automatic.length && !manualNames.length) return result(unavailable);
      return result([automatic.length && `Published automatic options I could verify: ${[...new Set(automatic)].join(', ')}.`, manualNames.length && `Manual pricing only: ${manualNames.join(', ')}.`, quick].filter(Boolean).join(' '));
    }
    if (!(await isPackagingPricingV5EnabledForOrg(GURU_STARK_ORG))) return result(unavailable);
    if (supSizeExtreme) {
      const answer = await getPublishedStandUpExtremes(access.service, access.organizationId, supSizeExtreme);
      return result(answer ?? 'I could not verify the published standard Stand-Up Pouch sizes. Check the size selector in Quick Quote.');
    }
    if (center || three) {
      const roll = /\brolls?\b/.test(q);
      const finishedSize = /\bfinished (?:pouch |bag )?(?:dimensions?|size|width|height)\b/.test(q);
      const pouch = /\bpouche?s?\b/.test(roll && finishedSize
        ? q.replace(/\bfinished pouch (?:dimensions?|size|width|height)\b/g, '') : q);
      if (roll === pouch) return result('Is this roll form or a finished pouch?', false);
      const familyLabel = center ? 'Center Seal' : 'Three Side Seal';
      if (moq && pouch && !dimensions && !/\b(?:machine run|run length|metres|meters)\b/.test(q)) {
        return result(`What are the finished width and height in mm for the ${familyLabel} pouch? For example, 120 × 150 mm.`, false);
      }
      const form = center ? (roll ? 'center_seal_roll' : 'center_seal_pouch') : (roll ? 'three_side_seal_roll' : 'three_side_seal_pouch');
      const template = await getPublishedSizingTemplate(access.service, access.organizationId, 'frame_formula_v5', form);
      if (!template) return result(`I could not verify a single published template for ${familyLabel} ${roll ? 'roll' : 'pouch'} form. Check that form in Quick Quote.`);
      const data = template.production_rules_json;
      // This is the existing Frame V5 production-run default when no override is set.
      const minimum = data?.minimum_run_length_m ?? 250;
      const n = typeof minimum === 'number' || (typeof minimum === 'string' && minimum.trim()) ? Number(minimum) : NaN;
      if (!Number.isFinite(n) || n < 0) return result(`The published ${familyLabel} ${roll ? 'roll' : 'pouch'} minimum could not be verified. Check Quick Quote before quoting.`);
      const width = Number(data?.machine_width_mm ?? 740);
      const length = Number(data?.machine_length_mm ?? 1120);
      const run = n > 0 ? `Minimum production run: ${n.toLocaleString('en-IN')} m of machine run, not kg or pieces.` : 'No positive run-length minimum was shown on this template; the calculator still validates the input.';
      const mentionedMetres = q.match(/\b(?:quote|order|run)\s+(\d{1,6}(?:\.\d+)?)\s*(?:m\b|met(?:er|re)s?\b)(?!\s*(?:x|×))/i);
      const quantity = mentionedMetres && Number(mentionedMetres[1]) < n ? 'That run length is below the minimum.' : '';
      const zipper = /\bzipper\b/.test(q) ? form === 'three_side_seal_pouch' ? 'Zipper is an optional add-on for this pouch form when the published configuration supports it.' : 'Zipper is not supported for this form.' : '';
      let constructionInfo = '';
      if (/\bconstructions?\b/.test(q) && !/\bconstruction\s*(?:=|:|is)\s*/.test(q)) {
        // Retain existing valid construction-name guidance for an explicit
        // request, but do not make a clear MOQ answer depend on this listing.
        try {
          const options = await listSalesPackagingFramePricingV5Options(access.organizationId);
          const names: string[] = (options.templates?.find((t: {id:string}) => t.id === template.id)?.constructions ?? [])
            .slice(0, 8).map((c: {name:string}) => c.name).filter(Boolean);
          if (names.length) constructionInfo = `Available constructions include ${names.join(', ')}.`;
        } catch {
          constructionInfo = 'Choose an available construction in Quick Quote.';
        }
      }
      if (roll) {
        const inputs = finishedSize ? null : dimensions;
        const validFrame = Number.isFinite(width) && width > 0 && Number.isFinite(length) && length > 0;
        const geometry = inputs && validFrame ? resolveFrameFamilyGeometryV5(form, inputs.widthMm, inputs.heightMm, width, length) : null;
        const size = inputs
          ? `Reading ${inputs.widthMm} × ${inputs.heightMm} mm as open web width × repeat length.`
          : finishedSize ? 'Roll form needs open web width × repeat length, not finished pouch dimensions.' : '';
        const fit = inputs && !geometry ? 'I could not verify the configured frame dimensions.'
          : geometry && !geometry.units_per_frame ? 'Those dimensions do not fit the configured frame in that orientation.' : '';
        const next = fit ? 'Confirm the dimensions in Quick Quote before quoting.'
          : quoteCost ? rollPriceInputs(q, inputs !== null) : 'Use Quick Quote to check the final order quantity.';
        return result([`${familyLabel} roll. ${run}`, size, fit, quantity, zipper, constructionInfo, 'Roll pricing is per kg.', next].filter(Boolean).join(' '));
      }
      if (moq && pouch && dimensions && n > 0) {
        if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(length) || length <= 0) return result(unavailable);
        const { widthMm, heightMm } = dimensions;
        const geometry = resolveFrameFamilyGeometryV5(form, widthMm, heightMm, width, length);
        const sizeText = `${widthMm} × ${heightMm} mm`;
        if (!geometry.units_per_frame || !geometry.material_run_mm_per_frame) return result(`A ${sizeText} ${familyLabel} pouch does not fit the published production frame in that orientation. Please confirm the finished width and height in mm.`);
        // Invert the exact existing Frame V5 run-length calculation; leave all
        // pricing, band and construction validation to the normal calculator.
        const metresPerFrame = geometry.material_run_mm_per_frame / 1000;
        let pieces = Math.ceil((n * geometry.units_per_frame) / metresPerFrame);
        if (!Number.isSafeInteger(pieces) || pieces < 1) return result(unavailable);
        const runFor = (count: number) => (count / geometry.units_per_frame) * metresPerFrame;
        if (runFor(pieces) < n) pieces += 1;
        else if (pieces > 1 && runFor(pieces - 1) >= n) pieces -= 1;
        return result(`${pieces.toLocaleString('en-IN')} pieces for a ${sizeText} ${familyLabel} pouch (a ${n.toLocaleString('en-IN')} m production run). Check construction, print, and final quantity in Quick Quote.`);
      }
      return result([`${familyLabel} pouches are priced per piece; enter finished width and height.`, run, quantity, zipper, constructionInfo, 'Use Quick Quote to confirm the order quantity or price.'].filter(Boolean).join(' '));
    }
    if (sup) {
      const options = await listSalesPackagingPricingV5Options(GURU_STARK_ORG);
      if (!options.families?.length || !options.templates?.length) return result(unavailable);
      const dimension = q.match(/\b(\d{2,4})\s*[x×]\s*(\d{2,4})(?:\s*[x×]\s*(\d{2,4}))?/);
      const rows = dimension ? (options.sizes ?? []).filter(s => s.width_mm === Number(dimension[1]) && s.height_mm === Number(dimension[2]) && (!dimension[3] || s.bottom_gusset_each_mm === Number(dimension[3]))) : [];
      const size = rows.length === 1 && !/\bcustom\b/.test(q) ? rows[0] : null;
      const pe = size?.allowed_pe_microns ?? [];
      const allowed = (size?.quantity_rules.allowed_quantities ?? []).map(Number).filter((n:number) => Number.isSafeInteger(n) && n > 0 && !size?.quantity_rules.blocked_quantities.map(Number).includes(n)).sort((a:number,b:number) => a-b);
      return result(['Stand Up Pouches are priced per piece. Choose the published size or enter a custom size; custom sizes still need validation.', size && pe.length && `${size.name} lists PE ${pe.join(' or ')} µm for its standard construction selection.`, size && allowed.length && `The published size lists these quantity options: ${allowed.slice(0, 12).map((n:number) => n.toLocaleString('en-IN')).join(', ')}.`, 'Enter width, height, gusset, construction, print and quantity in Quick Quote to verify permitted quantities, add-ons and exact price.'].filter(Boolean).join(' '));
    }
    return result(unavailable);
  } catch { return result(unavailable); }
}
