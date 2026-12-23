import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
const mocks={
 'server-only':'',
 '@/lib/supabase/admin':'export function createAdminSupabaseClient(){return globalThis.driveAccessFixture.db}',
 '@/lib/workspace/auth':'export function getCurrentWorkspace(){return globalThis.driveAccessFixture.workspace}',
 '@/lib/workspace/transcript/owner-session':'export function verifyPilotSession(){return globalThis.driveAccessFixture.verified}',
};
const bundle=await build({entryPoints:['src/lib/workspace/drive/access.server.ts'],platform:'node',format:'esm',bundle:true,write:false,plugins:[{name:'access',setup(p){p.onResolve({filter:/^(server-only|@\/lib\/supabase\/admin|@\/lib\/workspace\/(auth|transcript\/owner-session))$/},x=>({path:x.path,namespace:'fixture'}));p.onLoad({filter:/.*/,namespace:'fixture'},x=>({contents:mocks[x.path]}));}}]});
const {getDriveAccess}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const org='11111111-1111-4111-8111-111111111111',user='22222222-2222-4222-8222-222222222222',host='mail.setuflowcrm.com';
test('actual Drive access accepts only the verified current member and checks active mail entitlement and quota/share',async()=>{
 const env={...process.env};delete process.env.SETU_WORKSPACE_DRIVE_MULTIUSER_ENABLED;Object.assign(process.env,{SETU_WORKSPACE_DRIVE_ENABLED:'true',VERCEL_ENV:'production',SETU_WORKSPACE_DRIVE_MEMBER_SHARES_ENABLED:'true'});
 const workspace={user:{id:user},organization:{id:org},membership:{organization_id:org,user_id:user,is_active:true}};
 const rows={organization_members:{user_id:user},org_module_grants:{enabled:true},organization_member_product_access:{mail_enabled:true},mail_entitlements:{status:'active',storage_limit_bytes:1000000000},workspace_drive_pilot_quota:{singleton:true}};
 let share=[],error=false,eligible=true,ensure=true;let calls=[];
 const db={
  from(table){const scoped={};return {select(){return this},eq(k,v){scoped[k]=v;return this},in(k,v){scoped[k]=v;return this},limit(){calls.push([table,scoped]);return {data:rows[table]??[],error:error?{}:null}},maybeSingle(){calls.push([table,scoped]);return {data:rows[table]??null,error:error?{}:null}}}},
  rpc(name,args){calls.push([name,args]);return {data:name==='workspace_drive_owner_license'?eligible:name==='workspace_drive_ensure_owner_quota'?ensure:share,error:null}}
 };
 globalThis.driveAccessFixture={db,workspace,verified:true};
 try{
  assert.equal(await getDriveAccess('www.setuflowcrm.com'),null);assert.deepEqual(calls,[]);
  assert.equal((await getDriveAccess(host)).canOwn,true);
  assert.ok(calls.every(([table,scope])=>scope.organization_id===org));
  globalThis.driveAccessFixture.workspace={...workspace,membership:{...workspace.membership,user_id:org}};calls=[];
  assert.equal(await getDriveAccess(host),null);assert.deepEqual(calls,[]);
  globalThis.driveAccessFixture.workspace=workspace;
  rows.organization_member_product_access={mail_enabled:false};assert.equal(await getDriveAccess(host),null);
  rows.organization_member_product_access={mail_enabled:true};rows.mail_entitlements={status:'inactive'};assert.equal(await getDriveAccess(host),null);
  rows.mail_entitlements={status:'active',storage_limit_bytes:1000000000};globalThis.driveAccessFixture.verified=false;assert.equal(await getDriveAccess(host),null);
  globalThis.driveAccessFixture.verified=true;error=true;assert.equal(await getDriveAccess(host),null);error=false;
  rows.workspace_drive_pilot_quota=null;assert.equal(await getDriveAccess(host),null);
  share=[{fileId:'assigned'}];assert.equal((await getDriveAccess(host)).canOwn,false);
  assert.deepEqual(calls.at(-1),['workspace_drive_member_shared_list',{p_org:org,p_recipient:user,p_offset:0}]);
  rows.organization_member_product_access=null;rows.mail_mailbox_access=[];assert.equal(await getDriveAccess(host),null,'org-only member is not a Mail user even for receiving shares');
  rows.mail_mailbox_access=[{mailbox_id:'33333333-3333-4333-8333-333333333333'}];rows.mail_mailboxes=[];
  assert.equal(await getDriveAccess(host),null,'inactive mailbox cannot qualify');
  rows.mail_mailboxes=[{id:'33333333-3333-4333-8333-333333333333'}];
  assert.equal((await getDriveAccess(host)).canOwn,false,'legacy assigned readable active mailbox qualifies for named share');
  rows.organization_member_product_access={mail_enabled:false};assert.equal(await getDriveAccess(host),null,'explicit Mail denial overrides assigned mailbox');
  rows.organization_member_product_access={mail_enabled:true};share=[];
  process.env.SETU_WORKSPACE_DRIVE_MULTIUSER_ENABLED='true';calls=[];
  assert.equal((await getDriveAccess(host)).canOwn,true,'navigation may show eligible Drive');
  assert.equal(calls.some(([name])=>name==='workspace_drive_ensure_owner_quota'),false,'navigation cannot allocate storage');
  assert.equal((await getDriveAccess(host,{provision:true})).canOwn,true);
  assert.deepEqual(calls.at(-1),['workspace_drive_ensure_owner_quota',{p_org:org,p_owner:user}]);
  ensure=false;assert.equal(await getDriveAccess(host,{provision:true}),null,'unavailable migration/capability fails closed');
  eligible=false;calls=[];assert.equal(await getDriveAccess(host,{provision:true}),null);
  assert.equal(calls.some(([name])=>name==='workspace_drive_ensure_owner_quota'),false,'no provision without SQL eligibility');

 }finally{delete globalThis.driveAccessFixture;for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env);}
});
