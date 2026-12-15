import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { quoteLineGst, STARK_PACKMATE_ID } from '../../src/lib/quotes/stark-label-gst';
import { summarizeStarkQuote, summarizeStarkQuotePreview } from '../../src/lib/quotes/stark-reference-data';
import { customerVolumeSuggestions } from '../../src/lib/packaging-pricing-v5/volume-suggestions';

const schema=fs.readFileSync('supabase/migrations/20260914013000_s52_pkg_v5_schema.sql','utf8');
const rateOverrides=fs.readFileSync('supabase/migrations/20260914013050_s52_pkg_v5_rate_overrides.sql','utf8');
const templateScope=fs.readFileSync('supabase/migrations/20260914013500_s52_pkg_v5_template_scoped_structures.sql','utf8');
const quoteIntegrity=fs.readFileSync('supabase/migrations/20260914013600_s52_pkg_v5_quote_template_integrity.sql','utf8');
const benchmarkScope=fs.readFileSync('supabase/migrations/20260914013610_s52_pkg_v5_benchmark_revision_scope.sql','utf8');
const persistence=fs.readFileSync('supabase/migrations/20260914013300_s52_pkg_v5_quote_persistence.sql','utf8');
const spotUvPersistence=fs.readFileSync('supabase/migrations/20260918200451_pricing_v5_manual_spot_uv_quote_charge.sql','utf8');
const packagingActions=fs.readFileSync('src/features/packaging/server/actions.ts','utf8');
const quotePage=fs.readFileSync('src/app/(app)/leads/[leadId]/quote/page.tsx','utf8');
const frameSalesConfigurator=fs.readFileSync('src/features/packaging/components/pricing-v5-frame-sales-configurator.tsx','utf8');
const frameSalesOptions=fs.readFileSync('src/lib/packaging-pricing-v5/frame-sales-options.ts','utf8');
const frameActions=fs.readFileSync('src/features/packaging/server/pricing-v5-frame-actions.ts','utf8');
const frameMigration=fs.readFileSync('supabase/migrations/20260927070000_pricing_v5_frame_families_publish.sql','utf8');
const canonicalQuoteBuilder=fs.readFileSync('src/features/quotes/canonical/CanonicalQuoteBuilder.tsx','utf8');
const approvalQuoteBuilder=fs.readFileSync('src/features/quotes/canonical/CanonicalQuoteBuilderApprovalQueueV2.tsx','utf8');
const quotePdf=fs.readFileSync('src/app/api/quotes/[quoteId]/pdf/route.ts','utf8');
const quoteReview=fs.readFileSync('src/app/quote-review/[token]/page.tsx','utf8');
const matrixPage=fs.readFileSync('src/app/(app)/admin/packaging-pricing-v5/matrix/page.tsx','utf8');
const legacyMatrixPage=matrixPage;
const adminPage=fs.readFileSync('src/app/(app)/admin/packaging-pricing-v5/page.tsx','utf8');
const salesOptions=fs.readFileSync('src/lib/packaging-pricing-v5/sales-options.ts','utf8');
const salesConfigurator=fs.readFileSync('src/features/packaging/components/pricing-v5-sales-configurator.tsx','utf8');
const salesProjection=fs.readFileSync('src/lib/packaging-pricing-v5/engine-registry.ts','utf8');
const salesActions=fs.readFileSync('src/features/packaging/server/pricing-v5-actions.ts','utf8');
const savedLineProjection=fs.readFileSync('src/lib/packaging-pricing-v5/saved-line.ts','utf8');
const compatibility=fs.readFileSync('src/lib/packaging-pricing-v5/construction-compatibility.ts','utf8');
const snapshot=fs.readFileSync('src/lib/packaging-pricing-v5/snapshot.ts','utf8');
const engine=fs.readFileSync('src/lib/packaging-pricing-v5/sup-formula-engine.ts','utf8');
const adminActions=fs.readFileSync('src/features/packaging/server/pricing-v5-admin-actions.ts','utf8');
const matrixActions=fs.readFileSync('src/features/packaging/server/pricing-v5-matrix-actions.ts','utf8');
const adminWorkspace=fs.readFileSync('src/features/packaging/components/pricing-v5-admin-workspace.tsx','utf8');
const premiumWorkspace=fs.readFileSync('src/features/packaging/components/pricing-v5-premium-workspace.tsx','utf8');
const frameOwnerWorkspace=fs.readFileSync('src/features/packaging/components/pricing-v5-frame-owner-workspace.tsx','utf8');
const premiumQuoteStudio=fs.readFileSync('src/features/packaging/components/premium-packaging-quote-builder-v5.tsx','utf8');
const lineCommercialActions=fs.readFileSync('src/features/packaging/server/pricing-v5-line-commercial-actions.ts','utf8');
const lineCommercialMigration=fs.readFileSync('supabase/migrations/20260927163000_pricing_v5_quote_line_commercial_controls.sql','utf8');
const constructionLayerEditor=fs.readFileSync('src/features/packaging/components/construction-layer-editor-v5.tsx','utf8');
const ownerControlCenter=fs.readFileSync('src/features/packaging/components/pricing-v5-owner-control-center.tsx','utf8');
const matrixWorkspace=fs.readFileSync('src/features/packaging/components/pricing-v5-price-matrix.tsx','utf8');
const matrixCore=fs.readFileSync('src/lib/packaging-pricing-v5/price-matrix.ts','utf8');
const kldManager=fs.readFileSync('src/features/packaging/components/pricing-v5-kld-manager.tsx','utf8');
const repository=fs.readFileSync('src/lib/packaging-pricing-v5/repository.ts','utf8');
const starkSeed=fs.readFileSync('supabase/migrations/20260914013100_s52_pkg_v5_stark_master_seed.sql','utf8');

test('S52-PKG-V5: v5 uses isolated tables and a separate disabled feature flag',()=>{
  assert.match(schema,/create table if not exists public\.packaging_size_profiles_v5/i);
  assert.match(schema,/create table if not exists public\.packaging_constructions_v5/i);
  assert.match(schema,/create table if not exists public\.packaging_pricing_commercial_bands_v5/i);
  assert.match(schema,/'packaging_pricing_v5'/);
  assert.match(schema,/false\s*,\s*0\s*,\s*array\['b97913cb-3b95-4247-8ced-ffdc0d392d2a'/i);
  assert.doesNotMatch(schema,/update\s+public\.smc_feature_flags[\s\S]*flag_key\s*=\s*'packaging_pricing_v4'/i);
});

test('S52-PKG-V5: v5 rate edits are version-scoped and cannot overwrite v4 masters',()=>{
  assert.match(rateOverrides,/create table if not exists public\.packaging_pricing_cost_rates_v5/i);
  assert.match(rateOverrides,/create table if not exists public\.packaging_pricing_charge_rates_v5/i);
  assert.match(adminActions,/from\('packaging_pricing_cost_rates_v5'\)\.upsert/);
  assert.match(adminActions,/from\('packaging_pricing_charge_rates_v5'\)\.upsert/);
  assert.doesNotMatch(adminActions,/from\('packaging_cost_master_items'\)\s*\.update\(\{current_rate/);
  assert.match(repository,/from\('packaging_pricing_cost_rates_v5'\)/);
  assert.match(repository,/from\('packaging_pricing_charge_rates_v5'\)/);
});

test('S52-PKG-V5: sizes and constructions are template-scoped for immutable revisions',()=>{
  assert.match(templateScope,/packaging_size_profiles_v5 add column if not exists template_id/i);
  assert.match(templateScope,/packaging_constructions_v5 add column if not exists template_id/i);
  assert.match(templateScope,/packaging_construction_layers_v5 add column if not exists template_id/i);
  assert.match(repository,/packaging_size_profiles_v5'[\s\S]*\.eq\('template_id',template\.id\)/);
  assert.match(repository,/packaging_constructions_v5'[\s\S]*\.eq\('template_id',template\.id\)/);
  assert.match(repository,/packaging_construction_layers_v5'[\s\S]*\.eq\('template_id',template\.id\)/);
});

test('S52-PKG-V5: quote lines cannot mix a size from a different template revision',()=>{
  assert.match(quoteIntegrity,/guard_packaging_v5_quote_template_size/);
  assert.match(quoteIntegrity,/s\.template_id=new\.packaging_template_id/);
  assert.match(quoteIntegrity,/s\.family_id=new\.packaging_family_id/);
  assert.match(quoteIntegrity,/before insert or update of packaging_template_id,packaging_size_profile_v5_id,packaging_family_id,calculation_version/i);
});

test('S52-PKG-V5: competitor benchmarks stay with the exact pricing revision',()=>{
  assert.match(benchmarkScope,/add column if not exists template_id uuid/i);
  assert.match(benchmarkScope,/guard_packaging_v5_benchmark_revision/);
  assert.match(benchmarkScope,/s\.template_id=new\.template_id/);
  assert.match(benchmarkScope,/c\.template_id=new\.template_id/);
  assert.match(matrixActions,/template_id:templateId/);
  assert.match(matrixActions,/loadPricingContextV5\(organization\.id,templateId\)/);
  assert.match(adminPage,/\.eq\('template_id',templateId\)/);
  assert.match(matrixWorkspace,/name="template_id" value=\{template\.id\}/);
});

test('S52-PKG-V5: published templates are immutable and can be cloned into a new draft revision',()=>{
  assert.match(adminActions,/function requireDraftTemplate/);
  assert.match(adminActions,/data\.status!==['"]draft['"]/);
  assert.match(adminActions,/Published Pricing v5 is immutable/);
  assert.match(adminActions,/export async function clonePackagingTemplateRevisionV5/);
  assert.match(adminActions,/supersedes_template_id:source\.id/);
  assert.match(adminActions,/status:'draft'/);
  // Cloning a draft must not retire the currently published template:
  // customers keep using the published revision until a new one is approved.
  const cloneStart=adminActions.indexOf('export async function clonePackagingTemplateRevisionV5');
  const cloneEnd=adminActions.indexOf('export async function validatePackagingTemplateV5',cloneStart);
  const cloneBody=adminActions.slice(cloneStart,cloneEnd);
  assert.match(cloneBody,/is_active:false,calculation_version:5/);
  assert.match(cloneBody,/status:'draft'/);
  assert.match(cloneBody,/supersedes_template_id:source\.id/);
  assert.doesNotMatch(cloneBody,/status:'archived'/);
  assert.doesNotMatch(cloneBody,/\.update\(\{[^}]*is_active:false[^}]*\}\)/);
  assert.match(adminWorkspace,/Create new revision/);
});

test('S52-PKG-V5: Admin can create a private custom construction but it starts non-quoteable',()=>{
  assert.match(adminActions,/export async function createPackagingConstructionV5/);
  assert.match(adminActions,/private_custom:true/);
  assert.match(adminActions,/is_quoteable:false/);
  assert.match(adminActions,/final construction layer must be a PE sealant material/i);
  assert.match(adminActions,/template_id:templateId/);
  assert.match(adminWorkspace,/Create private custom construction/);
  assert.match(adminWorkspace,/Create custom construction/);
});

test('S52-PKG-V5: Admin can maintain revision-scoped Charge Master overrides',()=>{
  assert.match(adminActions,/export async function savePackagingChargeRateV5/);
  assert.match(adminActions,/packaging_charge_master_family_links/);
  assert.match(adminWorkspace,/Pricing v5 Charge Master overrides/);
  assert.match(adminWorkspace,/Save charge/);
});

test('S52-PKG-V5: Stark seed preserves the exact 20 Sizes-sheet rows and PG01-PG05 assignments',()=>{
  const expected=[
    ['80x130_bg25_25',1],['98x150_bg30_30',1],
    ['110x170_bg30_30',2],['150x150_bg40_40',2],
    ['120x210_bg40_40',3],['125x210_bg40_40',3],['130x210_bg40_40',3],['140x210_bg40_40',3],['145x210_bg40_40',3],['150x220_bg50_50',3],['160x240_bg50_50',3],['170x250_bg50_50',3],['185x270_bg50_50',3],
    ['200x300_bg55_55',4],['210x300_bg55_55',4],['220x300_bg55_55',4],['230x310_bg55_55',4],['245x320_bg55_55',4],
    ['260x340_bg60_60',5],['280x360_bg60_60',5],
  ];
  for(const [key,bucket] of expected){
    assert.match(starkSeed,new RegExp("\\('"+key+"'[^\\n]+,"+bucket+"(?:::smallint)?,"),key+' must stay in PG0'+bucket);
  }
  assert.doesNotMatch(starkSeed,/\('160x230_bg50_50'/,'160x230 is a workbook formula example, not an approved Sizes-sheet row');
});

test('S52-PKG-V5: publish validation enforces the approved catalog and commercial-band integrity',()=>{
  assert.match(adminActions,/activeSizes\.length!==20/);
  assert.match(adminActions,/activeConstructions\.length<44/);
  assert.match(adminActions,/strictly increasing run-length limits/);
  assert.match(adminActions,/invalid wastage value/);
  assert.match(adminActions,/selected default pricing group has no commercial bands/);
});

test('S52-PKG-V5: v5 quote persistence has its own atomic RPC and snapshot namespace',()=>{
  assert.match(persistence,/app_save_packaging_v5_quote_line_tx/);
  assert.match(persistence,/'packaging_pricing_v5'/);
  assert.match(persistence,/calculation_version\s*=\s*5|calculation_version,5/i);
  assert.match(persistence,/security definer/i);
  assert.match(persistence,/grant execute[\s\S]*to service_role/i);
  assert.doesNotMatch(persistence,/app_save_packaging_v4_quote_line_tx/);
});

test('S52-PKG-V5: quote page keeps v4 as fallback unless v5 passes its own gates',()=>{
  assert.match(quotePage,/isPackagingPricingV5EnabledForOrg/);
  assert.match(quotePage,/if \(v5Enabled\)/);
  assert.match(quotePage,/if \(!pricingV5Options && !pricingV5FrameOptions\)[\s\S]*isPackagingPricingV4EnabledForOrg/);
  assert.match(quotePage,/PremiumPackagingQuoteBuilderV5/);
  assert.match(premiumQuoteStudio,/PricingV5SalesConfigurator/);
  assert.match(quotePage,/PricingV4SalesConfigurator/);
});

test('S52-PKG-V5: Sales option projection never returns raw master rates or commercial bands',()=>{
  assert.doesNotMatch(salesOptions,/current_rate\s*:/);
  assert.doesNotMatch(salesOptions,/wastage_pct\s*:/);
  assert.doesNotMatch(salesOptions,/margin_per_frame\s*:/);
  assert.match(salesOptions,/structure_label/);
});

test('S52-PKG-V5: Sales receives only safe allowed/blocked quantity rules for N/A enforcement',()=>{
  assert.match(salesOptions,/quantity_rules/);
  assert.match(salesOptions,/allowed_quantities/);
  assert.match(salesOptions,/blocked_quantities/);
  assert.doesNotMatch(salesOptions,/metadata:item\.metadata/);
});

test('S52-PKG-V5: separate gusset cannot receive zipper, pouching or a second margin',()=>{
  assert.match(engine,/charge\.code==='EXTRA_ZIPPER'&&!component\.apply_zipper/);
  assert.match(engine,/component\.apply_pouching/);
  assert.match(engine,/component\.apply_margin/);
});


test('S52-PKG-V5: Sales filters constructions by approved PE thickness and engine rejects invalid pairs',()=>{
  assert.match(salesOptions,/allowed_pe_microns/);
  assert.match(salesOptions,/pe_micron/);
  assert.match(salesConfigurator,/compatibleConstructions/);
  assert.match(salesConfigurator,/Approved PE/);
  assert.match(compatibility,/80x130_bg25_25':\[60,75\]/);
  assert.match(compatibility,/150x220_bg50_50':\[75,95\]/);
  assert.match(compatibility,/200x300_bg55_55':\[95,120\]/);
  assert.match(compatibility,/280x360_bg60_60':\[95,120\]/);
  assert.match(engine,/constructionAllowedForSizeV5/);
  assert.match(engine,/constructionCompatibilityErrorV5/);
});

test('S52-PKG-V5: Sales exposes only producible MOQ choices and Spot UV is manual snapshot-backed pricing',()=>{
  assert.match(salesConfigurator,/validQuantities/);
  assert.match(salesConfigurator,/Only producible quantities are selectable/);
  assert.match(salesOptions,/EXTRA_SPOT_UV/);
  assert.match(salesOptions,/pricing_mode:'manual'/);
  assert.match(salesConfigurator,/Spot UV — Manual Price/);
  assert.match(salesConfigurator,/manual_quote_charges/);
  assert.match(engine,/Spot UV automatic pricing is on hold/);
  assert.match(engine,/separate_quote_line/);
  assert.match(snapshot,/input:SupPricingInputV5/);
  assert.match(persistence,/p_internal_pricing/);
});


test('S52-PKG-V5: manual Spot UV stays outside pouch unit price and persists as one linked quote charge',()=>{
  assert.match(engine,/const productTotal=coreProductTotal\+afterCoreTotal/);
  assert.match(engine,/const separateChargesTotal=manualCharges\.reduce/);
  assert.match(engine,/subtotal_before_gst/);
  assert.match(salesConfigurator,/application_stage==='separate_quote_line'/);
  assert.match(spotUvPersistence,/quote_optional_charges/);
  assert.match(spotUvPersistence,/Spot UV — Manual Price/);
  assert.match(spotUvPersistence,/charge_type,label,amount,currency,taxable,notes/);
  assert.match(spotUvPersistence,/pricing_v5:EXTRA_SPOT_UV/);
  assert.match(spotUvPersistence,/delete from public\.quote_optional_charges/);
  assert.match(packagingActions,/pricing_v5:EXTRA_SPOT_UV%/);
  assert.match(spotUvPersistence,/grant execute[\s\S]*to service_role/i);
});


test('S52-PKG-V5: Sales Quote supports editing an existing v5 line without duplicating it',()=>{
  assert.match(quotePage,/listPricingV5SavedLineSummaries/);
  assert.match(quotePage,/supSavedLines=\{savedPricingV5Lines\}/);
  assert.match(premiumQuoteStudio,/savedLines=\{supSavedLines\}/);
  assert.match(salesConfigurator,/savedLines = \[\]/);
  assert.match(salesConfigurator,/function editSavedLine/);
  assert.match(salesConfigurator,/lineId: editingLineId \|\| null/);
  assert.match(salesConfigurator,/Update quote line/);
  assert.match(savedLineProjection,/input_snapshot_json\?\.input/);
  assert.match(savedLineProjection,/pricing_breakdown_json\?\.price_adjustment/);
  assert.doesNotMatch(savedLineProjection,/cost_breakdown/);
  assert.doesNotMatch(savedLineProjection,/commercial_rules|pricing_bucket|wastage_pct|margin_per_frame/);
});

test('S52-PKG-V5: changing quantity keeps a selected KLD while changing size clears it',()=>{
  assert.match(salesConfigurator,/setSizeId\(e\.target\.value\);\s*\}?\s*setKldFileId\(''\);\s*invalidate\(\);/);
  assert.doesNotMatch(salesConfigurator,/setKldFileId\(''\)[\s\S]*\}, \[sizeId\]\);/);
  assert.doesNotMatch(salesConfigurator,/setKldFileId\(''\)[\s\S]*\}, \[sizeId, askBottomPrint, size, quantity\]\);/);
});

test('S52-PKG-V5: real Sales quote builder shows safe approved quantity suggestions without exposing an internal matrix',()=>{
  assert.match(salesConfigurator,/Better quantity options/);
  assert.match(salesConfigurator,/suggested_quantities/);
  assert.match(salesConfigurator,/Use this quantity/);
  assert.doesNotMatch(salesConfigurator,/alternativeRows/);
  assert.doesNotMatch(salesConfigurator,/Build 1K–50K matrix/);
  assert.doesNotMatch(salesConfigurator,/pricing matrix/i);
});

test('S52-PKG-V5: Sales and customer quote receive safe higher-volume savings without internal pricing detail',()=>{
  assert.match(salesProjection,/customerVolumeSuggestions/);
  assert.match(salesProjection,/result\.alternative_quantities/);
  assert.match(quoteReview,/customerVolumeSuggestions/);
  assert.match(quoteReview,/pricing_breakdown_json\?\.suggested_quantities/);
  assert.match(quoteReview,/Save more at higher quantities/);
  assert.match(quoteReview,/savings_pct/);
  assert.match(quotePdf,/VOLUME PRICING \(SUGGESTED\)|VOLUME SAVINGS & TERMS/);
  assert.match(quotePdf,/customerVolumeSuggestions/);
  assert.match(quotePdf,/lower\/pc/);
  assert.match(salesConfigurator,/suggested_quantities/);
  assert.match(quoteReview,/QuoteVolumeOptionAction/);
  assert.match(quoteReview,/price_per_kg/);
});

test('S52-PKG-V5: Sales Quote uses its own safe projection while Owner Review retains engine reconciliation detail',()=>{
  assert.match(salesProjection,/export function toSalesPricingResultV5/);
  assert.match(salesProjection,/cost_breakdown: result\.cost_breakdown/);
  assert.match(salesProjection,/export function toSalesQuotePricingResultV5/);
  const quoteProjection=salesProjection.split('export function toSalesQuotePricingResultV5')[1] || '';
  assert.doesNotMatch(quoteProjection,/cost_breakdown: result\.cost_breakdown/);
  assert.doesNotMatch(quoteProjection,/commercial_rules: result\.commercial_rules/);
  assert.doesNotMatch(quoteProjection,/source_hash: result\.source_hash/);
  assert.doesNotMatch(quoteProjection,/pricing_bucket: result\.production_route\.pricing_bucket/);
  assert.doesNotMatch(quoteProjection,/units_per_frame: component\.units_per_frame/);
  assert.doesNotMatch(quoteProjection,/alternative_quantities\s*:/);
  assert.match(quoteProjection,/suggested_quantities: customerVolumeSuggestions/);
  assert.match(quoteProjection,/result\.alternative_quantities/);
  assert.match(salesActions,/toSalesQuotePricingResultV5/);
  assert.doesNotMatch(salesActions,/toSalesPricingResultV5/);
});


test('S52-PKG-V5: manual Spot UV reconciles across Sales review, approval totals and customer PDF',()=>{
  assert.match(quotePage,/quoteOptionalCharges=\{packaging\?\.charges \?\? \[\]\}/);
  assert.match(canonicalQuoteBuilder,/function optionalChargeTotal/);
  assert.match(canonicalQuoteBuilder,/\+ optionalChargeTotal\(quote\)/);
  assert.match(canonicalQuoteBuilder,/optionalCharges\.map/);
  assert.match(approvalQuoteBuilder,/quoteTotal\(quote, currency, props\.quoteOptionalCharges \?\? \[\]\)/);
  assert.match(quotePage,/summarizeStarkQuotePreview\(quoteCurrency, commercialQuoteLines, packaging\?\.charges/);
  assert.match(canonicalQuoteBuilder,/summarizeStarkQuotePreview\(quoteCurrency\(data, quote\), savedLines, quote\.optionalCharges/);
  assert.match(approvalQuoteBuilder,/summarizeStarkQuotePreview\(currency, savedLines, optionalCharges, tax\)/);
  assert.match(quotePdf,/summarizeStarkQuote\(currency, input\.lines, input\.charges, input\.tax\)/);
  const lines = [{quantity: 1000, unit_price: 12.006, currency:'INR'}];
  const charges = [{label:'Spot UV', amount: 100.006, currency:'INR'}];
  const gst = 2179.08;
  const pdfTotals = summarizeStarkQuote('INR', lines, charges, gst);
  assert.deepEqual(summarizeStarkQuotePreview('INR', lines, charges, gst), pdfTotals);
  assert.equal(pdfTotals.net, 14285.09);
  assert.match(quotePdf,/from\('quote_optional_charges'\)/);
  assert.match(quotePdf,/rows\.push\(\{ sku: '—', product: text\(charge\.label/);
});


test('S52-PKG-V5: snapshotted GST reconciles from Sales pricing through review, approval and PDF',()=>{
  assert.match(canonicalQuoteBuilder,/function pricingV5TaxTotal/);
  assert.match(canonicalQuoteBuilder,/quoteLineGst\(item, quote\?\.organization_id\)/);
  assert.match(canonicalQuoteBuilder,/Total incl\. GST/);
  assert.match(approvalQuoteBuilder,/function pricingV5TaxTotal/);
  assert.match(approvalQuoteBuilder,/quoteLineGst\(item, quote\?\.organization_id\)/);
  assert.match(quotePdf,/pricing_breakdown_json, calculation_version/);
  assert.match(quotePdf,/const v5TaxTotal.*quoteLineGst\(line,\s*resolvedOrganizationId\)/);
  assert.match(quoteReview,/quoteLineGst\(line,quote.organization_id\)/);
  const base = {line_type:'packaging', calculation_version:5, quantity:500, unit_price:2, input_snapshot_json:{calculation_engine_key:'label_workbook_v5'}};
  assert.equal(quoteLineGst({...base,pricing_breakdown_json:{selling_price:{gst:112.345}}},STARK_PACKMATE_ID),112.35);
  assert.equal(quoteLineGst(base,STARK_PACKMATE_ID),180);
  assert.equal(quoteLineGst(base,'unrelated-org'),0);
  assert.equal(quoteLineGst({...base,line_type:'service'},STARK_PACKMATE_ID),0);
  assert.match(quotePdf,/taxLabel: v5TaxTotal > 0 \? 'GST'/);
  assert.match(quotePdf,/const total = subtotal \+ taxTotal/);
});


test('Pricing v5 Admin matrix uses approved PE compatibility and engine-backed price detail',()=>{
  assert.match(matrixWorkspace,/constructionAllowedForSizeV5/);
  assert.match(matrixWorkspace,/approved PE-compatible constructions/);
  assert.match(matrixWorkspace,/previewPackagingPricingV5/);
  assert.match(matrixWorkspace,/Engine-backed price detail/);
  assert.match(matrixWorkspace,/reconciliation_delta/);
});

test('S52-PKG-V5: real Admin provides SUP and frame-family owner workspaces with Admin-only matrix controls',()=>{
  assert.match(adminPage,/PricingV5PremiumWorkspace/);
  assert.match(adminPage,/PricingV5FrameOwnerWorkspace/);
  assert.doesNotMatch(adminPage,/PricingV5OwnerControlCenter/);
  assert.match(premiumWorkspace,/Price Matrix/);
  assert.match(frameOwnerWorkspace,/ConstructionLayerEditorV5/);
  assert.match(constructionLayerEditor,/Save Layer Recipe/);
  assert.match(constructionLayerEditor,/Move layer up/);
  assert.match(constructionLayerEditor,/Remove layer/);
  assert.match(frameOwnerWorkspace,/Build 1K–50K Matrix/);
  assert.match(adminActions,/savePackagingConstructionLayersV5/);
  assert.match(adminActions,/final construction layer must be a PE sealant material/i);
  assert.match(adminActions,/layer_count:layerIds\.length/);
  assert.match(adminActions,/sealant_code:sealant\.code/);
});

test('S52-PKG-V5: seller gram guidance is owner-configured and does not alter pricing',()=>{
  assert.match(salesOptions,/recommended_fill_grams/);
  assert.match(salesOptions,/application_examples/);
  assert.match(salesConfigurator,/Customer fill weight \(optional\)/);
  assert.match(salesConfigurator,/Suggested approved sizes/);
  assert.match(salesConfigurator,/never changes the price/i);
});


test('S52-PKG-V5: Center Seal and 3SS are real quote-builder families with provisional hidden bucket defaults',()=>{
  assert.match(quotePage,/PremiumPackagingQuoteBuilderV5/);
  assert.match(premiumQuoteStudio,/PricingV5FrameSalesConfigurator/);
  assert.match(quotePage,/listSalesPackagingFramePricingV5Options/);
  assert.match(frameSalesOptions,/frame_formula_v5/);
  assert.match(frameSalesConfigurator,/commercial_bucket:null/);
  assert.doesNotMatch(frameSalesConfigurator,/Suggested bucket/i);
  assert.match(frameSalesConfigurator,/Price upd/);
  assert.doesNotMatch(frameSalesConfigurator,/commercial_bucket.*select/i);
  assert.match(frameSalesConfigurator,/commercial_bucket:null/);
  assert.match(frameMigration,/stark-center-seal-roll-v5-review/);
  assert.match(frameMigration,/stark-3ss-pouch-v5-review/);
  assert.match(frameMigration,/default_commercial_bucket/);
  assert.match(frameMigration,/slug like 'stark-center-seal-%' then 3 else 2/);
  assert.match(frameMigration,/status='published'/);
  assert.match(frameMigration,/is_active=true/);
});

test('S52-PKG-V5: frame-family quote persistence is separate from SUP size persistence and keeps customer volume suggestions',()=>{
  assert.match(frameActions,/app_save_packaging_v5_frame_quote_line_tx/);
  assert.match(frameActions,/suggested_quantities/);
  assert.match(frameActions,/for\(const quantity of bandQuantities\(context,result\)\)/);
  assert.match(frameActions,/customerVolumeSuggestions\(result.quantity,result.selling_price\?\.unit_price,suggestions,3\)/);
  const candidates = [
    {quantity:3500,unit_price:6,product_total:21000,price_per_kg:460},
    {quantity:3000,unit_price:7,product_total:21000},
    {quantity:800,unit_price:6,product_total:4800},
    {quantity:4000,unit_price:10,product_total:40000},
    {quantity:2000,unit_price:8,product_total:16000},
    {quantity:5000,unit_price:5,product_total:25000},
  ];
  const suggested = customerVolumeSuggestions(1000,10,candidates);
  assert.deepEqual(suggested.map(({quantity,savings_pct})=>[quantity,savings_pct]),[[2000,20],[3000,30],[3500,40]]);
  assert.equal(suggested[2].price_per_kg,460);
  assert.match(frameMigration,/packaging_size_profile_v5_id=null/);
  assert.match(frameMigration,/calculation_engine_key='frame_formula_v5'/);
  assert.match(quoteReview,/suggested_quantities/);
  assert.match(quotePdf,/suggested_quantities/);
});


test('S52-PKG-V5: premium packaging Quote Studio implements the four-step requirement-to-send workflow',()=>{
  assert.match(premiumQuoteStudio,/Packaging Quote Studio/);
  assert.match(premiumQuoteStudio,/Product & Requirement/);
  assert.match(premiumQuoteStudio,/Configure & Price/);
  assert.match(premiumQuoteStudio,/Commercials/);
  assert.match(premiumQuoteStudio,/Review & Send/);
  assert.match(premiumQuoteStudio,/QuoteRequirementPanel/);
  assert.match(premiumQuoteStudio,/Stand Up Pouch/);
  assert.match(premiumQuoteStudio,/Center Seal Pouch/);
  assert.match(premiumQuoteStudio,/3 Side Seal Pouch/);
  assert.match(premiumQuoteStudio,/step===3/);
  assert.match(premiumQuoteStudio,/step===4/);
  assert.match(premiumQuoteStudio,/Duplicate/);
  assert.match(premiumQuoteStudio,/Preview PDF/);
  assert.doesNotMatch(premiumQuoteStudio,/wastage_pct|margin_per_frame|pricing_bucket|cost_breakdown/);
});


test('S52-PKG-V5: Quote Studio can remove mutable Pricing v5 packaging lines atomically',()=>{
  assert.match(premiumQuoteStudio,/Remove/);
  assert.match(premiumQuoteStudio,/removePackagingPricingV5QuoteLine/);
  assert.match(lineCommercialActions,/app_delete_packaging_v5_quote_line_tx/);
  assert.match(lineCommercialMigration,/create or replace function public\.app_delete_packaging_v5_quote_line_tx/);
  assert.match(lineCommercialMigration,/delete from public\.quote_optional_charges/);
  assert.match(lineCommercialMigration,/delete from public\.quote_version_line_items/);
  assert.match(lineCommercialMigration,/delete from public\.quote_line_items/);
  assert.match(lineCommercialMigration,/packaging_pricing_v5/);
  assert.match(lineCommercialMigration,/grant execute[\s\S]*to service_role/i);
});

test('S52-PKG-V5: customer discounts support percent or amount per piece and preserve approval controls',()=>{
  assert.match(premiumQuoteStudio,/Adjust Price/);
  assert.match(premiumQuoteStudio,/% discount/);
  assert.match(premiumQuoteStudio,/discount \/|Discount \/ \$\{quotePriceUnit\(line\)\}/);
  assert.match(premiumQuoteStudio,/15% below approved pricing requires approval/);
  assert.match(lineCommercialActions,/APPROVAL_THRESHOLD_PERCENT=15/);
  assert.match(lineCommercialActions,/app_adjust_packaging_v5_quote_line_tx/);
  assert.match(lineCommercialMigration,/p_discount_type text/);
  assert.match(lineCommercialMigration,/p_discount_value numeric/);
  assert.match(lineCommercialMigration,/v_requires:=v_pct>coalesce\(p_approval_threshold_percent,15\)/);
  assert.match(lineCommercialMigration,/price_adjustment/);
  assert.match(lineCommercialMigration,/subtotal_before_gst/);
  assert.match(lineCommercialMigration,/override_status/);
  assert.match(lineCommercialMigration,/approval_required/);
  assert.match(lineCommercialMigration,/grant execute[\s\S]*to service_role/i);
});


test('S52-PKG-V5: SUP Admin matrix uses exact 1K through 50K quantity columns',()=>{
  assert.match(matrixCore,/PRICING_V5_MATRIX_QUANTITIES = \[1000,2000,3000,5000,10000,20000,30000,50000\]/);
  assert.match(matrixCore,/calculatePricingExactQuantityMatrixV5/);
  assert.match(matrixActions,/calculatePricingExactQuantityMatrixV5/);
  assert.match(matrixWorkspace,/EXACT_QUANTITIES=\[1000,2000,3000,5000,10000,20000,30000,50000\]/);
  assert.match(matrixWorkspace,/Exact quantities only/);
  assert.match(matrixWorkspace,/N\/A/);
  assert.doesNotMatch(matrixWorkspace,/Target run/);
  assert.doesNotMatch(matrixWorkspace,/Derived qty/);
});

test('S52-PKG-V5: Pricing Admin uses one family navigation for SUP, pouch families and rolls',()=>{
  assert.match(adminPage,/Stand Up Pouches/);
  assert.match(adminPage,/Center Seal Pouches/);
  assert.match(adminPage,/3 Side Seal Pouches/);
  assert.match(adminPage,/>Rolls</);
  assert.match(adminPage,/Center Seal Roll/);
  assert.match(adminPage,/3 Side Seal Roll/);
  assert.match(adminPage,/view==='matrix'\|\|view==='competitor'/);
});

test('S52-PKG-V5: Admin can replace and reactivate versioned KLD PDFs for exact V5 sizes',()=>{
  assert.match(adminActions,/uploadPackagingKldV5/);
  assert.match(adminActions,/activatePackagingKldV5/);
  assert.match(adminActions,/packaging-kld-v5/);
  assert.match(adminActions,/spec_key:size\.size_key/);
  assert.match(kldManager,/Replace KLD/);
  assert.match(kldManager,/KLD version history/);
  assert.match(kldManager,/Make Active/);
  assert.match(kldManager,/api\/public\/packaging-kld/);
  assert.match(salesConfigurator,/item\.spec_key\?\?item\.size_preset_key/);
});


test('S52-PKG-V5: legacy matrix URL redirects into the unified Pricing V5 family shell',()=>{
  assert.match(legacyMatrixPage,/redirect\('\/admin\/packaging-pricing-v5\?view='\+view\)/);
  assert.doesNotMatch(premiumWorkspace,/href="\/admin\/packaging-pricing-v5\/matrix"/);
  assert.match(premiumWorkspace,/href="\/admin\/packaging-pricing-v5\?view=matrix"/);
});

test('S52-PKG-V5: KLD replacement failures do not leave duplicate or missing active versions',()=>{
  assert.match(adminActions,/archiveError\)\{[\s\S]*inserted\.id[\s\S]*storage\.from\(KLD_BUCKET\)\.remove/);
  assert.match(adminActions,/previousActive/);
  assert.match(adminActions,/restoreIds/);
  assert.match(adminActions,/\.in\('id',restoreIds\)/);
  assert.match(premiumWorkspace,/Approved replacement KLD linked/);
  assert.match(premiumWorkspace,/Replacement KLD required/);
});


test('four-step premium sales quote flow keeps internal pricing language out of the primary sales shell',()=>{
  assert.match(premiumQuoteStudio,/Product & Requirement/);
  assert.match(premiumQuoteStudio,/Configure & Price/);
  assert.match(premiumQuoteStudio,/Commercials/);
  assert.match(premiumQuoteStudio,/Review & Send/);
  assert.doesNotMatch(premiumQuoteStudio,/xl:grid-cols-8/);
});

test('customer quote review shows artwork first and keeps KLD available',()=>{
  assert.match(quoteReview,/imageArtwork/);
  assert.match(quoteReview,/View artwork/);
  assert.match(quoteReview,/View KLD/);
  assert.match(quoteReview,/No customer artwork or in-progress design file has been attached/);
  assert.match(quoteReview,/const root='\/packaging\/quote-stock\/'/);
  assert.match(quoteReview,/stark-stand-up\.png/);
});


test('Pricing v5 translates the 250m frame MOQ into practical quantity recommendations',()=>{
  assert.match(frameActions,/smartMoqRecommendation/);
  assert.match(frameActions,/exact_minimum_quantity/);
  assert.match(frameActions,/recommended_minimum_quantity/);
  assert.match(frameActions,/minimum_run_length_m/);
  assert.match(frameOwnerWorkspace,/Minimum order for this size/);
  assert.match(frameSalesConfigurator,/Better quantity options/);
});

test('110x170 conditional bottom routes can resolve independent pricing groups',()=>{
  assert.match(adminActions,/route_pricing_buckets/);
  assert.match(adminActions,/solid_route_pricing_bucket/);
  assert.match(adminActions,/registered_route_pricing_bucket/);
  assert.match(engine,/pricingBucketForRoute/);
  assert.match(engine,/route_pricing_buckets/);
  assert.match(premiumWorkspace,/Solid color bottom pricing group/);
  assert.match(premiumWorkspace,/Logo \/ artwork bottom pricing group/);
});

test('Packaging Pricing v5 uses Digital labels while preserving CMYK and CMYKW engine codes',()=>{
  assert.match(premiumWorkspace,/Digital \(CMYK\)/);
  assert.match(premiumWorkspace,/Digital \(CMYKW\)/);
  assert.match(frameOwnerWorkspace,/Digital \(CMYK\)/);
  assert.match(frameSalesConfigurator,/Digital \(CMYKW\)/);
  assert.match(engine,/PROC_PRINT_CMYK/);
  assert.match(engine,/PROC_PRINT_CMYKW/);
});
