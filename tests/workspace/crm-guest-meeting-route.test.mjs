import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
const owner='6e6d0841-f90a-4a5d-8bba-a1f986720645',org='32b14462-1679-42f5-9867-12a449590130';
const id='8a9e0841-f90a-4a5d-8bba-a1f986720645',attendeeId='9a9e0841-f90a-4a5d-8bba-a1f986720645';
const domainId='ca9e0841-f90a-4a5d-8bba-a1f986720645';
const origin='https://candidate.vercel.app',guestOrigin='https://setu-meet-guest-candidate.vercel.app';
const recipient='test@example.invalid';
const host=new URL(origin).host, providerOrigin='wss://synthetic.livekit.cloud';
const start=Math.ceil((Date.now()+5*60_000)/60_000)*60_000, end=start+30*60_000;
const date=value=>new Date(value).toISOString().slice(0,16);
const input={title:'Synthetic invite',timezone:'UTC',localStartsAt:date(start),localEndsAt:date(end),guestEmail:recipient};

const stubs={'@/lib/supabase/server':'createClient','@/lib/supabase/admin':'createAdminSupabaseClient',
 '@/lib/workspace/auth':'getCurrentWorkspace','@/lib/workspace/transcript/owner-session':'verifyPilotSession'};
const bundle=await build({entryPoints:['src/app/api/workspace/calendar/meet/route.ts'],bundle:true,write:false,
 platform:'node',format:'esm',plugins:[{name:'fixtures-only',setup(b){
  b.onResolve({filter:/^@\//},({path})=>stubs[path]?{path:stubs[path],namespace:'fixture'}:undefined);
  b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:'export const '+path+' = (...a)=>globalThis.__calendarFixture.'+path+'(...a)'}));
 }}]});
const {POST}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
function fixture(t, options={}){
  const state={event:null,attendee:null,order:[],email:null,reservation:null,requests:0,domainChecks:0,mailboxChecks:0};
  const prior=globalThis.fetch;
  const settings={VERCEL:'1',VERCEL_ENV:'preview',VERCEL_TARGET_ENV:'preview',VERCEL_PROJECT_ID:'prj_j3kkTnBcjXKyLLEw9IEMXBfVzfFG',
    VERCEL_GIT_COMMIT_REF:'feature/s52-packaging-business-intelligence',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),
    VERCEL_DEPLOYMENT_ID:'dpl_abcdefghijklmnop',SETU_WORKSPACE_GUEST_DEPLOYMENT_ID:'dpl_1234567890abcdef',SETU_WORKSPACE_GUEST_COMMIT_SHA:'b'.repeat(40),VERCEL_URL:host,VERCEL_PROJECT_PRODUCTION_URL:'live.vercel.app',
    SETU_WORKSPACE_PREVIEW_ENABLED:'true',SETU_WORKSPACE_PREVIEW_COMMIT:'a'.repeat(40),SETU_WORKSPACE_PREVIEW_HOST:host,
    SETU_WORKSPACE_PREVIEW_START:new Date(Date.now()-60_000).toISOString(),
    SETU_WORKSPACE_PREVIEW_END:new Date(end+120_000).toISOString(),SETU_WORKSPACE_PREVIEW_OWNER_ID:owner,
    SETU_WORKSPACE_PREVIEW_ORGANIZATION_ID:org,SETU_WORKSPACE_EXTERNAL_GUEST_EVENT_ID:id,
    SETU_WORKSPACE_EXTERNAL_GUEST_ORIGIN:guestOrigin,SETU_WORKSPACE_EXTERNAL_GUEST_PILOT:'true',SETU_WORKSPACE_EXTERNAL_GUEST_MAIL_ENABLED:'true',
    SETU_WORKSPACE_EXTERNAL_GUEST_MAIL_RECIPIENT:recipient,SETU_WORKSPACE_EXTERNAL_GUEST_MAIL_RESEND_DOMAIN_ID:domainId,
    SETU_WORKSPACE_GUEST_PREVIEW_ACCESS_URL:guestOrigin+'/join/'+id+'?_vercel_share='+'b'.repeat(24),
    SETU_WORKSPACE_GUEST_PREVIEW_ACCESS_ENDS_AT:new Date(end+60_000).toISOString(),
    LIVEKIT_URL:providerOrigin,RESEND_API_KEY:'synthetic-fixture',...options.env};
  const previous=Object.fromEntries(Object.keys(settings).map(k=>[k,process.env[k]]));Object.assign(process.env,settings);
  const workspace={user:{id:options.user??owner},organization:{id:org},membership:{user_id:owner,organization_id:org,is_active:true}};
  const db={from(table){
    const q={filters:{},op:null,value:null,
      eq(key,value){this.filters[key]=value;return this;},in(){return this;},order(){return this;},limit(){return this;},select(){return this;},
      update(value){this.op='update';this.value=value;return this;},insert(value){this.op='insert';this.value=value;return this;},
      maybeSingle(){return this.result();},single(){return this.result();},then(a,b){return Promise.resolve(this.result()).then(a,b);},
      result(){
        if(table==='org_module_grants')return {data:{enabled:true}};
        if(table==='calendar_events'){
          if(this.op==='insert'){
            if(state.event)return {error:{code:'23505'}};
            state.order.push('persist-event');
            state.event={...this.value,status:'confirmed'};
            return {data:{id}};
          }
          assert.equal(this.filters.organization_id,org);assert.equal(this.filters.owner_user_id,owner);
          return {data:{...state.event,calendar_attendees:state.attendee?[state.attendee]:[]}};
        }
        if(table==='calendar_attendees'){
          if(this.op==='insert'){state.order.push('persist-attendee');state.attendee={...this.value,id:attendeeId,response_token:'never-in-guest-email'};}
          else state.attendee={...state.attendee,...this.value};
          return {};
        }
        if(table==='mail_mailbox_access')return {data:options.noMailbox?[]:[{mailbox_id:'fixture'}]};
        if(table==='mail_mailboxes'){
          state.mailboxChecks++;
          return {data:[{id:'fixture',address:options.switchSender&&state.mailboxChecks>1?'wrong@setuflowcrm.com':'owner@setuflowcrm.com'}]};
        }
        if(table==='mail_entitlements')return {data:{status:'active',monthly_message_limit:options.noAllowance?0:100}};
        if(table==='mail_usage_monthly_rollups')return {data:{resend_inbound_messages:0,resend_outbound_messages:0}};
        if(table==='mail_usage_events')return {};
        throw Error('Unexpected '+table);
      }
    };return q;
  }};
  globalThis.__calendarFixture={getCurrentWorkspace:async()=>workspace,verifyPilotSession:async()=>!options.mfa,
    createClient:async()=>db,createAdminSupabaseClient:()=>db};
  globalThis.fetch=async(url,request)=>{
    state.requests++;
    if(String(url).endsWith('setu-workspace-guest-pilot-state')){
      assert.equal(request.headers.Authorization,'Bearer fake.workload.signature');
      const b=JSON.parse(request.body); assert.equal(b.eventId,id);
      if(b.operation==='room') return options.denyRoom?new Response(null,{status:403}):Response.json({
        organizationId:org,eventId:id,ownerId:owner,providerOrigin,revision:2,opensAt:start-15*60_000,endsAt:end,
        open:true,mediaClosed:false,externalGuestLimit:1,
        crmBinding:options.staleGuest?null:{workspaceOrigin:origin,guestOrigin,workspaceProject:settings.VERCEL_PROJECT_ID,
          workspaceDeployment:settings.VERCEL_DEPLOYMENT_ID,workspaceCommit:settings.VERCEL_GIT_COMMIT_SHA,
          guestDeployment:settings.SETU_WORKSPACE_GUEST_DEPLOYMENT_ID,guestCommit:settings.SETU_WORKSPACE_GUEST_COMMIT_SHA},
      });
      assert.equal(b.operation,'calendar_mail_reserve');
      assert.equal(b.input.recipient,recipient);
      assert(state.event&&state.attendee);
      state.order.push('reserve-proof');state.reservation=b.input;return Response.json(true);
    }
    if(String(url).endsWith('/domains/'+domainId)){
      state.domainChecks++;
      return options.denyDomain?new Response(null,{status:403}):Response.json({
        id:domainId,name:'setuflowcrm.com',status:'verified',capabilities:{sending:'enabled'},
        click_tracking:!!options.tracking||!!options.trackingAfterPreflight&&state.domainChecks>1,
      });
    }
    assert.equal(String(url),'https://api.resend.com/emails');
    state.order.push('submit');
    state.email=JSON.parse(request.body);
    assert.equal(request.headers['Idempotency-Key'],'calendar-guest/'+id+'/'+attendeeId+'/0');
    return options.ambiguous?new Response('{}',{status:502}):Response.json({id:'synthetic-email'});
  };
  t.after(()=>{
    globalThis.fetch=prior;delete globalThis.__calendarFixture;
    for(const [k,v] of Object.entries(previous))if(v===undefined)delete process.env[k];else process.env[k]=v;
  });
  return state;
}
const req=(body=input,site='same-origin')=>new Request(origin+'/api/workspace/calendar/meet',{method:'POST',
  headers:{origin,'sec-fetch-site':site,'content-type':'application/json','x-vercel-oidc-token':'fake.workload.signature'},body:JSON.stringify(body)});

test('native invite is submitted only after event, single attendee and one-use proof are committed',async t=>{
 const s=fixture(t);const r=await POST(req());assert.equal(r.status,201);const output=await r.json();
 assert.deepEqual(output,{event:{id,meeting_url:'/meet-pilot/event/'+id,starts_at:new Date(start).toISOString(),ends_at:new Date(end).toISOString()},invitation:{status:'accepted'}});
 assert.deepEqual(s.order,['persist-event','persist-attendee','reserve-proof','submit']);
 assert.deepEqual(s.email.to,[recipient]);
 assert.equal(s.domainChecks,2);
 assert.equal(s.mailboxChecks,2);
 const proof=s.email.html.match(/#invite=([A-Za-z0-9_-]{43})/)[1];
 assert.equal(createHash('sha256').update(proof).digest('hex'),s.reservation.ticketHash);
 const calendar=Buffer.from(s.email.attachments[0].content,'base64').toString();
 assert(!calendar.includes(proof));assert(!calendar.includes('vercel_share'));
 assert(!s.email.html.includes('never-in-guest-email'));
 assert.equal((await POST(req())).status,200);assert.equal(s.order.filter(x=>x==='submit').length,1);
});
test('ambiguous provider response does not reserve or submit again',async t=>{
 const s=fixture(t,{ambiguous:true});assert.equal((await (await POST(req())).json()).invitation.status,'not_confirmed');
 assert.equal((await (await POST(req())).json()).invitation.status,'not_confirmed');assert.equal(s.order.filter(x=>x==='reserve-proof').length,1);
 assert.equal(s.order.filter(x=>x==='submit').length,1);
});
for(const options of [{denyDomain:true},{tracking:true},{noMailbox:true},{noAllowance:true}]){
 test('sender preflight fails with zero event, attendee, proof or send writes: '+Object.keys(options)[0],async t=>{
   const s=fixture(t,options);assert.equal((await POST(req())).status,409);
   assert.deepEqual(s.order,[]);assert.equal(s.event,null);assert.equal(s.reservation,null);
 });
}
for(const options of [{switchSender:true},{trackingAfterPreflight:true}]){
 test('rechecks selected sender and tracking before ticket or submission: '+Object.keys(options)[0],async t=>{
   const s=fixture(t,options);assert.equal((await (await POST(req())).json()).invitation.status,'not_sent');
   assert.deepEqual(s.order,['persist-event','persist-attendee']);assert.equal(s.reservation,null);
 });
}
test('unbound protected guest gateway means no Calendar write',async t=>{
 const s=fixture(t,{denyRoom:true});assert.equal((await POST(req())).status,409);assert.equal(s.event,null);
});
test('wrong recipient and client-supplied room cannot use the verified one-guest slot',async t=>{
 const s=fixture(t);assert.equal((await POST(req({...input,guestEmail:'different@example.invalid'}))).status,400);
 assert.equal((await POST(req({...input,meetingUrl:'https://other.example'}))).status,400);assert.equal(s.requests,0);
});
test('only same-origin organizer requests in the exact preview can reach the service',async t=>{
 const s=fixture(t,{user:attendeeId});assert.equal((await POST(req())).status,404);
 assert.equal((await POST(req(input,'cross-site'))).status,404);assert.equal(s.requests,0);
});

test('a room without the matching hosted guest deployment receipt cannot write or send',async t=>{
  const s=fixture(t,{staleGuest:true});assert.equal((await POST(req())).status,409);
  assert.equal(s.event,null);assert.equal(s.email,null);
});
