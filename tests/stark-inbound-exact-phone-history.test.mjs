import fs from 'node:fs';
import assert from 'node:assert/strict';
import ts from 'typescript';
const stripTypeScriptTypes = source => ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const read = f => fs.readFileSync(new URL(f,import.meta.url),'utf8');
const code=stripTypeScriptTypes(read('../src/features/integrations/interakt/shared-inbound-conversation.ts').replace("import 'server-only';","").replace(/import \{ createClient \}[^;]+;/,"const createClient = () => globalThis.mockDb;").replace(/import \{ requireWorkspace \}[^;]+;/,"const requireWorkspace = () => globalThis.mockWorkspace;").replace(/import \{ reconcileInteraktConversation \}[^;]+;/,"const reconcileInteraktConversation = globalThis.realReconcile;"));
const reconciliation=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(read('../src/features/integrations/interakt/conversation-reconciliation.ts'))).toString('base64'));
globalThis.realReconcile=reconciliation.reconcileInteraktConversation;
const {readSharedInboundConversation}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const org='b97913cb-3b95-4247-8ced-ffdc0d392d2a', selected={id:'selected',organization_id:org,source_provider:'interakt',full_phone_number:'+91 12345 67890'};
const variants=[selected,{id:'variant',source_provider:'indiamart',full_phone_number:null,phone_number:'1234567890'}];
let seen=[], related, fail, messageRows, answerRows;
function setup(data,error=null){seen=[];related=data;fail=error;messageRows=[];answerRows=[];globalThis.mockWorkspace={organization:{id:org}};globalThis.mockDb={
 rpc:async(name,args)=>{seen.push({name,args});return {data:related,error:fail}},
 from(table){let state={table};const builder={
 select(){return builder},eq(k,v){state[k]=v;return builder},in(k,v){state[k]=v;return builder},order(){return builder},limit(n){state.limit=n;return builder},maybeSingle:async()=>({data:selected,error:null}),then(resolve){seen.push(state);return Promise.resolve({data:table==='lead_intake_messages'?messageRows:answerRows,error:null}).then(resolve)}
 };return builder;}}}
let r;
setup(variants); r=await readSharedInboundConversation('selected');assert.equal(r.historyLimited,false);assert.equal(r.error,null);assert.deepEqual(seen[0],{name:'stark_inbound_related_phone_rows',args:{p_organization_id:org,p_phone:'911234567890'}});assert.deepEqual(seen[1].intake_id,['selected','variant']);
setup([]);r=await readSharedInboundConversation('selected');assert.equal(r.historyLimited,true);assert.match(r.error,/incomplete/);assert.deepEqual(seen[1].intake_id,['selected']);
setup(null,new Error('DB error'));r=await readSharedInboundConversation('selected');assert.equal(r.historyLimited,true);assert.match(r.error,/unavailable/);assert.deepEqual(seen[1].intake_id,['selected']);
setup(Array.from({length:101},(_,i)=>({...variants[1],id:'related'+i})));r=await readSharedInboundConversation('selected');assert.equal(r.historyLimited,true);assert.equal(r.error,null);assert.equal(seen[1].intake_id.length,101);assert(seen[1].intake_id.includes('selected'));
setup(variants); r=await readSharedInboundConversation('selected',{exactIntakeOnly:true});assert(!seen.some(x=>x.name));assert.deepEqual(seen[0].intake_id,['selected']);
setup([selected,{...variants[1],phone_number:'2223334444'}]);r=await readSharedInboundConversation('selected');assert.equal(r.historyLimited,true);assert.match(r.error,/incomplete/);assert.deepEqual(seen[1].intake_id,['selected']);
setup(variants);answerRows=Array.from({length:501},(_,i)=>({id:i}));r=await readSharedInboundConversation('selected');assert.equal(r.historyLimited,true);assert.equal(r.answers.length,500);assert.equal(seen[2].limit,501);
console.log('PASS 7 app scenarios: exact authorized matching RPC args, no empty match, explicit failure, capped + selected, exact only, normalization mismatch, answers cap.');
