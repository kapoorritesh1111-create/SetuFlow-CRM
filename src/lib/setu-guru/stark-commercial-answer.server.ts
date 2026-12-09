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
const citation = { title: 'Stark packaging and Quick Quote', version: 2 as const, source: 'stark_commercial' as const };
const result = (answer: string, withQuickQuote = true) => ({ answer, citation, ...(withQuickQuote ? { href: quoteLink } : {}) });
const quick = 'Use Quick Quote for the published estimate; it does not send or approve a quotation.';
const unavailable = 'I could not verify current published options for this request. I will not guess a specification, minimum or price. ' + quick;

export async function getStarkCommercialAnswer(access: GuruLearningAccess, question: string) {
  const intent = readStarkCommercialIntent(question);
  if (!intent || access.organizationId !== GURU_STARK_ORG) return null;
  const {q,sup,center,three,labels,manual,scopes,catalog,privateCost,workbookReference,moq,dimensions}=intent;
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
    if (center || three) {
      const roll = /\brolls?\b/.test(q), pouch = /\bpouche?s?\b/.test(q);
      if (roll === pouch) return result('Is this roll form or a finished pouch? The construction, dimensions and quoting unit are different. ' + quick);
      const familyLabel = center ? 'Center Seal' : 'Three Side Seal';
      if (moq && pouch && !dimensions && !/\b(?:machine run|run length|metres|meters)\b/.test(q)) {
        return result(`What are the finished width and height in mm for the ${familyLabel} pouch? For example, 120 × 150 mm.`, false);
      }
      const form = center ? (roll ? 'center_seal_roll' : 'center_seal_pouch') : (roll ? 'three_side_seal_roll' : 'three_side_seal_pouch');
      const options = await listSalesPackagingFramePricingV5Options(GURU_STARK_ORG);
      const matching = (options.templates ?? []).filter((t: {supply_form:string}) => t.supply_form === form);
      if (matching.length !== 1) return result(unavailable);
      const t = matching[0];
      const {data, error} = await db.from('packaging_pricing_templates')
        .select('configured_minimum:production_rules_json->>minimum_run_length_m,machine_width:production_rules_json->>machine_width_mm,machine_length:production_rules_json->>machine_length_mm')
        .eq('organization_id', GURU_STARK_ORG).eq('id', t.id).eq('status', 'published').eq('is_active', true)
        .eq('calculation_engine_key', 'frame_formula_v5').maybeSingle();
      if (error || !data || !Object.hasOwn(data,'configured_minimum')) return result(unavailable);
      // This is the existing Frame V5 production-run default when no override is set.
      const minimum = data.configured_minimum === null ? 250 : data.configured_minimum;
      const n = Number(minimum);
      if (!Number.isFinite(n) || n < 0 || minimum === '') return result(unavailable);
      const display = roll ? 'roll pricing is per kg; enter open web width and repeat length' : 'pouch pricing is per piece; enter finished width and height';
      if (moq && pouch && dimensions && n > 0) {
        const width = Number(data.machine_width ?? 740);
        const length = Number(data.machine_length ?? 1120);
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
        return result(`For a ${sizeText} ${familyLabel} pouch, the published ${n.toLocaleString('en-IN')} m production-run minimum works out to ${pieces.toLocaleString('en-IN')} pieces before any other quote checks. Use Quick Quote to confirm your construction, print and valid order quantity.`);
      }
      const mentionedMetres = q.match(/\b(?:quote|order|run)\s+(\d{1,6}(?:\.\d+)?)\s*(?:m\b|met(?:er|re)s?\b)(?!\s*(?:x|×))/i);
      const run = n > 0 ? `The published minimum is ${n.toLocaleString('en-IN')} m of machine run, not kg or pieces.` : 'No positive run-length minimum was shown on this template; the calculator still validates the input.';
      const quantity = mentionedMetres && Number(mentionedMetres[1]) < n ? 'That run length is below the minimum. Use Quick Quote to calculate a compliant alternative.' : '';
      const zipper = /\bzipper\b/.test(q) ? form === 'three_side_seal_pouch' ? 'Zipper is an optional add-on for this pouch form when the published configuration supports it.' : 'Zipper is not supported for this form.' : '';
      const names: string[] = /\bconstruction/.test(q) ? (t.constructions ?? []).slice(0, 8).map((c: {name:string}) => c.name).filter(Boolean) : [];
      return result([`${t.supply_label}: ${display}.`, run, quantity, zipper, names.length && `Published construction options include ${names.join(', ')}.`, 'For the exact minimum quantity or price, select construction, print, dimensions and quantity in Quick Quote.'].filter(Boolean).join(' '));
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
