const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const {test} = require('node:test');
const {require:loadTs} = require('tsx/cjs/api');

const stark='b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const other='11111111-1111-1111-1111-111111111111';
const {canShareStarkCustomerQuote,hasWorkspaceCapability}=loadTs('../../src/lib/workspace/permissions.ts',__filename);
const {starkQuoteDiscountThreshold}=loadTs('../../src/lib/quotes/stark-discount-policy.ts',__filename);

test('Field Sales gains Stark quote sharing only, not generic commercial progression',()=>{
  assert.equal(canShareStarkCustomerQuote(stark,['field_sales']),true);
  assert.equal(canShareStarkCustomerQuote(stark,['sales']),true);
  assert.equal(canShareStarkCustomerQuote(stark,['sales_coordinator']),false);
  assert.equal(canShareStarkCustomerQuote(other,['field_sales']),false);
  assert.equal(hasWorkspaceCapability(['field_sales'],'quote.send'),false);
  assert.equal(hasWorkspaceCapability(['field_sales'],'packaging.order_entry'),false);
});

test('Stark defaults to at most 5% and respects a tightened admin policy',()=>{
  for(const invalid of [null,undefined,false,'',NaN,'oops',-1,Infinity]) assert.equal(starkQuoteDiscountThreshold(invalid),5);
  assert.equal(starkQuoteDiscountThreshold(15),5);
  assert.equal(starkQuoteDiscountThreshold(5),5);
  assert.equal(starkQuoteDiscountThreshold('3.5'),3.5);
  assert.equal(starkQuoteDiscountThreshold(0),0);
});

test('a Stark adjustment checks tenant, role and lead access before the service-only transaction',async()=>{
  const env={organization:stark,role:'field_sales',lead:true,version:5,snapshot:{},limit:undefined};
  const calls=[];
  function from(table) {
    const scope={};
    return {select(){return this},eq(k,v){scope[k]=v;return this},maybeSingle(){
      const values={
        quotes:{id:'quote',lead_id:'lead',status:'draft',current_version_id:'version'},
        leads:env.lead?{id:'lead'}:null,
        quote_line_items:{calculation_version:env.version,input_snapshot_json:env.snapshot},
        stark_pricing_discount_policy:env.limit===undefined?null:{approval_threshold_percent:env.limit},
      };
      if(table!=='quote_line_items') assert.equal(scope.organization_id,env.organization);
      return {data:values[table],error:null};
    }};
  }
  const load=Module._load;
  let action;
  try {
    Module._load=function(id,...rest){
      if(id==='next/cache') return {revalidatePath(){}};
      if(id==='@/lib/workspace/auth') return {requireWorkspace:async()=>({user:{id:'actor'},organization:{id:env.organization},membership:{organization_id:env.organization,user_id:'actor',is_active:true},currentRoles:[env.role]})};
      if(id==='@/lib/supabase/server') return {createClient:async()=>({from})};
      if(id==='@/lib/supabase/service-role') return {createServiceRoleClient:()=>({from,rpc:async(name,args)=>{
        calls.push({name,args});
        return {data:[{final_unit_price:94,discount_percent:6,approval_required:true}],error:null};
      }})};
      return load.call(this,id,...rest);
    };
    action=loadTs('../../src/features/packaging/server/pricing-v5-line-commercial-actions.ts',__filename).adjustPackagingPricingV5QuoteLine;
  } finally { Module._load=load; }
  const input={quoteId:'quote',leadId:'lead',lineId:'line',discountType:'percent',discountValue:6,reason:'Customer order'};
  for(const engine of ['sup_formula_v5','label_workbook_v5','stark_frame_family_v5']){
    env.snapshot = {calculation_engine_key:engine};
    const result=await action(input);
    assert.equal(result.ok,true);
    assert.equal(result.approvalRequired,true);
    assert.equal(calls.at(-1).name,'app_stark_adjust_packaging_quote_line_tx');
    assert.equal(calls.at(-1).args.p_approval_threshold_percent,5);
  }
  env.version=null;env.snapshot={source:'manual_packaging_price'};env.limit=3;
  assert.equal((await action({...input,discountType:'customer_price',discountValue:96})).ok,true);
  assert.equal(calls.at(-1).args.p_approval_threshold_percent,3);
  const n=calls.length;
  env.snapshot={source:'lead_requirement'};
  assert.equal((await action(input)).ok,false);
  env.snapshot={source:'manual_packaging_price'};env.role='viewer';
  assert.equal((await action(input)).ok,false);
  env.role='field_sales';env.lead=false;
  assert.equal((await action(input)).ok,false);
  env.lead=true;
  assert.equal((await action({...input,reason:''})).ok,false);
  assert.equal(calls.length,n);
  env.organization=other;env.role='sales';env.version=5;
  assert.equal((await action(input)).ok,true);
  assert.equal(calls.at(-1).name,'app_adjust_packaging_v5_quote_line_tx');
  assert.equal(calls.at(-1).args.p_approval_threshold_percent,15);
});

test('Stark SQL is service-only and uses the saved price and exactly one active version row',()=>{
  const migration=fs.readFileSync('supabase/migrations/20261218081100_s52_stark_packaging_discount_policy.sql','utf8');
  assert.match(migration, /revoke all on function public\.app_stark_adjust_packaging_quote_line_tx\([^\n]* from public,anon,authenticated/);
  assert.match(migration, /v_requires:=\(v_base-v_final\)\*100>v_base\*v_limit/);
  assert.match(migration, /v_mirror_count <> 1/);
  assert.match(migration, /platform_support_users/);
  assert.doesNotMatch(migration, /function public\.app_adjust_packaging_v5_quote_line_tx/);
  assert.match(migration, /v_base:=coalesce\(v_line.catalog_price_amount,0\)/);
  assert.doesNotMatch(migration, /update public\.(quote_versions|quotes) set [^;]*customer_message/);
});
