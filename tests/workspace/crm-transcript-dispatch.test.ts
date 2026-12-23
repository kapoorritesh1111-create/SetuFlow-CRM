import assert from 'node:assert/strict';
import test from 'node:test';
import { createPreviewTranscriptDispatcher, liveKitPreviewDispatch } from '../../src/lib/workspace/meet-recovery/crm-transcript-dispatch';
const id='8a9e0841-f90a-4a5d-8bba-a1f986720645';
const claim={eventId:'8a9e0841-f90a-4a5d-8bba-a1f986720646',organizationId:'8a9e0841-f90a-4a5d-8bba-a1f986720647',attemptId:id,roomName:'setu-xcv-'+'f'.repeat(40),roomSid:'RM_exact1234',expiresAt:180000,epoch:2};
function fixture(opts:{room?:string;lose?:boolean;disabled?:boolean}={}){
 let reservation=false;
 const calls:string[]=[];
 const send=createPreviewTranscriptDispatcher({
   eligible:async()=>!opts.disabled,
   observedRoomSid:async()=>opts.room??claim.roomSid,
   reserveOnce:async()=>{if(reservation)return false;reservation=true;return true;},
   submit:async(roomName,agentName,metadata)=>{
     calls.push(metadata);
     if(opts.lose)throw Error('Uncertain response');
     return {id:'AD_synthetic',room:roomName,agentName};
   },
   confirm:async()=>true,
   capability:()=> 'signed.'+'A'.repeat(43),
 },()=>100000);
 return {send,calls};
}
test('dispatch runs once for the exact pre-existing private input room',async()=>{
 const x=fixture();
 assert.equal(await x.send(claim),'queued');
 assert.equal(await x.send(claim),'pending');
 assert.deepEqual(x.calls.map(x=>JSON.parse(x)),[{capability:'signed.'+'A'.repeat(43)}]);
});
test('a deployed runner with uncertain response is not automatically started twice',async()=>{
 const x=fixture({lose:true});
 assert.equal(await x.send(claim),'pending');assert.equal(await x.send(claim),'pending');assert.equal(x.calls.length,1);
});
test('disabled attempt, expired scope, or another kind of room never sends a provider request',async()=>{
 for(const [options,value] of [[{disabled:true},claim],[{room:'RM_other'},claim],[{}, {...claim,expiresAt:99000}],
   [{},{...claim,roomName:'setu-ext-other-room'}]] as const){
  const x=fixture(options);assert.equal(await x.send(value),'disabled');assert.equal(x.calls.length,0);
 }
 assert.equal(liveKitPreviewDispatch({origin:'wss://synthetic.livekit.cloud',key:'fixture',secret:'synthetic-test-secret-32-plus',deployment:''}),null);
});
