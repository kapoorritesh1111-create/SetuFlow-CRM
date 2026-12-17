const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const {require:loadTs}=require('tsx/cjs/api');
const intent=loadTs('../../src/lib/setu-guru/stark-commercial-intent.ts',__filename);
const org='b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const program=ts.transpileModule(readFileSync('src/lib/setu-guru/stark-commercial-answer.server.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function fixture({role=true,workspaceOrg=org,minimum='275',templates=1,fail=false,form='center_seal_roll',enabled=true,quoteable=true,sizes=[]}={}) {
 const calls=[];
 const db={from(table){calls.push(table); const filters={};return {
  select(columns){if(table==='packaging_pricing_templates')assert.equal(columns,'id,family_id,production_rules_json');return this;},
  eq(k,v){filters[k]=v;return this;},
  limit(value){
   if (table==='packaging_size_profiles_v5') {
    assert.equal(value,257);
    assert.deepEqual(filters,{organization_id:org,template_id:'one',family_id:'family',is_active:true,is_quoteable:true});
    return Promise.resolve({data:sizes});
   }
   assert.equal(table,'packaging_pricing_templates');
   assert.equal(value,2);
   const engine=filters.calculation_engine_key;
   assert.deepEqual(filters,{organization_id:org,calculation_version:5,calculation_engine_key:engine,status:'published',is_active:true,...(engine==='frame_formula_v5'?{'production_rules_json->>supply_form':form}:{})});
   return Promise.resolve(fail?{error:{code:'fixture'}}:{data:Array.from({length:templates},()=>({id:'one',family_id:'family',production_rules_json:{supply_form:form,minimum_run_length_m:minimum,machine_width_mm:740,machine_length_mm:1120}}))});
  },
  maybeSingle(){assert.equal(table,'packaging_service_families');assert.deepEqual(filters,{organization_id:org,id:'family',is_active:true,is_quoteable:true});return {data:quoteable?{id:'family'}:null};},
  then(ok,bad){assert.equal(table,'packaging_service_families');assert.deepEqual(filters,{organization_id:org,is_active:true});return Promise.resolve({data:[{slug:'spout-pouches',name:'Spout Pouches'},{slug:'labels',name:'Labels',is_quoteable:true},{slug:'courier-bags',name:'Courier Bags'}]}).then(ok,bad);},
 };}};
 const modules={'@/lib/packaging-pricing-v5/frame-commercial-quantity':loadTs('../../src/lib/packaging-pricing-v5/frame-commercial-quantity.ts',__filename),'@/lib/packaging-pricing-v5/frame-family-geometry':loadTs('../../src/lib/packaging-pricing-v5/frame-family-geometry.ts',__filename),'./stark-commercial-intent':intent,'./learning-access.server':{GURU_STARK_ORG:org},'@/lib/workspace/auth':{getWorkspaceAccess:async()=>({organization:{id:workspaceOrg},user:{id:'sales'},membership:{is_active:true},currentRoles:['sales']})},'@/lib/workspace/permissions':{hasWorkspaceCapability:()=>role},'@/lib/packaging-pricing-v5/sales-options':{isPackagingPricingV5EnabledForOrg:async o=>{assert.equal(o,org);return enabled;},listSalesPackagingPricingV5Options:async()=>({families:[],templates:[]})},'@/lib/packaging-pricing-v5/frame-sales-options':{listSalesPackagingFramePricingV5Options:async o=>{assert.equal(o,org);calls.push('full-frame-pricing-context');return {templates:Array.from({length:templates},()=>({id:'one',supply_form:form,supply_label:form.endsWith('_roll')?'Roll':'Pouch',constructions:[{name:'Published film',internal_cost:92511}]}))};}}};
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
 const ambiguous=fixture({templates:2});assert.match((await ambiguous.ask('MOQ for Center Seal roll?')).answer,/could not verify/);assert.deepEqual(ambiguous.calls,['packaging_pricing_templates']);
 assert.match((await fixture({fail:true}).ask('MOQ for Center Seal roll?')).answer,/could not verify/);
});

test('screenshot roll questions use one published rule, keep open-web dimensions, and do not guess a cost', async () => {
 for (const [question, dimensions, cost] of [
  ['What is mog for 250x275 3 sidereal roll form and what will be the cost','250 × 275',true],
  ['What is the MOQ for 3 side seal roll form 120x 320','120 × 320',false],
  ['How much for 120 mm × 320 mm 3SS roll with CMYK and 50 kg?','120 × 320',true],
 ]) {
  const f=fixture({form:'three_side_seal_roll',minimum:null});
  const answer=await f.ask(question);
  assert.match(answer.answer,/250 m of machine run/);
  assert.ok(answer.answer.includes(dimensions+' mm as open web width × repeat length'));
  assert.match(answer.answer,/Roll pricing is per kg/);
  if (cost) assert.match(answer.answer,/enter laminate construction/);
  if (question.includes('CMYK')) assert.doesNotMatch(answer.answer,/print option|order quantity/);
  assert.doesNotMatch(answer.answer,/₹|INR|internal cost/);
  assert.equal(answer.href,'/quick-quote');
  assert.deepEqual(f.calls,['packaging_pricing_templates','packaging_service_families']);
 }
});

test('an explicit price or size follow-up retains a known frame form without picking an unrelated product', async () => {
 assert.equal(intent.resolveStarkFaqTurn('And what will be the cost?', 'What is the MOQ for 3SS roll 120 × 320?'), 'Price for Three Side Seal roll 120 x 320 mm');
 assert.equal(intent.resolveStarkFaqTurn('250 × 275 mm', 'What is the price for 3 side seal roll?'), 'Price for Three Side Seal roll 250 x 275 mm');
 assert.equal(intent.resolveStarkFaqTurn('And what will be the cost?', 'Please review quote Q-28900'), 'And what will be the cost?');
});

test('roll answers do not treat finished-pouch inputs as open web or certify an invalid frame fit', async () => {
 const f=fixture({form:'three_side_seal_roll',minimum:null});
 assert.match((await f.ask('What is the MOQ for Three Side Seal roll if the finished pouch size is 120 × 320?')).answer,/not finished pouch dimensions/);
 assert.match((await f.ask('MOQ for Three Side Seal roll 900 × 1200?')).answer,/do not fit/);
 assert.match((await fixture({form:'three_side_seal_roll',quoteable:false}).ask('MOQ for Three Side Seal roll 120 × 320?')).answer,/could not verify a single published template/);
 const off=fixture({enabled:false,form:'three_side_seal_roll'});
 assert.doesNotMatch((await off.ask('MOQ for Three Side Seal roll 120 × 320?')).answer,/250 m/);
 assert.deepEqual(off.calls,[]);
});

test('published stand-up extremes are dynamically selected by face area, excluding custom and invalid sizes', async () => {
 const f=fixture({sizes:[
  {width_mm:'280',height_mm:'360',bottom_gusset_each_mm:'60',is_custom:'false'},
  {width_mm:0,height_mm:1,bottom_gusset_each_mm:1,is_custom:null},
  {width_mm:999,height_mm:999,bottom_gusset_each_mm:30,is_custom:'true'},
  {width_mm:'80',height_mm:'130',bottom_gusset_each_mm:'25',is_custom:null},
  {width_mm:145,height_mm:110,bottom_gusset_each_mm:40,is_custom:false},
 ]});
 const largest=await f.ask('What is the biggest size of stand pouch we can build?');
 assert.match(largest.answer,/Largest: 280 × 360 mm, bottom gusset 60\+60 mm/);
 assert.match(largest.answer,/not manufacturing limits/);
 assert.doesNotMatch(largest.answer,/80 × 130|999/);
 const smallest=await f.ask('What is the smallest size of stand-up pouch we can build?');
 assert.match(smallest.answer,/Smallest: 80 × 130 mm, bottom gusset 25\+25 mm/);
 const both=await f.ask('What are the smallest and largest Stand Up Pouch sizes?');
 assert.match(both.answer,/Smallest: .*Largest:/);
 assert.equal(both.href,'/quick-quote');
 assert.match((await fixture().ask('What is the largest SUP size?')).answer,/could not verify the published standard/);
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

test('Guru minimum uses the same occupied meterage and inclusive cap as Quick Quote', async () => {
 const out = await fixture({form:'three_side_seal_pouch',minimum:250}).ask('What is the MOQ for Three Side Seal pouch 100 × 150 mm?');
 assert.match(out.answer,/5,000 pieces for a 100 × 150 mm/);
 assert.match(out.answer,/250 m production run/);
});
