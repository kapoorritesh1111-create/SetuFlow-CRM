import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { AccessToken } from 'livekit-server-sdk';
const path='/api/workspace/meet-guest/';
const host='setu-flow-synthetic.vercel.app',origin='https://'+host;
const guestOrigin='https://setu-meet-guest-synthetic.vercel.app', providerOrigin='wss://synthetic.livekit.cloud';
const id='8a9e0841-f90a-4a5d-8bba-a1f986720645',org='32b14462-1679-42f5-9867-12a449590130',owner='6e6d0841-f90a-4a5d-8bba-a1f986720645';
const now=Date.now(),ends=now+25*60_000,start=now-60_000;
globalThis.require=createRequire(import.meta.url);
const exports={ '@/lib/supabase/server':'createClient','@/lib/workspace/auth':'getCurrentWorkspace',
 '@/lib/workspace/transcript/owner-session':'canShowOwnerMeetings' };
const bundle=await build({entryPoints:['src/app/api/workspace/meet-guest/[eventId]/route.ts'],bundle:true,platform:'node',write:false,
 format:'esm',external:['livekit-server-sdk'],plugins:[{name:'synthetic-auth',setup(b){
  b.onResolve({filter:/^server-only$/},()=>({path:'empty',namespace:'empty'}));
  b.onLoad({filter:/.*/,namespace:'empty'},()=>({contents:''}));
  b.onResolve({filter:/^@\//},({path})=>exports[path]?{path:exports[path],namespace:'stub'}:undefined);
  b.onLoad({filter:/.*/,namespace:'stub'},({path})=>({contents:'export const '+path+'=(...args)=>globalThis.__meetFixture.'+path+'(...args)'}));
 }}]});
const sdkUrl=import.meta.resolve('livekit-server-sdk');
const source=bundle.outputFiles[0].text.replaceAll('"livekit-server-sdk"',JSON.stringify(sdkUrl));
const {POST}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));

function fixture(t,opts={}){
  const vars={VERCEL:'1',VERCEL_ENV:'preview',VERCEL_TARGET_ENV:'preview',VERCEL_PROJECT_ID:'prj_j3kkTnBcjXKyLLEw9IEMXBfVzfFG',
    VERCEL_GIT_COMMIT_REF:'feature/s52-packaging-business-intelligence',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),
    VERCEL_DEPLOYMENT_ID:'dpl_abcdefghijklmnop',SETU_WORKSPACE_GUEST_DEPLOYMENT_ID:'dpl_1234567890abcdef',SETU_WORKSPACE_GUEST_COMMIT_SHA:'b'.repeat(40),VERCEL_URL:host,VERCEL_PROJECT_PRODUCTION_URL:'live.vercel.app',
    SETU_WORKSPACE_PREVIEW_ENABLED:'true',SETU_WORKSPACE_PREVIEW_COMMIT:'a'.repeat(40),SETU_WORKSPACE_PREVIEW_HOST:host,
    SETU_WORKSPACE_PREVIEW_START:new Date(now-120_000).toISOString(),SETU_WORKSPACE_PREVIEW_END:new Date(ends+60_000).toISOString(),
    SETU_WORKSPACE_EXTERNAL_GUEST_EVENT_ID:id,SETU_WORKSPACE_EXTERNAL_GUEST_ORIGIN:guestOrigin,SETU_WORKSPACE_EXTERNAL_GUEST_PILOT:'true',
    LIVEKIT_URL:providerOrigin,
    SETU_MEET_GUEST_TRANSCRIPT_PILOT:'true',...opts.env};
  const prior=Object.fromEntries(Object.keys(vars).map(k=>[k,process.env[k]]));Object.assign(process.env,vars);
  const requests=[],query=[];
  globalThis.__meetFixture={
   getCurrentWorkspace:async()=>({user:{id:opts.user??owner},organization:{id:org}}),
   canShowOwnerMeetings:async(_,w)=>w.user.id===owner&&!opts.noMfa,
   createClient:async()=>({from(table){assert.equal(table,'calendar_events');return {select(){return this;},
      eq(k,v){query.push([k,v]);return this;},
      async maybeSingle(){return {data:{id,organization_id:org,owner_user_id:owner,status:'confirmed',visibility:'private',meeting_provider:'custom',
        title:'Fixture event',meeting_url:'/meet-pilot/event/'+id,starts_at:new Date(start).toISOString(),ends_at:new Date(ends).toISOString(),
        meeting_metadata:{preview_origin:origin,protected_calendar_preview:true,crm_guest_meeting_preview:true,external_guest_email_pilot:true},
        ...opts.row}};},
   };}}),
  };
  const old=globalThis.fetch;
  globalThis.fetch=async(url,r)=>{
    assert(String(url).endsWith('setu-workspace-guest-pilot-state'));
    assert.equal(r.headers.Authorization,'Bearer fake.workload.signature');
    const b=JSON.parse(r.body);assert.equal(b.eventId,id);requests.push(b.operation);
    if(b.operation==='room')return Response.json({ownerId:owner,organizationId:org,eventId:id,providerOrigin,endsAt:ends,
      opensAt:start-15*60_000,open:true,mediaClosed:false,allowScreenShare:false,externalGuestLimit:1,revision:3,
      crmBinding:{workspaceOrigin:origin,guestOrigin,workspaceProject:vars.VERCEL_PROJECT_ID,workspaceDeployment:vars.VERCEL_DEPLOYMENT_ID,
        workspaceCommit:vars.VERCEL_GIT_COMMIT_SHA,guestDeployment:vars.SETU_WORKSPACE_GUEST_DEPLOYMENT_ID,guestCommit:vars.SETU_WORKSPACE_GUEST_COMMIT_SHA},
      ...opts.room});
    if(b.operation==='crm_host_grant'){
      assert.deepEqual(Object.keys(b.input),['displayName']);
      const token=new AccessToken('synthetic-key','synthetic-test-secret-32-plus-chars',{identity:owner,ttl:90});
      token.addGrant({room:opts.mediaRoom??('setu-ext-'+org+'-'+id+'-3'),roomJoin:true,canPublish:true,canSubscribe:true,canPublishData:false,roomAdmin:false,roomRecord:false});
      return Response.json({url:providerOrigin,token:await token.toJwt()});
    }
    if(opts.coreOnly && b.operation==='close')return Response.json({closed:true,mediaClosed:false});
    if(opts.coreOnly && ['crm_room_disconnect','confirm_closed'].includes(b.operation))return Response.json(true);
    throw Error('Unexpected gateway operation');
  };
  t.after(()=>{globalThis.fetch=old;for(const [k,v] of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v;});
  return {requests,query};
}
function req(action='host-token', key=id, site='same-origin'){
 return new Request(origin+path+key,{method:'POST',headers:{host,origin,'sec-fetch-site':site,
  'content-type':'application/json','x-vercel-oidc-token':'fake.workload.signature'},body:JSON.stringify({action})});
}
test('host token only joins the stored meeting revision and carries no admin or recording grant',async t=>{
 const f=fixture(t); const r=await POST(req(),{params:{eventId:id}});
 assert.equal(r.status,200);
 const {url,token}=await r.json();assert.equal(url,providerOrigin);
 const v=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString());
 assert.equal(v.sub,owner);assert.equal(v.video.room,'setu-ext-'+org+'-'+id+'-3');assert.equal(v.video.roomJoin,true);
 assert(!v.video.roomAdmin&&!v.video.roomRecord);
 assert(v.exp-Math.floor(Date.now()/1000)<=119);
 assert.deepEqual(f.requests,['room','crm_host_grant','room']);
 assert(f.query.some(([k,v])=>k==='owner_user_id'&&v===owner));
});
for(const [name,opts] of [['ordinary event',{row:{meeting_metadata:{}}}],['wrong organizer',{user:id}],['MFA incomplete',{noMfa:true}],['production',{env:{VERCEL_ENV:'production'}}]]){
 test(name+' cannot load provider state',async t=>{
  const f=fixture(t,opts);assert.equal((await POST(req(),{params:{eventId:id}})).status,404);
  assert.deepEqual(f.requests,[]);
 });
}
test('room binding mismatch, cross-site and the retired staging capture path all fail closed',async t=>{
 const f=fixture(t,{room:{ownerId:id}});
 assert.equal((await POST(req('host-token',id,'cross-site'),{params:{eventId:id}})).status,404);
 const bad=await POST(req(),{params:{eventId:id}});assert.equal(bad.status,404);assert.deepEqual(f.requests,['room']);
 assert.equal((await POST(req('transcript-start'),{params:{eventId:id}})).status,404);
 assert(!f.requests.includes('transcript_host_start'));
});

test('host browser never receives a gateway token meant for another room revision',async t=>{
 const f=fixture(t,{mediaRoom:'setu-ext-'+org+'-'+id+'-4'});
 assert.equal((await POST(req(),{params:{eventId:id}})).status,404);
 assert.deepEqual(f.requests,['room','crm_host_grant','room']);
});

test('core-only organizer can end the call without contacting the transcript worker', async t => {
 const f=fixture(t,{coreOnly:true,env:{SETU_CRM_TRANSCRIPT_PROVIDER_READY:'0'}});
 for(const action of ['transcript-status','transcript-start','transcript-stop']){
   assert.equal((await POST(req(action),{params:{eventId:id}})).status,404);
 }
 assert.deepEqual(f.requests,[]);
 const result=await POST(req('finish'),{params:{eventId:id}});
 assert.equal(result.status,200);
 assert.deepEqual(await result.json(),{closed:true,disconnectPending:false});
 assert.deepEqual(f.requests,['room','close','crm_room_disconnect','confirm_closed']);
});
