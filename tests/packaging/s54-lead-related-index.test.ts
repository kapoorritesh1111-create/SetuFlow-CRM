import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeQuoteRecords } from '../../src/lib/normalizers/quote-normalizer';
import { buildLeadServiceFamilyFilter } from '../../src/features/leads/lib/service-family-filter';
import { indexLeadRelatedRows } from '../../src/features/leads/lib/index-lead-related';

test('index exactly matches current lead filters including order, duplicate rows, absent and non-lead documents', () => {
  const rows = [
    { id:'1', related_id:'a', related_entity:'lead' },
    { id:'2', related_id:'b', related_entity:'quote' },
    { id:'1', related_id:'a', related_entity:'lead' },
    { id:'3', related_id:'b', related_entity:'lead' },
    { id:'4', related_id:null, related_entity:'lead' },
    { id:'5', related_id:'a', related_entity:'lead' },
  ];
  const indexed = indexLeadRelatedRows(rows,row=>row.related_entity==='lead'?row.related_id:null);
  for(const id of ['a','b','c']) {
    assert.deepEqual(indexed.get(id)??[],rows.filter(row=>row.related_entity==='lead'&&row.related_id===id));
  }
});

test('918 leads with 2310 related rows: 2,120,580 comparisons become 2310 indexing visits and 918 lookups', () => {
  const ids=Array.from({length:918},(_,n)=>String(n));
  const rows=Array.from({length:2310},(_,n)=>({lead_id:ids[n%ids.length],id:n}));
  let oldChecks=0,newChecks=0;
  const old=ids.map(id=>rows.filter(r=>{oldChecks++;return r.lead_id===id;}));
  const index=indexLeadRelatedRows(rows,r=>{newChecks++;return r.lead_id;});
  const next=ids.map(id=>index.get(id)??[]);
  assert.deepEqual(next,old);
  assert.equal(oldChecks,2120580);assert.equal(newChecks,2310);
});

test('list quote projection discards calculator snapshots but keeps normalizer and family filter evidence', async () => {
  const line = {id:'i',quote_id:'q',product_id:'p',product_variant_id:'v',quantity:1000,unit_price:4.5,currency:'INR',line_type:'packaging',packaging_family_id:'family',packaging_size_profile_v5_id:'size',input_snapshot_json:{large:'x'.repeat(20000)},calculation_version:5};
  const {packaging_size_profile_v5_id,input_snapshot_json,calculation_version,...narrow}=line;
  const quote={id:'q',lead_id:'l',status:'draft',created_at:'2026-12-01',updated_at:'2026-12-01',current_version_id:null};
  assert.deepEqual(normalizeQuoteRecords([{...quote,lineItems:[line]}]),normalizeQuoteRecords([{...quote,lineItems:[narrow]}]));
  const filter = (l:typeof narrow) => buildLeadServiceFamilyFilter({allowedLeadIds:['l'],families:[{id:'family',name:'Stand up',slug:'standup-pouches'}],requirements:[],quotes:[quote],quoteLines:[{quote_id:l.quote_id,family_id:l.packaging_family_id,line_type:l.line_type}],versionLines:[]});
  assert.deepEqual(filter(line),filter(narrow));
  assert.deepEqual(filter(narrow).links,[{lead_id:'l',product_id:'family:family'}]);
});
