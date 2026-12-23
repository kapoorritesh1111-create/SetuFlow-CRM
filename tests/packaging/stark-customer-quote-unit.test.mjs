import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {transform} from 'esbuild';
const src=fs.readFileSync('src/lib/packaging-pricing-v5/customer-quote-unit.ts','utf8');
const generated=(await transform(src,{loader:'ts',format:'cjs'})).code;const module={exports:{}};new Function('module','exports',generated)(module,module.exports);
const resolve=module.exports.resolveFrameQuotePresentation;
const line=(form,unit)=>({quantity:20000,unit_price:2.5,input_snapshot_json:{calculation_engine_key:'frame_formula_v5',input:{supply_form:form}},pricing_breakdown_json:{roll_weight:{finished_weight_kg:100},...(unit?{customer_quote_unit:unit}:{})}});
test('roll defaults kg, pouch defaults pcs and either may override',()=>{
 assert.equal(resolve(line('center_seal_roll')).unit,'kg');
 assert.equal(resolve(line('three_side_seal_pouch')).unit,'pcs');
 assert.equal(resolve(line('center_seal_roll','pcs')).unit,'pcs');
 assert.equal(resolve(line('three_side_seal_pouch','kg')).unit,'kg');
});
test('unit conversion preserves final amount including negotiated price',()=>{
 const item=line('three_side_seal_roll','kg');item.unit_price=2.35;
 const v=resolve(item);assert.equal(v.total,47000);assert.equal(v.displayQuantity,100);assert.equal(v.displayPrice,470);
 assert.equal(resolve(line('three_side_seal_roll','pcs')).total,50000);
});
test('kg requires positive saved weight, legacy non-frame pricing stays unchanged',()=>{
 const item=line('three_side_seal_roll','kg');item.pricing_breakdown_json.roll_weight.finished_weight_kg=0;
 assert.equal(resolve(item).invalidKg,true);assert.equal(resolve(item).unit,'pcs');
 const other={quantity:100,unit_price:40,pricing_breakdown_json:{customer_quote_unit:'kg'}};
 assert.equal(resolve(other).unit,'pcs');
});
test('pdf and customer link share the same presentation helper',()=>{
 const pdf=fs.readFileSync('src/app/api/quotes/[quoteId]/pdf/route.ts','utf8');
 const web=fs.readFileSync('src/app/quote-review/[token]/page.tsx','utf8');
 assert.match(pdf,/resolveFrameQuotePresentation\(line\)/);
 assert.match(web,/resolveFrameQuotePresentation\(line\)/);
});
test('Quick Quote preserves Roll Form basis through estimate, conversion and pricing snapshot',()=>{
 const ui=fs.readFileSync('src/features/quotes/components/quick-quote-workbench.tsx','utf8');
 const convert=fs.readFileSync('src/features/quotes/server/quick-quote-conversion-actions.ts','utf8');
 const transfer=fs.readFileSync('mitigation/supabase/sql/quick_quote_convert_draft_tx.sql','utf8');
 const save=fs.readFileSync('src/features/packaging/server/pricing-v5-frame-actions.ts','utf8');
 assert.match(ui,/customer_quote_unit:quoteUnit/);
 assert.match(transfer,/'input',x->'input'/);
 assert.match(convert,/savePackagingFramePricingV5QuoteLine\(\{quoteId:[\s\S]*?familyId:resolvedFamily,input\}/);
 assert.match(save,/organizationId===STARK_FRAME_PRICING_ORG_ID && isDualUnitRollForm\(result.supply_form\)/);
 assert.match(save,/p_sales_pricing:sales/);
 assert.match(save,/customer_quote_unit:customerUnit/);
 for (const form of ['center_seal_roll','three_side_seal_roll']) {
  assert.equal(module.exports.isDualUnitRollForm(form),true);
  const kg=resolve(line(form,'kg')), pcs=resolve(line(form,'pcs'));
  assert.equal(kg.total,pcs.total);
  assert.equal(kg.displayQuantity,100);
  assert.equal(pcs.displayQuantity,20000);
  assert.equal(pcs.displayPrice,2.5);
 }
 for (const form of ['center_seal_pouch','three_side_seal_pouch',undefined]) assert.equal(module.exports.isDualUnitRollForm(form),false);
});
