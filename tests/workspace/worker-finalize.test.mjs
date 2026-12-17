import test from 'node:test';
import assert from 'node:assert/strict';
import {finalizeWorkerTranscript} from '../../src/lib/workspace/transcript/worker-finalize.mjs';
const U=(n)=>String(n).repeat(8)+'-1111-4111-8111-111111111111';
const key={attemptId:U(1),providerRun:U(2),stopRevision:7};
const objectId=U(6);
const text={format:'setu-transcript-v1',language:'en',timing:'estimated',lines:[{speaker:'Organizer',text:'Review next steps',startMs:10,endMs:100}]};
function fixture(overrides={}){
 let state={...key,organizationId:U(3),organizerId:U(4),meetingId:U(5),roomId:'RM_test',
  phase:'stopped',finishUntil:5000,roomClosed:true,...overrides};
 let writes=0,commits=0;
 return {go:finalizeWorkerTranscript({now:()=>2000,readStopped:async()=>state,
  reserve:async(s,sha256)=>state={...s,phase:'reserved',sha256},
  drive:{async saveVerified(s){writes++;return {...s,objectId,folder:'Meetings',permission:'owner-only',kind:'meeting-transcript',privateNamespace:true};}},
  commit:async(s,r)=>{commits++;state={...s,phase:'saved',objectId:r.objectId};return true;}}),
  stats:()=>({writes,commits})};
}
test('a closed room can finish its pinned stopped run; an identical replay does not save twice',async()=>{
 const f=fixture();
 assert.deepEqual(await f.go({...key,organizerId:U(9)},text),{objectId});
 assert.deepEqual(await f.go(key,text),{objectId});
 assert.deepEqual(f.stats(),{writes:1,commits:1});
 assert.equal(await f.go(key,{...text,lines:[{...text.lines[0],text:'Changed'}]}),null);
});
test('unknown worker, changed stop revision, exceeded deadline or silent input never reaches Drive',async()=>{
 const f=fixture();
 assert.equal(await f.go({...key,providerRun:U(9)},text),null);
 assert.equal(await f.go({...key,stopRevision:6},text),null);
 assert.equal(await f.go(key,{...text,lines:[]}),null);
 assert.equal(await fixture({finishUntil:1999}).go(key,text),null);
 assert.deepEqual(f.stats(),{writes:0,commits:0});
});
