import assert from 'node:assert/strict';
import test from 'node:test';
import {createManagedPreviewTranscriptStart,createManagedPreviewWorkerClaim,previewDispatchStore} from '../../src/lib/workspace/meet-recovery/managed-transcript-start';
import {previewDispatchCapabilities} from '../../src/lib/workspace/meet-recovery/managed-transcript-capability';

const clock=()=>100_000;
const scope={eventId:'8a9e0841-f90a-4a5d-8bba-a1f986720641',organizationId:'8a9e0841-f90a-4a5d-8bba-a1f986720642',
  ownerId:'8a9e0841-f90a-4a5d-8bba-a1f986720643',attemptId:'8a9e0841-f90a-4a5d-8bba-a1f986720644',roomRevision:1,epoch:1,expiresAt:180_000};
const r={name:'setu-xcv-'+'f'.repeat(40),sid:'RM_exact1234'};
const run='8a9e0841-f90a-4a5d-8bba-a1f986720645';
const secret='synthetic-test-secret-only-32-plus';
function fixture(lose=false){
  let phase='none', eligible=true,token='';
  const actions:string[]=[];
  const store=previewDispatchStore(async arg=>{
    actions.push(arg.op);
    assert.equal(arg.actor,scope.ownerId);assert.equal(arg.ev,scope.eventId);assert.equal(arg.att,scope.attemptId);
    if(arg.op==='reserve_start'&&phase==='none'){phase='starting';return true;}
    if(arg.op==='attach_room'&&phase==='starting'){phase='room_ready';return true;}
    if(arg.op==='reserve_dispatch'&&phase==='room_ready'){phase='submitting';return true;}
    if(arg.op==='confirm_dispatch'&&phase==='submitting'){phase='queued';return true;}
    if(arg.op==='claim_worker'&&['submitting','queued'].includes(phase)){phase='claimed';return true;}
    return null;
  });
  const observedRoomSid=async(name:string)=>name===r.name?r.sid:null;
  const start=createManagedPreviewTranscriptStart({store,eligible:async()=>eligible,createAuthorizedRoom:async()=>{
    actions.push('provider-room');return r;},observedRoomSid,
    materializeAttempt:async()=>{actions.push('attempt');return true;},submit:async(room,agent,metadata)=>{
      actions.push('submit');token=JSON.parse(metadata).capability;
      if(lose)throw Error('uncertain');return {id:'AD_synthetic',room,agentName:agent};},secret},clock);
  const worker=createManagedPreviewWorkerClaim({store,binding:async()=>scope,eligible:async()=>eligible,
    observedRoomSid,newRun:()=>run,subscriber:async()=>{actions.push('subscriber');
    return {providerOrigin:'wss://synthetic.livekit.cloud',token:'synthetictoken'};},secret},clock);
  return {start,worker,actions,token:()=>token,disable:()=>{eligible=false}};
}
test('reserve-before-provider and reserve-before-dispatch; host retry and worker replay never duplicate side effects',async()=>{
 const f=fixture();const results=await Promise.all([f.start(scope),f.start(scope)]);
 assert.deepEqual(results.sort(),['pending','queued']);
 assert(f.actions.indexOf('reserve_start')<f.actions.indexOf('provider-room'));
 assert(f.actions.indexOf('reserve_dispatch')<f.actions.indexOf('submit'));
 assert.equal(f.actions.filter(x=>x==='provider-room').length,1);
 assert.equal(f.actions.filter(x=>x==='submit').length,1);
 const claim=await f.worker(f.token());
 assert.equal(claim?.providerRun,run);assert.equal(claim?.roomSid,r.sid);
 assert.equal(await f.worker(f.token()),null);
 assert.equal(f.actions.filter(x=>x==='subscriber').length,1);
});
test('uncertain provider reply does not dispatch again; worker claim can still reconcile',async()=>{
 const f=fixture(true);
 assert.equal(await f.start(scope),'pending');assert.equal(await f.start(scope),'pending');
 assert.equal(f.actions.filter(x=>x==='submit').length,1);
 assert.equal((await f.worker(f.token()))?.providerRun,run);
});
test('wrong signature, wrong room, expired claim and disabled preview do not create subscriber',async()=>{
 const f=fixture();await f.start(scope);
 const [claims,sig]=f.token().split('.');
 assert.equal(await f.worker(claims+'.'+(sig[0]==='A'?'B':'A')+sig.slice(1)),null);
 const capabilities=previewDispatchCapabilities(secret,clock)!;
 const other=capabilities.issue({eventId:scope.eventId,organizationId:scope.organizationId,attemptId:scope.attemptId,
  epoch:scope.epoch,expiresAt:scope.expiresAt,roomName:'setu-xcv-'+'a'.repeat(40),roomSid:'RM_other'});
 assert.equal(await f.worker(other),null);
 f.disable();assert.equal(await f.worker(f.token()),null);assert.equal(await f.start(scope),'disabled');
 assert(!f.actions.includes('subscriber'));
 assert.equal(previewDispatchCapabilities(secret,()=>scope.expiresAt)?.verify(f.token()),null);
});
