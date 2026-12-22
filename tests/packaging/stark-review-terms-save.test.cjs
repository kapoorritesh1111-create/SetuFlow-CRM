const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const {require: loadTs} = require('tsx/cjs/api');
const {defaultStarkValidity,readStarkCommercialTerms} = loadTs('../../src/lib/quotes/stark-review-readiness.ts', __filename);

test('review terms server action saves the reported blank-shipping case to the exact draft, with a success redirect and stale-write guard', async () => {
  const org = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
  const stamp = '2026-12-22T18:50:01+00:00';
  const previous = {id:'version', status:'in_review', customer_message:'Lead time: 10 days', updated_at:stamp};
  const quote = {id:'quote', lead_id:'lead', current_version_id:'version', status:'in_review', organization_id:org};
  let saved;
  const conditions = [];
  const db = {from(table) {
    let payload;
    return {
      select(){return this;},
      eq(key,value){conditions.push([table,key,value]);return this;},
      in(){return this;},
      insert:async()=>({}),
      update(value){payload=value;return this;},
      maybeSingle:async()=>{if(payload) {saved=payload;return {data:{id:'version'}};} return {data:table==='quotes'?quote:previous};},
    };
  }};
  const nextRedirect = pathname=>{throw Object.assign(new Error(pathname), {digest:'NEXT_REDIRECT;'+pathname});};
  const original = Module._load;
  let saveTerms;
  Module._load = function(name,...args) {
    if (name==='next/navigation') return {redirect:nextRedirect};
    if (name==='next/cache') return {revalidatePath:()=>{}};
    if (name==='@/lib/env') return {hasSupabaseEnv:true};
    if (name==='@/lib/supabase/server') return {createClient:async()=>db};
    if (name==='@/lib/workspace/auth') return {requireWorkspace:async()=>({organization:{id:org},user:{id:'tester'}})};
    return original.call(this,name,...args);
  };
  try {saveTerms=loadTs('../../src/features/quotes/canonical/actions-stabilized.ts',__filename).saveCanonicalQuoteTerms;}
  finally {Module._load=original;}
  const form=new FormData();
  for (const [key,value] of Object.entries({lead_id:'lead',quote_id:'quote',review_terms_version:'version',
    review_terms_updated_at:stamp,review_valid_until:defaultStarkValidity(),review_payment:'50% advance, 50% before delivery',
    review_freight:'At actuals',review_shipping:''})) form.set(key,value);
  await assert.rejects(saveTerms(form), /step=4&saved=terms/);
  assert.equal(saved.valid_until,form.get('review_valid_until'));
  assert.deepEqual(readStarkCommercialTerms(saved.customer_message),
    {payment:'50% advance, 50% before delivery',shipping:'Same as billed to',freight:'At actuals'});
  assert.match(saved.customer_message,/Lead time: 10 days/);
  for(const condition of [['quotes','organization_id',org], ['quote_versions','quote_id','quote'],
    ['quote_versions','id','version'], ['quote_versions','updated_at',stamp]]) assert.ok(conditions.some(row=>JSON.stringify(row)===JSON.stringify(condition)));
  saved=undefined;
  form.set('review_terms_updated_at','old');
  await assert.rejects(saveTerms(form), /quoteActionError=The%20quote%20changed/);
  assert.equal(saved,undefined);
});
