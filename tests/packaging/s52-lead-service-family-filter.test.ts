import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLeadServiceFamilyFilter } from '../../src/features/leads/lib/service-family-filter';

const families = [
  {id:'standup',name:'Stand Up Pouches',slug:'standup-pouches'},
  {id:'flat',name:'Flat Bottom Pouches',slug:'flat-bottom-pouches'},
  {id:'center',name:'Center Seal Pouches',slug:'center-seal-pouches'},
  {id:'labels',name:'Labels',slug:'labels'},
];
test('family options never contain sizes, and explicit requirement IDs and structured inbound evidence match', () => {
  const report = buildLeadServiceFamilyFilter({
    allowedLeadIds:['manual','inbound','generic','bad','unscoped','conflict'].filter(id=>id!=='unscoped'),
    families,
    requirements:[
      {lead_id:'manual',family_id:'standup',interest_type:'manual_requirement', packaging_type:'Labels'},
      {lead_id:'manual',family_id:'standup',interest_type:'manual_requirement'},
      {lead_id:'inbound',interest_type:'captured_requirement', packaging_type:'Pouches', pouch_type:'Centre Seal Pouch'},
      {lead_id:'generic',interest_type:'captured_requirement', packaging_type:'Pouches'},
      {lead_id:'conflict',interest_type:'captured_requirement', packaging_type:'Labels', pouch_type:'Centre Seal Pouch'},
      {lead_id:'bad',family_id:'another-tenant',interest_type:'captured_requirement', packaging_type:'Labels'},
      {lead_id:'unscoped',family_id:'standup',interest_type:'manual_requirement'},
    ],
    quotes:[],quoteLines:[],versionLines:[],
  });
  assert.deepEqual(report.choices,families.map(f=>({id:'family:'+f.id,name:f.name})));
  assert.deepEqual(report.links,[{lead_id:'manual',product_id:'family:standup'},{lead_id:'inbound',product_id:'family:center'}]);
});
test('current frozen quote family wins over mutable stale lines; fee, foreign and ambiguous rows do not match', () => {
  const report = buildLeadServiceFamilyFilter({
    allowedLeadIds:['a','b'],families,requirements:[],
    quotes:[{id:'q1',lead_id:'a',current_version_id:'current'},{id:'q2',lead_id:'b'},{id:'q3',lead_id:'other'}],
    quoteLines:[{quote_id:'q1',family_id:'flat'},{quote_id:'q2',family_id:'labels'},{quote_id:'q3',family_id:'center'}],
    versionLines:[
      {quote_version_id:'stale',family_id:'flat'},{quote_version_id:'current',family_id:'center'},
      {quote_version_id:'current',family_id:'labels',charge_kind:'service_fee'},
      {quote_version_id:'current',family_id:'flat',source:'packaging_pricing_v4_charge'},
    ],
  });
  assert.deepEqual(report.links,[{lead_id:'b',product_id:'family:labels'},{lead_id:'a',product_id:'family:center'}]);
});
