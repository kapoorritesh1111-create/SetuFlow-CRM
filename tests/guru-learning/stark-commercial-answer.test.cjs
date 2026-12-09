const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const {require:loadTs}=require('tsx/cjs/api');
const intent=loadTs('../../src/lib/setu-guru/stark-commercial-intent.ts',__filename);
const org='b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const program=ts.transpileModule(readFileSync('src/lib/setu-guru/stark-commercial-answer.server.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function fixture({role=true,workspaceOrg=org,minimum='275',templates=1,fail=false,form='center_seal_roll'}={}) {
 const calls=[];
 const db={from(table){calls.push(table); const filters={};return {
  select(columns){if(table==='packaging_pricing_templates')assert.match(columns,/configured_minimum:production_rules_json->>minimum_run_length_m/);return this;},
  eq(k,v){filters[k]=v;return this;},
  maybeSingle(){assert.deepEqual(filters,{organization_id:org,id:'one',status:'published',is_active:true,calculation_engine_key:'frame_formula_v5'});return fail?{error:{code:'fixture'}}:{data:{configured_minimum:minimum}};},
  then(ok,bad){assert.equal(table,'packaging_service_families');assert.deepEqual(filters,{organization_id:org,is_active:true});return Promise.resolve({data:[{slug:'spout-pouches',name:'Spout Pouches'},{slug:'labels',name:'Labels',is_quoteable:true},{slug:'courier-bags',name:'Courier Bags'}]}).then(ok,bad);},
 };}};
 const modules={'@/lib/packaging-pricing-v5/frame-family-geometry':loadTs('../../src/lib/packaging-pricing-v5/frame-family-geometry.ts',__filename),'./stark-commercial-intent':intent,'./learning-access.server':{GURU_STARK_ORG:org},'@/lib/workspace/auth':{getWorkspaceAccess:async()=>({organization:{id:workspaceOrg},user:{id:'sales'},membership:{is_active:true},currentRoles:['sales']})},'@/lib/workspace/permissions':{hasWorkspaceCapability:()=>role},'@/lib/packaging-pricing-v5/sales-options':{isPackagingPricingV5EnabledForOrg:async o=>{assert.equal(o,org);return true;},listSalesPackagingPricingV5Options:async()=>({families:[],templates:[]})},'@/lib/packaging-pricing-v5/frame-sales-options':{listSalesPackagingFramePricingV5Options:async o=>{assert.equal(o,org);return {templates:Array.from({length:templates},()=>({id:'one',supply_form:form,supply_label:form.endsWith('_roll')?'Roll':'Pouch',constructions:[{name:'Published film',internal_cost:92511}]}))};}}};
 const exports={};vm.runInThisContext('(function(require,exports){'+program+'})')(key=>{assert.ok(modules[key],key);return modules[key];},exports);
 return {calls,ask:q=>exports.getStarkCommercialAnswer({organizationId:org,userId:'sales',service:db},q)};
}
test('commercial intents choose live authority, not HSN or procedural workflow',()=>{
 for(const q of ['What is MOQ for 3SS roll?','Can I quote 200 metres of Centre Seal roll?','Which construction options are allowed for 3SS rolls?','What service families are currently quoteable?','Can I auto-price spout pouches?','What products can we quote?'])assert.equal(intent.isStarkCommercialQuestion(q),true,q);
 for(const q of ['How do I use Quick Quote?','What is the HSN for Center Seal roll?','What is the GST on Labels?','Quote status Q-20969','@Akshay what is MOQ?','When is a lead Won?','How do I tag @Support?'])assert.equal(intent.isStarkCommercialQuestion(q),false,q);
});
test('exact published minimum and units, no numbers from internal costs',async()=>{
 const f=fixture();const out=await f.ask('Can I quote 200 metres of Centre Seal roll with a zipper?');
 assert.match(out.answer,/275 m/);assert.match(out.answer,/below the minimum/);assert.match(out.answer,/per kg/);assert.match(out.answer,/Zipper is not supported/);assert.doesNotMatch(JSON.stringify(out),/92511/);
 assert.equal(out.citation.source,'stark_commercial');assert.equal(out.href,'/quick-quote');
});
test('wrong workspace, restricted role, ambiguous form and failed reads do not disclose a rule',async()=>{
 const other=fixture({workspaceOrg:'other'});assert.equal(await other.ask('MOQ for Center Seal roll?'),null);assert.deepEqual(other.calls,[]);
 const denied=fixture({role:false});const result=await denied.ask('MOQ for Center Seal roll?');assert.match(result.answer,/does not have access/);assert.equal(result.href,undefined);assert.deepEqual(denied.calls,[]);
 const ambiguous=fixture({templates:2});assert.match((await ambiguous.ask('MOQ for Center Seal roll?')).answer,/could not verify/);assert.deepEqual(ambiguous.calls,[]);
 assert.match((await fixture({fail:true}).ask('MOQ for Center Seal roll?')).answer,/could not verify/);
});
test('manual packaging and label lookup never produce an automatic quote price',async()=>{
 assert.match((await fixture().ask('Can I auto-price Spout Pouches?')).answer,/manual pricing/);
 assert.match((await fixture().ask('What is the price for Labels?')).answer,/separate pricing worksheet/);
});

test('a workbook reference never prices a Label, Spout Pouch or Courier Bag',async()=>{
 const prompt='I have a price reference in Sheet 3. Can I use it for a new label, Spout Pouch or Courier Bag quote?';
 const out=await fixture().ask(prompt);
 assert.match(out.answer,/Quick Quote calculates from Sheet 1, not the Sheet 3 reference/);
 assert.match(out.answer,/Spout Pouches, Courier Bags use manual pricing/);
 assert.match(out.answer,/approved manual unit price/);
 assert.equal(out.href,'/quick-quote');
});

test('Center Seal and Three Side Seal hold separate published options for each form', async () => {
 for (const [family,slug] of [['Center Seal','center_seal'],['Three Side Seal','three_side_seal']]) {
   for (const form of ['pouch','roll']) {
     const out = await fixture({form:slug+'_'+form}).ask('What is the MOQ for '+family+' '+form+(form==='pouch'?' 120 × 150 mm':'')+'?');
     assert.match(out.answer,/275 m/);
     assert.match(out.answer,form==='roll' ? /pricing is per kg/ : /pieces for a 120 × 150 mm/);
   }
 }
});
