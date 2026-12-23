import test from 'node:test';
import assert from 'node:assert/strict';
import {crmGuestGatewayAdapter} from '../../src/lib/workspace/meet-recovery/crm-guest-gateway-adapter';
const eventId='8a9e0841-f90a-4a5d-8bba-a1f986720641',organizationId='8a9e0841-f90a-4a5d-8bba-a1f986720642',ownerId='8a9e0841-f90a-4a5d-8bba-a1f986720643',guestId='8a9e0841-f90a-4a5d-8bba-a1f986720644';
const base={eventId,organizationId,ownerId,revision:1,providerOrigin:'wss://synthetic.livekit.cloud',until:200000,
 workspaceProject:'prj_j3kkTnBcjXKyLLEw9IEMXBfVzfFG' as const,workspaceOrigin:'https://workspace.vercel.app',
 guestOrigin:'https://guest.vercel.app',workspaceDeployment:'dpl_abcdefghijklmnop',guestDeployment:'dpl_1234567890abcdef',workspaceCommit:'a'.repeat(40),guestCommit:'b'.repeat(40)};
const name='setu-ext-'+organizationId+'-'+eventId+'-1';
function fixture(){
 let open=true,status='waiting',bound=true;const sent:unknown[]=[];
 const call=crmGuestGatewayAdapter(base,{bound:async()=>bound,db:async(role,id,op,body)=>{
   assert.equal(role,'organizer');assert.equal(id,eventId);
   if(op==='room')return {eventId,organizationId,ownerId,revision:1,opensAt:50000,endsAt:190000,open,mediaClosed:false,allowScreenShare:false,externalGuestLimit:1,providerOrigin:base.providerOrigin};
   if(op==='list')return [{id:guestId,name:'Guest',status,expiresAt:190000}];
   if(op==='publish_join'){sent.push(body);return true;}
   return null;
 },hostSign:async(room,owner)=>{assert.equal(room,name);assert.equal(owner,ownerId);return 'host.valid.token';},
 guestSign:async grant=>{assert.equal(grant.room,name);assert.equal(grant.identity,'guest-'+guestId);sent.push(grant);return 'guest.valid.token';},
 remove:async(room,identity)=>{sent.push(['remove',room,identity]);},
 close:async room=>{sent.push(['close',room]);}},()=>100000);
 return {call:(op:string,body:Record<string,unknown>={},role:'organizer'|'guest'='organizer',event=eventId)=>call(role,event,op,body),sent,
  admit:()=>{status='admitted'},revoke:()=>{status='revoked'},end:()=>{open=false},disable:()=>{bound=false}};
}
test('CRM gateway returns exact binding and issues host token only for authorized preview organizer',async()=>{
 const f=fixture();
 const r=await f.call('room') as {crmBinding:{workspaceCommit:string}};
 assert.equal(r.crmBinding.workspaceCommit,base.workspaceCommit);
 assert.deepEqual(await f.call('crm_host_grant',{displayName:'Organizer'}),{url:base.providerOrigin,token:'host.valid.token'});
 assert.equal(await f.call('crm_host_grant',{displayName:'Organizer'},'guest'),null);
 assert.equal(await f.call('crm_host_grant',{displayName:'Organizer',room:'elsewhere'}),null);
 f.disable();assert.equal(await f.call('crm_host_grant',{displayName:'Organizer'}),null);
});
test('guest waits, is admitted, receives a single-use scoped grant; revocation is durable before disconnect',async()=>{
 const f=fixture();
 assert.equal(await f.call('crm_guest_grant',{id:guestId}),null);assert.equal(f.sent.length,0);
 f.admit();
 assert.equal(await f.call('crm_guest_grant',{id:guestId}),true);assert.equal(f.sent.length,2);
 assert.equal(await f.call('crm_guest_disconnect',{id:guestId}),null);
 f.revoke();assert.equal(await f.call('crm_guest_grant',{id:guestId}),null);
 assert.equal(await f.call('crm_guest_disconnect',{id:guestId}),true);
 assert.deepEqual(f.sent.at(-1),['remove',name,'guest-'+guestId]);
 assert.equal(await f.call('crm_room_disconnect'),false);f.end();
 assert.equal(await f.call('crm_room_disconnect'),true);
 assert.deepEqual(f.sent.at(-1),['close',name]);
});
