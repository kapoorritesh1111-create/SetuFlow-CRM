import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
const fixture = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const host = 'mail.setuflowcrm.com';
const origin = 'https://'+host;
const mockAccess = `export async function getDriveAccess(host){globalThis.driveCalls.push(['access',host]);return globalThis.driveActor}`;
const mockStore = `
const call=(name,...args)=>{globalThis.driveCalls.push([name,...args]);return globalThis.driveResults[name]??{status:'hidden'}};
export async function listDrive(c,q){return call('list',c,q)}
export async function ownerRpc(c,fn,params){return call('rpc',c,fn,params)}
export async function copyDriveAttachment(c,a,b){return call('copy',c,a,b)}
export async function driveDownload(c,f,g){return call('download',c,f,g)}
export async function shareDrive(c,t,id,email,days){return call('share',c,t,id,email,days)}
export async function shareList(c,inc,page){return call('shareList',c,inc,page)}
export async function revokeDrive(c,g){return call('revoke',c,g)}
`;
const result=await build({
  stdin:{contents:"export {POST} from './src/app/api/workspace/drive/library/route';export {isWorkspaceDriveHost} from './src/lib/workspace/drive/host';export {parseDriveRequest} from './src/lib/workspace/drive/library-http';",resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,format:'esm',platform:'node',
  plugins:[{name:'drive-mock',setup(p){p.onResolve({filter:/^@\/lib\/workspace\/drive\/(access\.server|library-store\.server)$/},x=>({path:x.path,namespace:'fixture'}));p.onLoad({filter:/.*/,namespace:'fixture'},x=>({contents:x.path.endsWith('access.server')?mockAccess:mockStore}));}}]
});
const {POST,isWorkspaceDriveHost,parseDriveRequest}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const actor={organizationId:fixture,userId:other,canOwn:true};
const req=(body,headers={})=>new Request(origin+'/api/workspace/drive/library',{method:'POST',headers:{origin,'sec-fetch-site':'same-origin','content-type':'application/json',host,...headers},body:JSON.stringify(body)});
function reset(){globalThis.driveActor=actor;globalThis.driveCalls=[];globalThis.driveResults={};}
test('only exact production Mail or verified project preview receives opt-in Drive',()=>{
  const prod={SETU_WORKSPACE_DRIVE_ENABLED:'true',VERCEL_ENV:'production'};
  const prev={...prod,VERCEL_ENV:'preview',VERCEL:'1',VERCEL_PROJECT_ID:'prj_j3kkTnBcjXKyLLEw9IEMXBfVzfFG',VERCEL_URL:'private-preview.vercel.app',VERCEL_PROJECT_PRODUCTION_URL:'public.vercel.app'};
  assert.equal(isWorkspaceDriveHost(host,prod),true);assert.equal(isWorkspaceDriveHost('www.setuflowcrm.com',prod),false);
  assert.equal(isWorkspaceDriveHost(host,{...prod,SETU_WORKSPACE_DRIVE_ENABLED:'false'}),false);
  assert.equal(isWorkspaceDriveHost('private-preview.vercel.app',prev),true);
  assert.equal(isWorkspaceDriveHost('public.vercel.app',prev),false);assert.equal(isWorkspaceDriveHost('private-preview.vercel.app',{...prev,VERCEL_PROJECT_ID:'wrong'}),false);
});
test('parser disallows caller-provided owner, recipient id, org or email masquerade',()=>{
  const vals=[{action:'create-folder',name:' /private'},{action:'rename',fileId:fixture,name:'../x'},{action:'list',query:{query:'',sort:'newest',page:1,ownerId:other}},{action:'share',target:'file',targetId:fixture,email:'x@example.test',recipientId:other,days:7},{action:'download',fileId:fixture,organizationId:other},{action:'share',target:'file',targetId:fixture,email:'name <x@example.test>',days:7}];
  for(const v of vals)assert.equal(parseDriveRequest(v),null);
  assert.equal(parseDriveRequest({action:'share',target:'folder',targetId:fixture,email:'X@example.test',days:7}).email,'x@example.test');
});
test('actual route denies cross-site, missing account and forged data before content access',async()=>{
  reset();assert.equal((await POST(req({action:'list',query:{query:'',sort:'newest',page:1}}, {origin:'https://wrong.test'}))).status,404);
  assert.deepEqual(globalThis.driveCalls,[]);
  assert.equal((await POST(req({action:'download',fileId:fixture},{host:'www.setuflowcrm.com'}))).status,404);
  assert.deepEqual(globalThis.driveCalls,[]);
  assert.equal((await POST(req({action:'list',query:{query:'',sort:'newest',page:1},ownerId:other}))).status,400);
  assert.deepEqual(globalThis.driveCalls,[]);
  globalThis.driveActor=null;
  assert.equal((await POST(req({action:'download',fileId:fixture}))).status,404);
  assert.deepEqual(globalThis.driveCalls,[['access',host]]);
});
test('actual route sends scoped folder, file, and copy actions to server stores, never provides unsigned object paths',async()=>{
  reset();globalThis.driveResults.rpc={status:'created'};globalThis.driveResults.copy={status:'saved'};
  assert.equal((await POST(req({action:'create-folder',name:'Contracts'}))).status,200);
  assert.deepEqual(globalThis.driveCalls[1],['rpc',actor,'workspace_drive_pilot_folder_create',{p_name:'Contracts'}]);
  assert.equal((await POST(req({action:'create-folder',name:'Meetings'}))).status,400);
  assert.equal((await POST(req({action:'copy-mail',attachmentId:fixture,mailboxId:other}))).status,200);
  globalThis.driveResults.download={bytes:new Uint8Array([123]),file:{filename:'hello.pdf'}};
  const res=await POST(req({action:'download',fileId:fixture}));
  assert.equal(res.status,200);assert.equal(res.headers.get('content-type'),'application/octet-stream');assert.match(res.headers.get('cache-control'),/no-store/);assert.match(res.headers.get('content-disposition'),/attachment/);
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()),new Uint8Array([123]));
});
test('all sharing actions remain off until separately gated and exact IDs forwarded once enabled',async()=>{
  reset();const old=process.env.SETU_WORKSPACE_DRIVE_MEMBER_SHARES_ENABLED;
  try{
    delete process.env.SETU_WORKSPACE_DRIVE_MEMBER_SHARES_ENABLED;
    const v={action:'share',target:'file',targetId:fixture,email:'support@example.test',days:7};
    assert.equal((await POST(req(v))).status,404);assert.equal(globalThis.driveCalls.length,1);
    process.env.SETU_WORKSPACE_DRIVE_MEMBER_SHARES_ENABLED='true';globalThis.driveResults.share={status:'shared',files:1};
    assert.equal((await POST(req(v))).status,200);assert.deepEqual(globalThis.driveCalls.at(-1),['share',actor,'file',fixture,'support@example.test',7]);
  }finally{if(old===undefined)delete process.env.SETU_WORKSPACE_DRIVE_MEMBER_SHARES_ENABLED;else process.env.SETU_WORKSPACE_DRIVE_MEMBER_SHARES_ENABLED=old;}
});
