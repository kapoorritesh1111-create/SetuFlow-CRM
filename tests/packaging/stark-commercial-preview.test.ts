import assert from 'node:assert/strict';
import test from 'node:test';
import { applyStarkCommercialPreview, applyStarkFoilPreview } from '../../src/lib/packaging-pricing-v5/stark-commercial-preview';
import type { CommercialBandV5, CostMasterRateV5 } from '../../src/lib/packaging-pricing-v5/types';

const org = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const preview = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feature/s52-packaging-business-intelligence' };
const template = (form:string) => ({ status:'published', production_rules_json:{supply_form:form},
 slug:'stark-'+form.replace('three_side_seal','3ss').replaceAll('_','-')+'-v5-review' });
const bands: CommercialBandV5[] = [250,500,1000,2000,3000,5000,10000].map((cap,i) => ({
  id: String(i), pricing_bucket: 1, run_length_max_m: cap, sort_order: i,
  wastage_pct: [25,20,10,8,7,6,5][i], margin_per_frame: [75,74,63,53,43,33,23][i],
}));

const reviewed = bands.map((band,i)=>({...band,wastage_pct:[23,19,11,9,7,6,5][i],margin_per_frame:[44,37,31,28,19,12,9][i]}));

test('3SS and Center Seal pouches use the same reviewed commercial ladder in Stark Preview', () => {
  const pouch = applyStarkCommercialPreview(org, template('three_side_seal_pouch'), bands, preview, reviewed);
  assert.deepEqual(pouch, applyStarkCommercialPreview(org, template('center_seal_pouch'), bands, preview, reviewed));
  assert.deepEqual(pouch.map(b=>b.wastage_pct), reviewed.map(b=>b.wastage_pct));
  assert.deepEqual(pouch.map(b=>b.margin_per_frame), reviewed.map(b=>b.margin_per_frame));
  assert.equal(bands[1].margin_per_frame, 74);
});

test('Center Seal roll uses the published schedule exactly in Preview and Production', () => {
  const published = bands.map((band,i)=>({...band,wastage_pct: i<2?17-i:band.wastage_pct}));
  const roll = applyStarkCommercialPreview(org, template('center_seal_roll'), published, preview, reviewed);
  assert.equal(roll, published);
  assert.equal(applyStarkCommercialPreview(org, template('center_seal_roll'), roll, preview), published);
  assert.equal(applyStarkCommercialPreview(org, template('center_seal_roll'), published, {...preview,VERCEL_ENV:'production'}), published);
});

test('production, other tenants and other forms retain their existing published bands', () => {
  assert.equal(applyStarkCommercialPreview(org, template('three_side_seal_pouch'), bands, {...preview, VERCEL_ENV:'production'}), bands);
  assert.equal(applyStarkCommercialPreview(org, template('three_side_seal_pouch'), bands, {...preview, VERCEL_GIT_COMMIT_REF:'main'}), bands);
  assert.equal(applyStarkCommercialPreview('other-tenant', template('three_side_seal_pouch'), bands, preview, reviewed), bands);
  assert.equal(applyStarkCommercialPreview(org, template('three_side_seal_roll'), bands, preview), bands);
  assert.throws(()=>applyStarkCommercialPreview(org,template('center_seal_pouch'),bands,preview),/reviewed Center Seal/);
  const incomplete = bands.slice(1);
  assert.deepEqual(applyStarkCommercialPreview(org, template('three_side_seal_pouch'), incomplete, preview, reviewed), incomplete);
});

test('3SS preview unblocks configured 9 micron foil without adding or changing a rate', () => {
  const foil = {code:'MAT_AL_FOIL_9',micron:9,current_rate:550,gsm:null,density:null} as CostMasterRateV5;
  const layer = applyStarkFoilPreview(org,template('three_side_seal_pouch'),[foil],preview)[0];
  assert.equal(layer.gsm,24.2);
  assert.equal(layer.current_rate,550);
  assert.equal(applyStarkFoilPreview(org,template('center_seal_pouch'),[foil],preview)[0],foil);
  const missingRate = {...foil,current_rate:null};
  assert.equal(applyStarkFoilPreview(org,template('three_side_seal_roll'),[missingRate],preview)[0],missingRate);
  const newRevision = {...template('three_side_seal_pouch'),slug:'new-revision'};
  assert.equal(applyStarkFoilPreview(org,newRevision,[foil],preview)[0],foil);
});
