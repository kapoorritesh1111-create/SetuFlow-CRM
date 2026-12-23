import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import ts from 'typescript';
import { createHash } from 'node:crypto';
import * as quoteUnit from '../../src/lib/packaging-pricing-v5/customer-quote-unit';
import * as frameCore from '../../src/lib/packaging-pricing-v5/frame-family-cost-core';
import * as quantity from '../../src/lib/packaging-pricing-v5/frame-commercial-quantity';
import * as materialPolicy from '../../src/lib/packaging-pricing-v5/stark-frame-material-policy';
import * as volumeSuggestions from '../../src/lib/packaging-pricing-v5/volume-suggestions';
import { calculateFrameFamilyPriceReviewV5, type FrameFamilyPricingInputV5 } from '../../src/lib/packaging-pricing-v5/frame-family-cost-core';
import { compareFrameRunLimit, frameBandOfferQuantities, minimumFrameQuantityForRun } from '../../src/lib/packaging-pricing-v5/frame-commercial-quantity';
import { STARK_FRAME_PRICING_ORG_ID } from '../../src/lib/packaging-pricing-v5/stark-frame-material-policy';
import type { CostMasterRateV5, PricingContextV5 } from '../../src/lib/packaging-pricing-v5/types';

const masters = [
  ['pet','MAT_PET_12',16.8,150,'per_kg'],
  ['metpet','MAT_METPET_12',16.8,165,'per_kg'],
  ['pe60','MAT_PE_60',55.5,185,'per_kg'],
  ['adh','MAT_ADHESIVE',1.5,350,'per_kg'],
  ['ink','PROC_PRINT_CMYKW',null,38,'per_frame'],
  ['lam','PROC_LAMINATION',null,5,'per_running_metre'],
  ['slit','PROC_SLITTING',null,2,'per_running_metre'],
  ['pouch','PROC_POUCHING',null,.25,'per_unit'],
].map(([id,code,gsm,current_rate,rate_basis]) => ({
  id,code,name:code,gsm,current_rate,rate_basis,currency:'INR',micron:null,density:null,rate_uom:'fixture',
  item_type: String(code).startsWith('MAT_') ? 'material' : 'process',
})) as CostMasterRateV5[];
const band = (max:number, waste:number, margin:number, index:number) => ({
  pricing_bucket:22,run_length_max_m:max,wastage_pct:waste,margin_per_frame:margin,sort_order:index,
});
const context = (org = STARK_FRAME_PRICING_ORG_ID, minimum = 0) => ({
  template: {
    id:'test-template',family_id:'test-family',name:'fixture',currency:'INR',status:'published',
    production_rules_json:{machine_width_mm:740,machine_length_mm:1120,default_commercial_bucket:22,minimum_run_length_m:minimum},
    quote_config_json:{gst_pct:18},calculation_version:5,calculation_engine_key:'frame_formula_v5',
  },
  masters,
  constructions:[{
    id:'stack',organization_id:org,family_id:'test-family',construction_key:'fixture',construction_family_key:'fixture',name:'12 PET / 12 MetPET / 60 PE',
    finish_type:null,barrier_type:null,sealant_code:'MAT_PE_60',layer_count:3,is_active:true,is_quoteable:true,sort_order:1,
  }],
  constructionLayers:['pet','metpet','pe60'].map((id, i) => ({
    id,construction_id:'stack',layer_position:i+1,cost_master_item_id:id,role_key:id,is_print_layer:i===0,is_sealant_layer:i===2,
  })),
  bands:[band(250,25,70,1),band(500,20,60,2),band(1000,10,50,3)],
  charges:[],
}) as PricingContextV5;
const input: FrameFamilyPricingInputV5 = {
  supply_form:'three_side_seal_pouch', width_mm:100,height_mm:150,construction_id:'stack',quantity:5500,
  print:'CMYKW',commercial_bucket:null,
};
const price = (overrides:Partial<FrameFamilyPricingInputV5> = {}, ctx = context()) =>
  calculateFrameFamilyPriceReviewV5(ctx,{...input,...overrides});

test('Anita 100×150 three-side-seal uses actual stock per film and occupied running metres, not the fit frame', () => {
  const result = price();
  assert.equal(result.ok,true,result.validation_errors.join('; '));
  assert.deepEqual([result.geometry.machine_length_mm,result.geometry.occupied_web_width_mm,result.geometry.material_run_mm_per_frame,result.geometry.units_per_frame], [1120,624,1100,22]);
  assert.equal(result.frames_exact,250);
  assert.equal(result.run_length_m,275);
  assert.deepEqual(result.material_breakdown.map(l => [l.stock_width_mm,l.run_mm_per_frame]), [[760,1100],[670,1100],[675,1100]]);
  const expected = .836*16.8*.150 + .737*16.8*.165 + .7425*55.5*.185;
  assert.ok(Math.abs(result.cost_breakdown.material_per_frame-expected)<.000001);
  assert.equal(result.cost_breakdown.printing_per_frame,38,'per-frame rate is not also multiplied by 1.1 m');
  assert.equal(result.cost_breakdown.lamination_per_frame,5.5);
  assert.equal(result.cost_breakdown.slitting_per_frame,2.2);
  assert.equal(result.cost_breakdown.pouching_per_frame,5.5,'per-unit rate uses all 22 pouches');
});

test('stock widths work across all four forms, and 595 mm is available without fitting a 640 mm web', () => {
  const fixtures: Array<[FrameFamilyPricingInputV5['supply_form'],number,number,number,number[]]> = [
    ['center_seal_pouch',150,220,640,[760,670,675]],
    ['center_seal_roll',250,220,500,[760,590,595]],
    ['three_side_seal_roll',300,220,600,[760,670,675]],
    ['three_side_seal_pouch',100,150,624,[760,670,675]],
  ];
  for(const [supply_form,width_mm,height_mm,occupied,widths] of fixtures) {
    const result=price({supply_form,width_mm,height_mm});
    assert.equal(result.ok,true,result.validation_errors.join('; '));
    assert.equal(result.geometry.occupied_web_width_mm,occupied);
    assert.equal(result.geometry.material_run_mm_per_frame,1100);
    assert.deepEqual(result.material_breakdown.map(l=>l.stock_width_mm),widths);
    if(supply_form.endsWith('_roll')) assert.equal(result.cost_breakdown.pouching_per_frame,0);
  }
});

test('legacy tenant pricing keeps the nominal film area and finished roll weight does not use stock width', () => {
  const selected = {supply_form:'center_seal_roll',width_mm:300,height_mm:200,quantity:5000} as const;
  const old=price(selected,context('other-org'));
  const stark=price(selected);
  assert.equal(old.geometry.material_run_mm_per_frame,1120);
  assert.deepEqual(old.material_breakdown.map(l=>l.stock_width_mm),[740,740,740]);
  assert.equal(stark.geometry.material_run_mm_per_frame,1000);
  assert.equal(stark.roll_weight?.finished_weight_kg,old.roll_weight?.finished_weight_kg);
  assert.notEqual(stark.roll_weight?.production_material_weight_kg,old.roll_weight?.production_material_weight_kg);
});

test('requested quantity is exact and 250/500 m caps remain inclusive before clean offers cross', () => {
  for(const [quantity,runLength,margin] of [
    [4999,249.95,70],[5000,250,70],[5001,250.05,60],[9999,499.95,60],[10000,500,60],[10001,500.05,50],
  ]) {
    const result=price({quantity});
    assert.deepEqual([result.quantity,result.run_length_m,result.margin_per_frame],[quantity,runLength,margin]);
  }
  assert.equal(price({quantity:4999},context(STARK_FRAME_PRICING_ORG_ID,250)).ok,false);
  assert.equal(price({quantity:5000},context(STARK_FRAME_PRICING_ORG_ID,250)).ok,true);
  assert.equal(compareFrameRunLimit(5000,22,1100,250),0);
  assert.equal(minimumFrameQuantityForRun(250,22,1100),5000);
  assert.equal(minimumFrameQuantityForRun(500,22,1100,true),10001);
  assert.deepEqual(frameBandOfferQuantities(context().bands,22,22,1100,true),[6000,11000]);
  assert.deepEqual(frameBandOfferQuantities(context().bands,22,22,1100,false),[5001,10001]);
  assert.deepEqual(frameBandOfferQuantities([band(250,25,70,1),band(251,20,60,2),band(252,10,50,3)],22,22,1100,true),[6000]);
  assert.equal(price({quantity:11000}).margin_per_frame,50,'offered quantity is repriced using its actual band');
});

test('Quick Quote preview action prices rounded offers without leaking material or margin details to sales', async () => {
  const ctx = context(STARK_FRAME_PRICING_ORG_ID, 250);
  ctx.template.production_rules_json.supply_form = 'three_side_seal_pouch';
  ctx.constructions[0].name += ' - Pouch form';
  const lookups: unknown[] = [];
  const repo = {
    loadPricingContextV5: async (...args: unknown[]) => { lookups.push(args); return ctx; },
  };
  const saved: any[] = [];
  let previousUnit: 'kg'|'pcs'|undefined;
  const rows: Record<string, any> = {
    quotes:{id:'q',status:'draft',lead_id:'l',current_version_id:'v'},
    packaging_service_families:{id:'test-family',name:'Fixture',is_quoteable:true},
  };
  const ports: Record<string, unknown> = {
    crypto:{createHash},
    'next/cache':{revalidatePath:()=>{}},
    '@/lib/workspace/auth': {requireWorkspace: async () => ({
      user:{id:'fixture-sales'},organization:{id:STARK_FRAME_PRICING_ORG_ID},membership:{is_active:true},canAccessAdmin:false,
    })},
    '@/lib/supabase/server': {createClient:async()=>({from:(table:string)=>{
      const query={select:()=>query,eq:()=>query,maybeSingle:async()=>({data:table==='quote_line_items'
        ?{pricing_breakdown_json:{customer_quote_unit:previousUnit}}:rows[table]})};
      return query;
    }})},
    '@/lib/supabase/service-role': {createServiceRoleClient:()=>({rpc:async(name:string,args:any)=>{
      assert.equal(name,'app_save_packaging_v5_frame_quote_line_tx');
      saved.push(args);
      return {data:[{line_id:'line'}]};
    }})},
    '@/lib/packaging-pricing-v5/repository': repo,
    '@/lib/packaging-pricing-v5/frame-family-cost-core': frameCore,
    '@/lib/packaging-pricing-v5/frame-commercial-quantity': quantity,
    '@/lib/packaging-pricing-v5/stark-frame-material-policy': materialPolicy,
    '@/lib/packaging-pricing-v5/volume-suggestions': volumeSuggestions,
    '@/lib/packaging-pricing-v5/customer-quote-unit': quoteUnit,
  };
  const entry = readFileSync(new URL('../../src/features/packaging/server/pricing-v5-frame-actions.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(entry,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const mockExports: Record<string, (...args:any[])=>Promise<any>> = {};
  runInThisContext('(function(require,exports){'+compiled+'})')((key:string) => {
    assert.ok(Object.hasOwn(ports,key),'unexpected Quick Quote dependency: '+key);
    return ports[key];
  },mockExports);
  const quote = await mockExports.previewPackagingFramePricingV5({templateId:'test-template',input:{...input,quantity:5000}});
  assert.equal(quote.ok,true,quote.error);
  assert.equal(quote.result.customer_requirement.quantity,5000);
  assert.equal(quote.result.selling_price.unit_price,price({quantity:5000},ctx).selling_price.unit_price);
  assert.deepEqual(quote.result.suggested_quantities.map((item:any)=>item.quantity),[6000,11000]);
  for(const offer of quote.result.suggested_quantities) {
    assert.equal(offer.unit_price,price({quantity:offer.quantity},ctx).selling_price.unit_price);
  }
  assert.equal(quote.result.material_breakdown,undefined);
  assert.equal(quote.result.margin_per_frame,undefined);
  assert.deepEqual(lookups,[[STARK_FRAME_PRICING_ORG_ID,'test-template',{publishedOnly:true}]]);
  const save = (supply_form: FrameFamilyPricingInputV5['supply_form'], unit?:'kg'|'pcs') =>
    mockExports.savePackagingFramePricingV5QuoteLine({quoteId:'q',leadId:'l',lineId:'line',
      familyId:'test-family',templateId:'test-template',input:{...input,supply_form,quantity:20000,
        ...(unit?{customer_quote_unit:unit}:{})}});
  assert.equal((await save('three_side_seal_pouch','pcs')).ok,false);
  for (const form of ['center_seal_roll','three_side_seal_roll'] as const) {
    Object.assign(ctx.template.production_rules_json,{supply_form:form});
    ctx.constructions[0].name='Fixture - Roll form';
    const piece=await save(form,'pcs'), kg=await save(form,'kg');
    assert.equal(piece.ok,true,piece.error);
    assert.equal(kg.ok,true,kg.error);
    const [a,b]=saved.slice(-2);
    assert.equal(a.p_sales_pricing.customer_quote_unit,'pcs');
    assert.equal(b.p_sales_pricing.customer_quote_unit,'kg');
    assert.equal(a.p_quantity,b.p_quantity);
    assert.equal(a.p_unit_price,b.p_unit_price);
    assert.equal(a.p_source_hash,b.p_source_hash);
    assert.equal(a.p_input_snapshot.input.customer_quote_unit,undefined);
    previousUnit='pcs';
    assert.equal((await save(form)).ok,true);
    assert.equal(saved.at(-1).p_sales_pricing.customer_quote_unit,'pcs');
  }
});
