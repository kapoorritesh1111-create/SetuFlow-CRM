import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import * as sdk from 'livekit-server-sdk';
import {multiMeetCallProvider} from '../../supabase/templates/s54-multi-meet-gateway/call-provider.mjs';
import {multiMeetCallGateway} from '../../supabase/templates/s54-multi-meet-gateway/call-gateway.mjs';
const {PGlite}=await import(process.env.SETU_TEST_PGLITE_MODULE || '@electric-sql/pglite').catch(()=>({PGlite:null}));
test('actual gateway, PostgreSQL and LiveKit JWTs: two concurrent rooms of five, lobby and revocation', {skip:!PGlite},async()=>{
 const db=new PGlite();const live=new Map();
 const keys={LIVEKIT_URL:'wss://synthetic.livekit.cloud',LIVEKIT_API_KEY:'synthetic-test-key',LIVEKIT_API_SECRET:'synthetic-test-secret-for-local-only'};
 const rooms={listRooms:async names=>names.flatMap(n=>live.has(n)?[live.get(n)]:[]),
   createRoom:async x=>{const room={...x,sid:'RM_'+randomUUID().replaceAll('-','')};live.set(x.name,room);return room;},
   deleteRoom:async name=>{live.delete(name);},removeParticipant:async (room,identity)=>assert.ok(live.has(room)&&identity.startsWith('guest-'))};
 const provider=multiMeetCallProvider({env:keys,sdk,rooms});
 const [e1,e2,o1,o2,u1,u2]=Array.from({length:6},randomUUID);
 const fixtures=[[e1,o1,u1],[e2,o2,u2]];
 const rpc=async(name,a)=>{
   const args=name.includes('_host_')?[a.ev,a.org,a.actor,a.op,JSON.stringify(a.data)]:[a.ev,a.op,a.proof,JSON.stringify(a.data)];
   return (await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as x',args)).rows[0].x;
 };
 const gateway=multiMeetCallGateway({rpc,provider,enabled:()=>true,verifyWorkload:async t=>t==='host-test'?'host':t==='guest-test'?'guest':null});
 const wire=async(role,body)=>gateway(new Request('https://local-test.invalid/gateway',{method:'POST',headers:{authorization:'Bearer '+role+'-test','content-type':'application/json'},body:JSON.stringify(body)}));
 const host=async([eventId,organizationId,ownerId],operation,input={})=>wire('host',{eventId,organizationId,ownerId,operation,input});
 const guest=async(eventId,proof,operation,input={})=>wire('guest',{eventId,proof,operation,input});
 try{
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create table public.calendar_events(id uuid primary key, organization_id uuid,owner_user_id uuid,status text,meeting_provider text,meeting_metadata jsonb,is_all_day bool,mail_private bool,starts_at timestamptz,ends_at timestamptz);
 create table public.calendar_attendees(id uuid primary key,event_id uuid,organization_id uuid,email text);
 create table public.organization_members(organization_id uuid,user_id uuid,is_active bool);
 create table public.mail_mailboxes(id uuid,organization_id uuid,status text);
 create table public.mail_mailbox_access(mailbox_id uuid,organization_id uuid,user_id uuid,can_read bool);
 create table public.org_module_grants(organization_id uuid,module_key text,enabled bool);
 create table public.organization_member_product_access(organization_id uuid,user_id uuid,mail_enabled bool);`);
 await db.exec(readFileSync('supabase/templates/s54_multi_meet_candidate.sql','utf8'));
 const all=[];
 for(const f of fixtures){
  const [e,o,u]=f;
  await db.query("insert into calendar_events values($1,$2,$3,'confirmed','custom','{\"setu_meet_v3\":true}',false,true,now()-interval '1 minute',now()+interval '1 hour')",[e,o,u]);
  await db.query("insert into organization_members values($1,$2,true)",[o,u]);
  await db.query("insert into org_module_grants values($1,'setu_mail',true)",[o]);
  await db.query("insert into organization_member_product_access values($1,$2,true)",[o,u]);const mb=randomUUID();
  await db.query("insert into mail_mailboxes values($1,$2,'active')",[mb,o]);await db.query("insert into mail_mailbox_access values($1,$2,$3,true)",[mb,o,u]);
  const attendees=Array.from({length:5},randomUUID);
  for(const [i,a] of attendees.entries())await db.query('insert into calendar_attendees values($1,$2,$3,$4)',[a,e,o,'guest'+i+'@example.invalid']);
  assert.equal((await host(f,'open')).status,200);
  const hostGrant=await (await host(f,'join',{name:'Host'})).json();
  const verify=async token=>await new sdk.TokenVerifier(keys.LIVEKIT_API_KEY,keys.LIVEKIT_API_SECRET).verify(token);
  const jwt=await verify(hostGrant.token);
  assert.equal(jwt.sub,u);assert.equal(jwt.video.room,hostGrant.roomName);
  assert.equal(jwt.video.canPublishData,true);assert.equal(jwt.video.roomRecord,false);assert.equal(jwt.video.roomAdmin,false);
  const people=[jwt.sub],sessions=[];
  for(let i=0;i<5;i++){
   const invite=await host(f,'invite',{attendeeId:attendees[i]});
   if(i===4){assert.equal(invite.status,404);continue;}
   const {invitation,guestId}=await invite.json();
   const redeemed=await (await guest(e,invitation,'redeem',{name:'Guest '+i})).json();
   assert.equal(redeemed.phase,'waiting');assert.equal((await guest(e,redeemed.session,'join')).status,404);
   assert.equal((await guest(e,invitation,'redeem',{name:'Replay'})).status,404);
   assert.equal((await host(f,'admit',{guestId})).status,200);
   const grant=await (await guest(e,redeemed.session,'join')).json();
   const payload=await verify(grant.token);
   assert.equal(payload.video.room,hostGrant.roomName);assert.equal(payload.video.canPublishData,true);assert.equal(payload.video.roomRecord,false);assert.equal(payload.video.roomAdmin,false);
   assert.equal(payload.sub,'guest-'+guestId);people.push(payload.sub);sessions.push({guestId,session:redeemed.session});
  }
  assert.equal(new Set(people).size,5);assert.equal(live.get(hostGrant.roomName).maxParticipants,5);
  all.push({f,hostGrant,sessions});
 }
 assert.equal(live.size,2);
 assert.equal((await guest(e2,all[0].sessions[0].session,'join')).status,404);
 const {guestId,session}=all[0].sessions[0];
 assert.equal((await host(fixtures[0],'revoke',{guestId})).status,200);assert.equal((await guest(e1,session,'join')).status,404);
 assert.equal((await host(fixtures[0],'close')).status,200);
 assert.equal(live.size,1);assert.ok(live.has(all[1].hostGrant.roomName));
 assert.equal((await guest(e2,all[1].sessions[0].session,'join')).status,200);
 }finally{await db.close();}
});
