import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';

const org='32b14462-1679-42f5-9867-12a449590130';
const owner='6e6d0841-f90a-4a5d-8bba-a1f986720645';
const file='8a9e0841-f90a-4a5d-8bba-a1f986720645';
const origin='https://setu-synthetic-preview.vercel.app';
const label='sample from an authorized test';
const bytes=Buffer.from(JSON.stringify({format:'setu-transcript-v1',language:'en',timing:'estimated',
  lines:[{speaker:'Speaker',text:label,startMs:0,endMs:100}]}));
const result=await build({stdin:{contents:"export { POST } from './src/app/api/workspace/drive/meeting-transcripts/route'; export { canShowOwnerMeetings } from './src/lib/workspace/transcript/owner-session';",resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'synthetic-adapters',setup(b){
  b.onResolve({filter:/^server-only$/},()=>({path:'server-only',namespace:'test-only'}));
  b.onLoad({filter:/.*/,namespace:'test-only'},()=>({contents:''}));
  const stubs={'@/lib/ai/provider':'getAiProvider','@/lib/supabase/admin':'createAdminSupabaseClient',
    '@/lib/supabase/server':'createClient','@/lib/workspace/auth':'getCurrentWorkspace'};
  b.onResolve({filter:/^@\//},({path})=>stubs[path]?{path:stubs[path],namespace:'test'}:undefined);
  b.onLoad({filter:/.*/,namespace:'test'},({path})=>({contents:'export const '+path+' = (...a)=>globalThis.__testRoute.'+path+'(...a)'}));
}}]});
const { POST, canShowOwnerMeetings }=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));

function fixture(t,options={}){
  const value={VERCEL:'1',VERCEL_ENV:'preview',VERCEL_TARGET_ENV:'preview',
    VERCEL_PROJECT_ID:'prj_j3kkTnBcjXKyLLEw9IEMXBfVzfFG',VERCEL_GIT_COMMIT_REF:'feature/s52-packaging-business-intelligence',
    VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),SETU_WORKSPACE_PREVIEW_COMMIT:'a'.repeat(40),VERCEL_DEPLOYMENT_ID:'dpl_synthetic0000000000',
    VERCEL_URL:new URL(origin).host,SETU_WORKSPACE_PREVIEW_HOST:new URL(origin).host,VERCEL_PROJECT_PRODUCTION_URL:'live.vercel.app',
    SETU_WORKSPACE_PREVIEW_ENABLED:'true',SETU_WORKSPACE_PREVIEW_START:new Date(Date.now()-1000).toISOString(),
    SETU_WORKSPACE_PREVIEW_END:new Date(Date.now()+100000).toISOString(),
    SETU_WORKSPACE_PREVIEW_OWNER_ID:owner,SETU_WORKSPACE_PREVIEW_ORGANIZATION_ID:org,
    SETU_WORKSPACE_PREVIEW_TRANSCRIPT_GURU_PROVIDER:'fixture',...options.env};
  const old=Object.fromEntries(Object.keys(value).map(key=>[key,process.env[key]]));
  Object.assign(process.env,value);
  t.after(()=>{for(const [key,v] of Object.entries(old))if(v===undefined)delete process.env[key];else process.env[key]=v;delete globalThis.__testRoute;});
  const counts={auth:0,admin:0,guru:0};
  const row={id:file,meeting_id:file,room_id:'test',provider_run:'test',stop_revision:1,
    owner_user_id:owner,organization_id:org,status:'ready',size_bytes:bytes.byteLength,
    sha256:createHash('sha256').update(bytes).digest('hex')};
  globalThis.__testRoute={
    async getCurrentWorkspace(){counts.auth++;return {
      user:options.noUser?null:{id:options.user??owner},organization:{id:options.org??org},
      membership:{is_active:true,user_id:options.user??owner,organization_id:options.org??org},
    };},
    async createClient(){return {auth:{
      async getUser(){return {data:{user:{id:owner,email_confirmed_at:'2026-01-01'}}};},
      mfa:{async getAuthenticatorAssuranceLevel(){return {data:{currentLevel:options.mfa??'aal2',nextLevel:'aal2'}};}},
    }};},
    getAiProvider(){return {name:'fixture',configured:()=>true,async invoke(task,payload){counts.guru++;assert.equal(task,'meeting_transcript_draft');
      assert(payload.prompt.includes('solely as quoted data'));return {
      ok:true,data:options.draft??{summary:'Test draft',highlights:[],evidence:[1]},
    };}};},
    createAdminSupabaseClient(){counts.admin++;return {
      async rpc(name,args){
        assert.equal(args.p_owner,owner);assert.equal(args.p_org,org);
        if(name.endsWith('_owner_ok'))return {data:!options.revoked};
        if(name.endsWith('_list'))return {data:[row]};
        if(name.endsWith('_read'))return {data:args.p_file===file?row:null};
        throw Error('unexpected write');
      },
      storage:{from(bucket){assert.equal(bucket,'setu-workspace-drive-pilot');return {
        download(path){assert.equal(path,[org,owner,file].join('/'));return {async asStream(){return {
          data:new ReadableStream({start(c){c.enqueue(bytes);c.close();}}),
        };}};},
      };}},
    };},
  };
  return counts;
}
const req=(field={action:'list',offset:0},site='same-origin')=>new Request(origin+'/api/workspace/drive/meeting-transcripts',{
  method:'POST',headers:{origin,'sec-fetch-site':site,'content-type':'application/json'},body:JSON.stringify(field),
});
test('signed-in organizer can read the verified private copy and generate a review-only draft',async t=>{
  const f=fixture(t);let r=await POST(req());assert.equal(r.status,200);assert.equal((await r.json())[0].id,file);
  r=await POST(req({action:'reopen',objectId:file}));assert.equal((await r.json()).lines[0].text,label);
  r=await POST(req({action:'guru-draft',objectId:file,mode:'summary'}));
  assert.deepEqual(await r.json(),{draft:{summary:'Test draft',highlights:[],evidence:[1]},requiresReview:true,sent:false});
  assert.equal(f.guru,1);
});
for(const draft of [
  {summary:'No evidence',highlights:[]},
  {summary:'Extra fields rejected',highlights:[],evidence:[1],source:'provider'},
  {summary:'Cites outside the document',highlights:[],evidence:[2]},
]){
  test('private route rejects an invalid transcript draft: '+draft.summary,async t=>{
    const f=fixture(t,{draft});
    const r=await POST(req({action:'guru-draft',objectId:file,mode:'analysis'}));
    assert.equal(r.status,404);assert.equal(f.guru,1);
  });
}
test('production never opens a session through this route',async t=>{
  const f=fixture(t,{env:{VERCEL_ENV:'production'}});assert.equal((await POST(req())).status,404);assert.equal(f.auth,0);
});
test('cross-site requests never load a session',async t=>{
  const f=fixture(t);assert.equal((await POST(req(undefined,'cross-site'))).status,404);assert.equal(f.auth,0);
});
for(const [name,options] of [['signed-out guest',{noUser:true}],['other member',{user:file}],['tenant switch',{org:file}],['pending MFA',{mfa:'aal1'}]]){
 test(name+' cannot access organizer storage',async t=>{
   const f=fixture(t,options);assert.equal((await POST(req())).status,404);assert.equal(f.admin,0);
 });
}
test('revoked Drive grant prevents provider invocation',async t=>{
  const f=fixture(t,{revoked:true});assert.equal((await POST(req({action:'guru-draft',objectId:file,mode:'summary'}))).status,404);
  assert.equal(f.guru,0);
});
test('mismatched immutable preview commit never opens a session',async t=>{
  const f=fixture(t,{env:{SETU_WORKSPACE_PREVIEW_COMMIT:'b'.repeat(40)}});
  assert.equal((await POST(req())).status,404);assert.equal(f.auth,0);
});
test('unapproved Guru provider is never invoked',async t=>{
  const f=fixture(t,{env:{SETU_WORKSPACE_PREVIEW_TRANSCRIPT_GURU_PROVIDER:'different-provider'}});
  assert.equal((await POST(req({action:'guru-draft',objectId:file,mode:'summary'}))).status,404);
  assert.equal(f.guru,0);
});

test('Drive Meetings UI is visible only to the owner on the exact protected host',async t=>{
  fixture(t);
  const w=await globalThis.__testRoute.getCurrentWorkspace();
  assert.equal(await canShowOwnerMeetings(new URL(origin).host,w),true);
  assert.equal(await canShowOwnerMeetings('mail.setuflowcrm.com',w),false);
  assert.equal(await canShowOwnerMeetings(new URL(origin).host,{...w,user:{id:file}}),false);
  assert.equal(await canShowOwnerMeetings(new URL(origin).host,{...w,organization:{id:file}}),false);
});
test('Drive Meetings UI also requires satisfied MFA',async t=>{
  fixture(t,{mfa:'aal1'});
  const w=await globalThis.__testRoute.getCurrentWorkspace();
  assert.equal(await canShowOwnerMeetings(new URL(origin).host,w),false);
});

test('Sprint 54 preview is explicitly opt-in and bound to exact branch, commit and deployment',async()=>{
 const {verifyPreview}=await import('../../src/lib/workspace/transcript/owner-route-runtime.mjs');
 const now=Date.now(), url=new URL('https://s54-synthetic.vercel.app');
 const env={VERCEL:'1',VERCEL_ENV:'preview',VERCEL_TARGET_ENV:'preview',VERCEL_PROJECT_ID:'prj_j3kkTnBcjXKyLLEw9IEMXBfVzfFG',
   VERCEL_GIT_COMMIT_REF:'feature/s54-workspace-integration',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),SETU_WORKSPACE_PREVIEW_COMMIT:'a'.repeat(40),
   VERCEL_DEPLOYMENT_ID:'dpl_abcdefghijklmnop',VERCEL_URL:url.host,VERCEL_PROJECT_PRODUCTION_URL:'live.vercel.app',
   SETU_WORKSPACE_PREVIEW_ENABLED:'true',SETU_WORKSPACE_PREVIEW_START:new Date(now-1000).toISOString(),SETU_WORKSPACE_PREVIEW_END:new Date(now+60000).toISOString()};
 assert.equal(verifyPreview(env,url,now),false);
 assert.equal(verifyPreview({...env,SETU_WORKSPACE_PREVIEW_BRANCH:'feature/s54-workspace-integration'},url,now),true);
 assert.equal(verifyPreview({...env,SETU_WORKSPACE_PREVIEW_BRANCH:'main',VERCEL_GIT_COMMIT_REF:'main'},url,now),false);
 assert.equal(verifyPreview({...env,SETU_WORKSPACE_PREVIEW_BRANCH:'feature/s54-workspace-integration',VERCEL_ENV:'production'},url,now),false);
});
