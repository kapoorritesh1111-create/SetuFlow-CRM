import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {build} from 'esbuild';
const stubs={'@/lib/mail/resolve-user-mailbox':'resolveUserMailbox','@/lib/supabase/server':'createClient','@/lib/supabase/admin':'createAdminSupabaseClient','@/lib/workspace/auth':'getCurrentWorkspace','@/lib/workspace/transcript/owner-session':'verifyPilotSession'};
const bundle=await build({entryPoints:['src/app/api/workspace/calendar/meet-v3/route.ts'],bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'fixtures-only',setup(b){b.onResolve({filter:/^@\//},({path})=>stubs[path]?{path:stubs[path],namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:'export const '+path+' = (...a)=>globalThis.__meetV3Fixture.'+path+'(...a)'}));}}]});
const {POST}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const [owner,org,domain]=Array.from({length:3},randomUUID),origin='https://mail.setuflowcrm.com',guestOrigin='https://guest.example.invalid';
const start=new Date(Date.now()+5*60_000).toISOString().slice(0,16),end=new Date(Date.now()+35*60_000).toISOString().slice(0,16);
test('actual production Calendar route uses four distinct fragment-only emails, no bearer in stored Calendar or ICS, entitlement denied before delivery',async t=>{
 const settings={VERCEL_ENV:'production',SETU_WORKSPACE_MEET_ROOMS_ENABLED:'true',SETU_WORKSPACE_MEET_PROVIDER_VERIFIED:'true',SETU_WORKSPACE_MEET_GUEST_ORIGIN:guestOrigin,SETU_WORKSPACE_MEET_RESEND_DOMAIN_IDS:JSON.stringify({'setuflowcrm.com':domain}),RESEND_API_KEY:'synthetic-key'};
 const previous=Object.fromEntries(Object.keys(settings).map(k=>[k,process.env[k]]));
 Object.assign(process.env,settings);const prior=globalThis.fetch;
 const state={event:null,attendees:[],mail:[],proofs:new Map(),aliases:new Map(),enabled:true,reminders:[],sender:null,receipt:null,mailMode:[]};
 t.after(()=>{globalThis.fetch=prior;for(const [k,v] of Object.entries(previous))if(v===undefined)delete process.env[k];else process.env[k]=v;delete globalThis.__meetV3Fixture;});
 const db={rpc(name,args){if(name==='setu_workspace_meet_update_invite_v3'){assert.equal(args.ev,state.event.id);assert.equal(args.org,org);assert.equal(args.actor,owner);assert.equal(args.seq,state.event.ics_sequence);assert.match(args.digest_value,/^[a-f0-9]{64}$/);assert.ok(state.attendees.some(a=>a.id===args.attendee));state.aliases.set(args.attendee+':'+args.seq,args.digest_value);return {data:true};}assert.equal(name,'setu_workspace_calendar_owner_v3');assert.equal(args.ev,state.event.id);assert.equal(args.actor,owner);assert.equal(args.org,org);if(args.op==='bind_invite_sender'){if(!state.attendees.length&&!state.sender)state.sender=args.data.sender;return {data:{bound:state.sender===args.data.sender,legacy:!state.sender}};}
 if(args.op==='reschedule'){
  if(args.data.sender!==state.sender)return {data:{error:'unverified_sender'}};
  if(state.event.starts_at===args.data.startsAt&&state.event.title===args.data.title)return {data:{unchanged:true,...state.receipt}};
  if(args.data.expectedSequence!==state.event.ics_sequence)return {data:{error:'stale'}};
  state.event={...state.event,starts_at:args.data.startsAt,ends_at:args.data.endsAt,timezone:args.data.timezone,title:args.data.title,updated_at:'2030-01-01T00:00:00Z',ics_sequence:state.event.ics_sequence+1};
  return {data:{edited:true,sequence:state.event.ics_sequence,total:state.attendees.length}};
 }
 if(args.op==='finish_reschedule'){state.receipt={status:args.data.status,sent:args.data.accepted,total:state.attendees.length};return {data:true};}
 if(args.op==='edit'){state.event={...state.event,title:args.data.title};return {data:{edited:true}};}if(state.attendees.length>=4)return {data:{error:'capacity'}};const id=randomUUID();state.attendees.push({id,event_id:state.event.id,email:args.data.email,organization_id:org,attendee_type:'required',response_token:randomUUID()});return {data:{attendeeId:id}};},from(table){return {filters:{},op:null,value:null,eq(k,v){this.filters[k]=v;return this;},select(){return this;},in(){return this;},order(){return this;},limit(){return this;},insert(v){this.op='insert';this.value=v;return this;},update(v){this.op='update';this.value=v;return this;},single(){return this.result();},maybeSingle(){return this.result();},then(a,b){return Promise.resolve(this.result()).then(a,b);},result(){
  if(table==='organization_member_product_access')return {data:{mail_enabled:state.enabled}};
  if(table==='org_module_grants')return {data:{enabled:true}};
  if(table==='calendar_events'){
   if(this.op==='insert'){state.event=this.value;state.sender=null;assert.equal(state.event.mail_private,true);return {data:{id:state.event.id}};}
   assert.equal(this.filters.organization_id,org);assert.equal(this.filters.owner_user_id,owner);
   return {data:{...state.event,calendar_attendees:state.attendees}};
  }
  if(table==='calendar_reminders'){if(this.op==='insert')state.reminders=this.value;return {}; }
  if(table==='calendar_attendees'){
   if(this.op==='insert')state.attendees=this.value.map(x=>({...x,id:randomUUID(),response_token:randomUUID()}));
   if(this.op==='update'){
    const a=state.attendees.find(x=>x.id===this.filters.id);
    assert.equal(this.filters.organization_id,org);
    if(a){assert.ok(!Object.hasOwn(this.filters,'last_invited_sequence')||a.last_invited_sequence===this.filters.last_invited_sequence);
     Object.assign(a,this.value);return {data:{id:a.id}};}
   }
   return {};
  }
  if(table==='mail_mailbox_access')return {data:[{mailbox_id:'mailbox'}]};
  if(table==='mail_mailboxes')return {data:[{id:'mailbox',address:'owner@setuflowcrm.com'}]};
  if(table==='mail_entitlements')return {data:{status:'active',monthly_message_limit:100,current_period_messages:0}};
  if(table==='mail_usage_monthly_rollups')return {data:{resend_inbound_messages:0,resend_outbound_messages:0}};
  if(table==='mail_usage_events')return {};
  throw Error('Unexpected '+table);
 }};}};
 globalThis.__meetV3Fixture={getCurrentWorkspace:async()=>({user:{id:owner},organization:{id:org},membership:{user_id:owner,organization_id:org,is_active:true}}),verifyPilotSession:async()=>true,resolveUserMailbox:async()=>({id:'fixture'}),createClient:async()=>db,createAdminSupabaseClient:()=>db};
 globalThis.fetch=async(url,req)=>{
  if(String(url).endsWith('setu-workspace-meet-v3')){
   const b=JSON.parse(req.body);assert.equal(b.ownerId,owner);assert.equal(b.organizationId,org);assert.equal(b.eventId,state.event.id);
   if(b.operation==='open')return Response.json({eventId:b.eventId,ownerId:owner,organizationId:org});
   assert.equal(b.operation,'invite');const id=b.input.attendeeId;assert.ok(state.attendees.some(a=>a.id===id));const p=randomBytes(32).toString('base64url');state.proofs.set(id,p);return Response.json({invitation:p,guestId:randomUUID()});
  }
  if(String(url).endsWith('/domains/'+domain))return Response.json({id:domain,name:'setuflowcrm.com',status:'verified',capabilities:{sending:'enabled'},click_tracking:false});
  if(String(url).endsWith('/emails')){
   const payload=JSON.parse(req.body);state.mail.push({...payload,key:req.headers['Idempotency-Key']});
   if(state.mailMode.length&&state.mailMode.shift()==='fail')return Response.json({message:'opaque synthetic error'},{status:503});
   return Response.json({id:randomUUID()});
  }
  throw Error('Unexpected external route');
 };
 const guests=Array.from({length:4},(_,i)=>'guest'+i+'@example.invalid');
 const req=(overrides={})=>new Request(origin+'/api/workspace/calendar/meet-v3',{method:'POST',headers:{origin,'sec-fetch-site':'same-origin','content-type':'application/json','x-vercel-oidc-token':'fake.workload.token'},body:JSON.stringify({title:'Synthetic meeting',guests,optionalGuests:[guests[3]],description:'Synthetic agenda',location:'Test location',showAs:'tentative',reminderMinutes:15,reminderChannels:['in_app','email'],timezone:'UTC',localStartsAt:start,localEndsAt:end,...overrides})});
 state.enabled=false;assert.equal((await POST(req())).status,404);assert.equal(state.event,null);
 state.enabled=true;const r=await POST(req());const data=await r.json();assert.equal(r.status,201);assert.equal(data.invitation.status,'accepted');assert.equal(state.mail.length,4);
 assert.equal(state.event.description,'Synthetic agenda');assert.equal(state.event.location,'Test location');assert.equal(state.event.show_as,'tentative');assert.equal(state.attendees[3].attendee_type,'optional');assert.equal(state.reminders.length,2);assert.equal(state.proofs.size,4);assert.equal(new Set(state.proofs.values()).size,4);
 for(const m of state.mail){
  const a=state.attendees.find(x=>x.email===m.to[0]),p=state.proofs.get(a.id);
  assert.match(m.html,new RegExp(guestOrigin+'/join/'+state.event.id+'#invite='+p));
  assert.ok(m.html.includes('/rsvp/'+a.response_token+'?response=accepted'));assert.ok(!m.text.includes(a.response_token));assert.equal((m.text.match(/https:\/\//g)||[]).length,1);assert.ok(m.text.includes('attached calendar invitation'));assert.ok(m.text.includes('#invite='+p));
  const ics=Buffer.from(m.attachments[0].content,'base64').toString().replace(/\r\n /g,'');
  const calendarJoin=guestOrigin+'/join/'+state.event.id;
  assert.ok(ics.includes('URL:'+calendarJoin));
  assert.ok(ics.includes('Join meeting: '+calendarJoin));
  assert.ok(ics.includes('private Join meeting button in your original invitation email'));
  assert.ok(!ics.includes('#invite='));
  assert.ok(!ics.includes(state.event.meeting_url));
  assert.ok(!ics.includes(a.response_token));
  assert.ok(m.text.includes('first time'));
  assert.ok(ics.includes(':mailto:'+a.email));
  for(const other of state.attendees){if(other.id!==a.id)assert.ok(!ics.includes(':mailto:'+other.email));}
  for(const [id,proof] of state.proofs){if(id!==a.id)assert.ok(!m.html.includes(proof));assert.ok(!Buffer.from(m.attachments[0].content,'base64').toString().includes(proof));assert.ok(!JSON.stringify(state.event).includes(proof));assert.ok(!JSON.stringify(data).includes(proof));}
 }
 // Forward a separately created empty native event, preserving one new recipient only.
 state.attendees=[];state.mail=[];state.proofs.clear();
 const empty=await POST(req({guests:[],optionalGuests:[]}));assert.equal(empty.status,201);
 const edited=await POST(req({operation:'edit',eventId:state.event.id,title:'Updated title'}));assert.equal(edited.status,200);assert.equal(state.event.title,'Updated title');
 const forwarded=await POST(req({operation:'forward',eventId:state.event.id,email:'newguest@example.invalid'}));assert.equal(forwarded.status,200);assert.equal((await forwarded.json()).invitation.status,'accepted');assert.equal(state.mail.length,1);
 assert.equal(state.mail[0].to[0],'newguest@example.invalid');assert.match(state.mail[0].html,new RegExp(guestOrigin+'/join/'+state.event.id+'#invite='));
 const oldFlag=process.env.SETU_WORKSPACE_MEET_RESCHEDULE_ENABLED;
 t.after(()=>{if(oldFlag===undefined)delete process.env.SETU_WORKSPACE_MEET_RESCHEDULE_ENABLED;else process.env.SETU_WORKSPACE_MEET_RESCHEDULE_ENABLED=oldFlag;});
 process.env.SETU_WORKSPACE_MEET_RESCHEDULE_ENABLED='true';
 const legacy=await POST(req({operation:'edit',eventId:state.event.id,expectedSequence:0,guests:['newguest@example.invalid'],optionalGuests:[]}));
 assert.equal(legacy.status,409);assert.match((await legacy.json()).error,/original invitation sender/);
 state.attendees=[];state.mail=[];state.proofs.clear();
 assert.equal((await POST(req())).status,201);assert.equal(state.sender,'owner@setuflowcrm.com');
 const id=state.event.id,link=state.event.meeting_url,proofs=[...state.proofs.entries()];
 const moved={operation:'edit',eventId:id,expectedSequence:0,title:'Moved meeting',timezone:'America/New_York',localStartsAt:'2035-01-07T23:35',localEndsAt:'2035-01-08T00:15'};
 const bad=await POST(req({...moved,guests:[...guests.slice(0,3),'other@example.invalid']}));
 assert.equal(bad.status,409);assert.equal(state.mail.length,4);assert.equal(state.event.ics_sequence,0);
 const repeatedHour=await POST(req({...moved,localStartsAt:'2030-11-03T01:30',localEndsAt:'2030-11-03T02:30'}));
 assert.equal(repeatedHour.status,400);assert.equal(state.mail.length,4);
 const edit=await POST(req(moved));const result=await edit.json();
 assert.equal(edit.status,200);assert.deepEqual(result.invitation,{status:'accepted',sent:4,total:4});
 assert.equal(state.event.id,id);assert.equal(state.event.meeting_url,link);assert.deepEqual([...state.proofs.entries()],proofs);
 for(const mail of state.mail.slice(4)){
   const a=state.attendees.find(x=>x.email===mail.to[0]);
   const ics=Buffer.from(mail.attachments[0].content,'base64').toString().replace(/\r\n /g,'');
   assert.equal(mail.subject,'Updated invitation: Moved meeting');assert.match(mail.html,/Join meeting/);assert.doesNotMatch(mail.html,/original invitation/);
   const proof=mail.html.match(/#invite=([A-Za-z0-9_-]{43})/)[1];
   assert.equal(createHash('sha256').update(proof).digest('hex'),state.aliases.get(a.id+':1'));
   assert.ok(mail.html.includes('/rsvp/'+a.response_token+'?response=accepted'));assert.ok(mail.html.includes('/rsvp/'+a.response_token+'?response=tentative'));assert.ok(mail.html.includes('/rsvp/'+a.response_token+'?response=declined'));
   assert.ok(mail.text.includes('#invite='+proof));assert.equal((mail.text.match(/https:\/\//g)||[]).length,1);assert.ok(!mail.text.includes(a.response_token));assert.ok(!ics.includes(proof));assert.ok(!ics.includes(a.response_token));
   assert.match(mail.html,/Jan 7, 2035, 11:35 PM GMT-5.*Jan 8, 2035, 12:15 AM GMT-5/);assert.match(mail.html,/America\/New_York/);
   assert.ok(ics.includes('UID:'+id+'@setuflowcrm.com'));assert.ok(ics.includes('SEQUENCE:1'));assert.ok(ics.includes('METHOD:REQUEST'));
   assert.ok(ics.includes('DTSTART:20350108T043500Z'));assert.ok(ics.includes('DTEND:20350108T051500Z'));
   assert.ok(ics.includes(':mailto:owner@setuflowcrm.com'));assert.ok(ics.includes(':mailto:'+a.email));assert.equal(mail.key,'calendar-guest/'+id+'/'+a.id+'/1');
   for(const [_,p] of proofs){assert.ok(!ics.includes(p));assert.ok(!mail.html.includes(p));}
   assert.ok(!ics.includes(link));assert.ok(mail.html.includes(guestOrigin));
   assert.ok(ics.includes('URL:'+guestOrigin+'/join/'+id));
   assert.ok(ics.includes('Join meeting: '+guestOrigin+'/join/'+id));
   assert.ok(ics.includes('private Join meeting button in your original invitation email'));
   assert.ok(!ics.includes('#invite='));

 }
 const duplicate=await POST(req(moved));assert.equal((await duplicate.json()).unchanged,true);assert.equal(state.mail.length,8);
 const stale=await POST(req({...moved,title:'Stale edit'}));assert.equal(stale.status,409);assert.equal(state.mail.length,8);
 state.mailMode=['fail','ok','ok','ok'];
 const partial=await POST(req({...moved,expectedSequence:1,title:'Partial update'}));const reported=await partial.json();
 assert.deepEqual(reported.invitation,{status:'partial',sent:3,total:4});
 assert.match(reported.warning,/only some guest updates/);assert.equal(state.event.ics_sequence,2);
 state.mailMode=Array(4).fill('fail');
 const unknown=await POST(req({...moved,expectedSequence:2,title:'No confirmations'}));
 assert.equal(unknown.status,200);
 const unknownResult=await unknown.json();assert.deepEqual(unknownResult.invitation,{status:'not_confirmed',sent:0,total:4});
 assert.match(unknownResult.warning,/Do not resend/);
 const beforeReplay=state.mail.length;
 const replay=await POST(req({...moved,expectedSequence:2,title:'No confirmations'}));assert.equal((await replay.json()).invitation.status,'not_confirmed');
 assert.equal(state.mail.length,beforeReplay);


});

test('desktop and mobile new editors use native Meet toggle and guarded route',()=>{for(const path of ['src/features/calendar/components/calendar-batch1-workspace.tsx','src/features/calendar/components/mobile-calendar-workspace.tsx']){const src=readFileSync(path,'utf8');assert.match(src,/nativeAllowed\?'setu_meet'/);assert.match(src,/role="switch" disabled=\{nativeExisting\} checked=\{provider==='setu_meet'\}/);assert.match(src,/\/api\/workspace\/calendar\/meet-v3/);assert.match(src,/!nativeMeetAvailable/);}});