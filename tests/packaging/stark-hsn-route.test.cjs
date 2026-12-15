const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const test = require('node:test');
const identity = require('../../src/lib/quotes/stark-item-identity.ts');
const { STARK_PACKMATE_ID: org } = require('../../src/lib/quotes/stark-label-gst.ts');
const src=fs.readFileSync('src/app/api/setu-guru/packaging-hsn/[quoteId]/route.ts','utf8');
const program=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const quoteId='361ad80f-1760-418b-973f-397ee8cb01be';
const lineId='f148bdec-ee43-49fd-8849-4bf678795d53';
const origin='https://stark-test.example.invalid';
const params={quoteId};
const row={id:lineId,line_type:'packaging',packaging_family_id:'family',input_snapshot_json:{hsn_code:'39239999',
  input:{width_mm:100,height_mm:200}},pricing_breakdown_json:{construction:{structure_label:'BOPP / PE'}}};
const post=(body,requestOrigin=origin)=>new Request(origin+'/api/setu-guru/packaging-hsn/'+quoteId,{
  method:'POST',headers:{origin:requestOrigin,'Content-Type':'application/json'},body:JSON.stringify(body)});
function harness({orgId=org,status='in_review',support=false,role='owner',supplyForm}={}) {
  const records=new Map();
  let writes=0;
  const db={from(table){
    const filters={};
    return {select(){return this},eq(key,val){filters[key]=val;return this},order(){return this},
      maybeSingle(){
        assert.equal(table,'quotes');assert.equal(filters.organization_id,org);assert.equal(filters.id,quoteId);
        return {data:{id:quoteId,status},error:null};
      },limit(){
        assert.equal(table,'quote_line_items');assert.equal(filters.quote_id,quoteId);assert.equal(filters.line_type,'packaging');
        return {data:[supplyForm?{...row,input_snapshot_json:{...row.input_snapshot_json,input:{...row.input_snapshot_json.input,supply_form:supplyForm}}}:row],error:null};
      },in(key,ids){
        assert.equal(table,'packaging_service_families');assert.equal(filters.organization_id,org);
        return {data:[{id:ids[0],name:'Stand Up Pouches'}],error:null};
      }};
  }};
  const modules={
    'next/server':{NextResponse:Response},
    '@/lib/supabase/server':{createClient:async()=>db},
    '@/lib/workspace/auth':{getWorkspaceAccess:async()=>({
      user:{id:'user'},organization:{id:orgId},membership:{is_internal_support:support,is_active:true,organization_id:orgId,user_id:'user'},currentRoles:[role],
    })},
    '@/lib/quotes/stark-label-gst':{STARK_PACKMATE_ID:org},
    '@/lib/quotes/stark-reference-data':require('../../src/lib/quotes/stark-reference-data.ts'),
    '@/lib/quotes/stark-item-identity':identity,
    '@/lib/quotes/stark-hsn-reviews.server':{
      allocateStarkItemCodes:async items=>new Map(items.map(x=>[x.key,x.codePrefix+'-01'])),
      readStarkHsnReviews:async keys=>({available:true,codes:new Map(keys.filter(key=>records.has(key)).map(key=>[key,records.get(key)]))}),
      starkHsnReviewTable:()=>({async insert(data){assert.equal(data.organization_id,org);assert.equal(data.verified_by,'user');writes++;records.set(data.identity_key,data.hsn_code);return {error:null}}}),
    },
  };
  const exports={};vm.runInThisContext('(function(require,exports){'+program+'})')(key=>modules[key],exports);
  return {api:exports,writes:()=>writes};
}
test('owner researches the exact spec, explicitly approves and reuses HSN',async()=>{
  const h=harness();
  const found=await (await h.api.GET(new Request(origin),{params})).json();
  assert.equal(found.lines[0].hsn,null);
  assert.equal(found.lines[0].candidates[0].heading,'3923');
  const data={...found.lines[0],confirmed:true,hsn:'39232100'};
  assert.equal((await h.api.POST(post({...data,hsn:'3923'}),{params})).status,400);
  assert.equal((await h.api.POST(post({...data,identityToken:'stale'}),{params})).status,409);
  assert.equal((await h.api.POST(post(data,'https://other.example.invalid'),{params})).status,403);
  assert.equal((await h.api.POST(post(data),{params})).status,200);
  assert.equal((await h.api.POST(post({...data,hsn:'39232900'}),{params})).status,409);
  assert.equal((await (await h.api.GET(new Request(origin),{params})).json()).lines[0].hsn,'39232100');
  assert.equal(h.writes(),1);
});
test('support, non-owner, other tenant and issued quotes cannot approve',async()=>{
  for(const [options,status] of [[{support:true},403],[{role:'sales'},403],[{orgId:'different-org'},404],[{status:'sent'},404]]){
    const h=harness(options);
    assert.equal((await h.api.POST(post({lineId,confirmed:true,hsn:'39232100'}),{params})).status,status);
    assert.equal(h.writes(),0);
  }
});


test('HSN approval refuses a finished-bag HSN on a roll or a film HSN on a pouch before any write',async()=>{
  for(const [supplyForm,wrong,valid] of [['three_side_seal_roll','39232990','39219099'],['three_side_seal_pouch','39219099','39232990']]){
    const h=harness({supplyForm});
    const get=async()=> (await (await h.api.GET(new Request(origin),{params})).json()).lines[0];
    const line=await get();
    assert.equal((await h.api.POST(post({...line,confirmed:true,hsn:wrong}),{params})).status,400);
    assert.equal(h.writes(),0);
    assert.equal((await h.api.POST(post({...line,confirmed:true,hsn:valid}),{params})).status,200);
    assert.equal((await get()).hsn,valid);
  }
});
