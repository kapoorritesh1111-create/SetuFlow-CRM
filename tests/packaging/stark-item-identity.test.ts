import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeIndianHsn, resolveVerifiedStarkPackagingHsn, resolveStarkPackagingIdentity as identity } from '../../src/lib/quotes/stark-item-identity';

const sample = {
  id:'line-one', line_type:'packaging', packaging_family_id:'pouch-family',
  quantity:1, unit_price:5, input_snapshot_json:{calculation_engine_key:'sup_formula_v5',
    input:{custom_size:{width_mm:100,height_mm:200,bottom_gusset_each_mm:20}, print:'4 colours'}},
  pricing_breakdown_json:{construction:{id:'material-a',structure_label:'18 BOPP / 60 PE',finish_type:'Matt'}},
};
test('a second quote for the same specification reuses the same generated item code',()=>{
  const a = identity(sample,'Stand Up Pouches')!;
  const b = identity({...sample,id:'line-two',quantity:100000,unit_price:9},'Stand Up Pouches')!;
  assert.equal(a.codePrefix,b.codePrefix);
  assert.equal(a.codePrefix,'SUP-100X200G20');
  assert.equal(a.key,b.key);
  assert.equal(a.reusable,true);
});
test('dimensions, finish, construction and artwork-specific specs do not collapse into a reusable item',()=>{
  const a = identity(sample,'Stand Up Pouches')!;
  const b = identity({...sample,input_snapshot_json:{...sample.input_snapshot_json,input:{...sample.input_snapshot_json.input,
    custom_size:{...sample.input_snapshot_json.input.custom_size,width_mm:101}}}},'Stand Up Pouches')!;
  const c = identity({...sample,pricing_breakdown_json:{construction:{...sample.pricing_breakdown_json.construction,finish_type:'Gloss'}}},'Stand Up Pouches')!;
  const art = identity({...sample,id:'art-one',input_snapshot_json:{...sample.input_snapshot_json,input:{...sample.input_snapshot_json.input,kld_file_id:'kit'}}},'Stand Up Pouches')!;
  assert.notEqual(a.key,b.key);assert.notEqual(a.key,c.key);assert.notEqual(a.key,art.key);
  assert.equal(art.reusable,false);
  assert.equal(art.codePrefix,'SUP-100X200G20');
});
test('Guru proposes sourced headings, never a fake exact classification',()=>{
  assert.deepEqual(identity(sample,'Stand Up Pouches')!.candidates.map(x=>x.heading),['3923']);
  const simple = {...sample,pricing_breakdown_json:{construction:{structure_label:'60 LDPE'}}};
  assert.deepEqual(identity(simple,'Stand Up Pouches')!.candidates.map(x=>x.heading),['39232100','3923']);
  assert.equal(identity(simple,'Stand Up Pouches')!.authoritativeHsn,'39232100');
  assert.equal(identity(sample,'Stand Up Pouches')!.authoritativeHsn,'');
  assert.equal(identity(sample,'Stand Up Pouches')!.supportedHeading,'3923');
  assert.equal(identity({...simple,id:'line-two',input_snapshot_json:{calculation_engine_key:'sup_formula_v5'}},'Stand Up Pouches')!.authoritativeHsn,'');
  const roll = {...sample,input_snapshot_json:{...sample.input_snapshot_json,calculation_engine_key:'centre_roll_formula_v5'}};
  assert.deepEqual(identity(roll,'Centre Seal Rolls')!.candidates.map(x=>x.heading),['3920','3921']);
  const foil = {...sample,pricing_breakdown_json:{construction:{structure_label:'paper / foil / PE'}}};
  assert.equal(identity(foil,'Stand Up Pouches')!.candidates.length,0);
  assert.equal(normalizeIndianHsn('3923.21.00'),'39232100');
  assert.equal(normalizeIndianHsn('see 39232100'),'');
  assert.equal(normalizeIndianHsn('00000000'),'');
});

test('Stark packaging HSN uses the exact registry over verified catalog and rejects unreviewed legacy codes',()=>{
  const verified = {hsn_code:'39239999',hsn_review_status:'verified'};
  assert.equal(resolveVerifiedStarkPackagingHsn(null,'39232990',verified),'39232990');
  assert.equal(resolveVerifiedStarkPackagingHsn(null,undefined,verified),'39239999');
  for (const status of [undefined,'pending_review','rejected','not_required']) {
    assert.equal(resolveVerifiedStarkPackagingHsn(null,undefined,{...verified,hsn_review_status:status}),'');
  }
  assert.equal(resolveVerifiedStarkPackagingHsn({authoritativeHsn:'39232100'},'3923',null),'39232100');
});


test('saved supply form prevents pouch and roll HSN cross-use even for a shared family or verified legacy code',()=>{
  const family = 'Three Side Seal Pouches and Rolls';
  const withForm = (supply_form:string) => ({...sample,
    input_snapshot_json:{...sample.input_snapshot_json,input:{...sample.input_snapshot_json.input,supply_form}}});
  const pouch = identity(withForm('three_side_seal_pouch'),family)!;
  const roll = identity(withForm('three_side_seal_roll'),'Three Side Seal Pouches')!;
  assert.equal(pouch.saleForm,'pouch'); assert.equal(roll.saleForm,'roll');
  assert.notEqual(pouch.key,roll.key);
  // Representative codes are fixtures, not classifications for the sample material.
  const stock = {hsn_code:'39219099',hsn_review_status:'verified'};
  const bag = {hsn_code:'39232990',hsn_review_status:'verified'};
  assert.equal(resolveVerifiedStarkPackagingHsn(roll,bag.hsn_code,stock),stock.hsn_code);
  assert.equal(resolveVerifiedStarkPackagingHsn(roll,undefined,bag),'');
  assert.equal(resolveVerifiedStarkPackagingHsn(pouch,stock.hsn_code,bag),bag.hsn_code);
  assert.equal(resolveVerifiedStarkPackagingHsn(pouch,undefined,stock),'');
  assert.equal(resolveVerifiedStarkPackagingHsn(pouch,'39239090',null),'');
  const unknownForm=identity({...sample,input_snapshot_json:{...sample.input_snapshot_json,calculation_engine_key:''}},family)!;
  assert.equal(unknownForm.saleForm,'ambiguous');
  assert.equal(resolveVerifiedStarkPackagingHsn(unknownForm,bag.hsn_code,stock),'');
});
