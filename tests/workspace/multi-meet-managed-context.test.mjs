import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyClaimContext,openManagedClaimMedia} from '../../supabase/templates/s54-multi-meet-gateway/managed-claim-media.mjs';
const origin='wss://synthetic.livekit.cloud',name='setu-xcv-'+'a'.repeat(40),sid='RM_fixtureRoom',run='worker-run',assigned='agent-assigned-job';
const jwt=(sub,v={})=>'x.'+Buffer.from(JSON.stringify({sub,video:{room:name,roomJoin:true,canPublish:false,canPublishData:false,canSubscribe:true,...v}})).toString('base64url')+'.x';
const claim={roomSid:sid,scope:{roomId:sid},providerOrigin:origin,providerRun:run,token:jwt(run)};
function fixture(){
 let connectCount=0,disconnected=0,adapter=0;
 const room={name,getSid:async()=>sid,remoteParticipants:new Map(),localParticipant:{identity:assigned,kind:4,info:{permission:{canPublish:false,canPublishData:false,canSubscribe:true,canUpdateMetadata:false}}},disconnect:async()=>{disconnected++;}};
 const ctx={job:{room:{name,sid}},info:{url:origin,token:jwt(assigned,{agent:true}),acceptArguments:{identity:assigned}},room,localParticipantIdentity:assigned,connected:false,isFakeJob:false,connect:async(e2ee,autoSubscribe)=>{assert.equal(e2ee,undefined);assert.equal(autoSubscribe,1);connectCount++;ctx.connected=true;}};
 const open=(c=claim)=>openManagedClaimMedia({ctx,claim:c,expectedOrigin:origin,subscribeNone:1,agentKind:4,makeInput:async(r,s)=>{assert.equal(r,room);assert.equal(s,sid);adapter++;return {roomSid:sid,verifiedPublicationIdentity:true,close:async()=>{}};}});
 return {ctx,room,open,counts:()=>({connectCount,disconnected,adapter})};
}
test('signed gateway logical run and SDK assigned agent identity remain distinct, exact room only, manually subscribe',async()=>{
 const f=fixture();assert.deepEqual(verifyClaimContext(f.ctx,claim,origin),{name,sid,identity:assigned});
 const media=await f.open();assert.deepEqual(f.counts(),{connectCount:1,disconnected:0,adapter:1});
 await media.close();assert.deepEqual(f.counts(),{connectCount:1,disconnected:1,adapter:1});
});
test('wrong assigned room/identity/token grants or wrong gateway token never connect',async()=>{
 for(const mutate of [
  f=>{f.ctx.info.token=jwt(assigned,{room:'ordinary-room'});},
  f=>{f.ctx.info.token=jwt(assigned,{canPublish:true});},
  f=>{f.ctx.info.token=jwt(assigned,{canPublishData:true});},
  f=>{f.ctx.info.token=jwt(assigned,{roomAdmin:true});},
  f=>{f.ctx.info.url='wss://other.livekit.cloud';},
  f=>{f.ctx.localParticipantIdentity='other';},
  f=>{f.ctx.job.room.sid='RM_other';}
 ]){const f=fixture();mutate(f);await assert.rejects(f.open());assert.equal(f.counts().connectCount,0);}
 const f=fixture();await assert.rejects(f.open({...claim,token:jwt(run,{room:'ordinary-room'})}));assert.equal(f.counts().connectCount,0);
});
test('post-connect wrong room SID, wrong kind, publish permission or auto-subscription disconnect before media adapter',async()=>{
 for(const mutate of [
  f=>{f.room.getSid=async()=> 'RM_other';},
  f=>{f.room.localParticipant.kind=0;},
  f=>{f.room.localParticipant.info.permission.canPublish=true;},
  f=>{f.room.remoteParticipants.set('x',{trackPublications:new Map([['track',{subscribed:true}]])});}
 ]){const f=fixture();mutate(f);await assert.rejects(f.open());assert.deepEqual(f.counts(),{connectCount:1,disconnected:1,adapter:0});}
});
