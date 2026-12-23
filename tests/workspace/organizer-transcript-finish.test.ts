import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareOrganizerMeetingEnd} from '../../src/components/workspace/organizer-transcript-finish';
import {createOrganizerTranscriptPort,type OrganizerTranscriptState} from '../../src/components/workspace/organizer-transcript-port';
const saved={phase:'saved',driveId:'private-transcript'} as const;
function setup(responses:(OrganizerTranscriptState|null)[],stopped:OrganizerTranscriptState|null,disconnect=false){
 let ms=0,index=0,stops=0,busy=0;
 return {
  run:()=>prepareOrganizerMeetingEnd({
    read:async()=>responses[Math.min(index++,responses.length-1)]??null,
    stop:async()=>{stops++;if(!stopped)throw Error('response lost');return stopped;},
  },()=>!disconnect||ms===0,()=>busy++,async n=>{ms+=n;},()=>ms),
  stats:()=>({stops,busy,index})
 };
}
test('End for everyone stops capture once then waits for the durable save',async()=>{
 const f=setup([{phase:'capturing'},{phase:'stopped'},{phase:'reserved'},saved],{phase:'stopping'});
 assert.equal(await f.run(),'saved');assert.deepEqual(f.stats(),{stops:1,busy:1,index:4});
});
test('reconciles an ambiguous stop by reading instead of retrying it',async()=>{
 const f=setup([{phase:'capturing'},null,{phase:'off'},saved],null);
 assert.equal(await f.run(),'saved');assert.equal(f.stats().stops,1);
});
test('does not treat an unexpected off state as proof after a stop',async()=>{
 const f=setup([{phase:'capturing'},{phase:'off'}],null);
 assert.equal(await f.run(),'pending');assert.equal(f.stats().stops,1);
});
test('already-stopping capture polls without submitting a stop',async()=>{
 const f=setup([{phase:'stopping'},saved],null);
 assert.equal(await f.run(),'saved');assert.equal(f.stats().stops,0);
});
test('does not wait for untouched transcription; distinguishes actual failure',async()=>{
 assert.equal(await setup([{phase:'off'}],null).run(),'not-requested');
 assert.equal(await setup([{phase:'expired'}],null).run(),'not-saved');
 assert.equal(await setup([null],null).run(),'unavailable');
});
test('an unmounted meeting never authorizes the caller to close the room',async()=>{
 const f=setup([{phase:'stopping'},saved],null,true);
 assert.equal(await f.run(),'cancelled');assert.equal(f.stats().index,1);
});

test('organizer reopens saved text through the current private Meetings Drive route',async()=>{
 const eventId='d473891c-1289-4cc1-9cd9-531c8ea8061a';
 const driveId='dc4a45e3-a7fb-4ca2-84ea-c87eb96b3133';
 const requests:{path:string;credentials?:RequestCredentials;body:unknown}[]=[];
 const send:typeof fetch=async (path,options)=>{
  requests.push({path:String(path),credentials:options?.credentials,body:JSON.parse(String(options?.body))});
  return Response.json({id:driveId,timing:'estimated',lines:[{speaker:'Host',text:'Synthetic notes',startMs:1000,endMs:2200}]});
 };
 assert.deepEqual(await createOrganizerTranscriptPort(eventId,send)?.reopen?.(driveId),[{speaker:'Host',text:'Synthetic notes',startMs:1000,endMs:2200}]);
 assert.deepEqual(requests,[{path:'/api/workspace/drive/meeting-transcripts',credentials:'same-origin',body:{action:'reopen',objectId:driveId}}]);
});

test('Guru transcript draft asks only existing private owner route and rejects a response claiming external send',async()=>{
 const eventId='d473891c-1289-4cc1-9cd9-531c8ea8061a',driveId='dc4a45e3-a7fb-4ca2-84ea-c87eb96b3133';
 let sent=false;
 const requests:unknown[]=[];
 const send:typeof fetch=async(path,opts)=>{
   requests.push({path,body:JSON.parse(String(opts?.body))});
   return Response.json({draft:{summary:'Synthetic review',highlights:['One point'],evidence:[1]},requiresReview:true,sent});
 };
 const port=createOrganizerTranscriptPort(eventId,send)!;
 assert.deepEqual(await port.summarize!(driveId,'summary'),{summary:'Synthetic review',highlights:['One point'],evidence:[1]});
 assert.deepEqual(requests,[{path:'/api/workspace/drive/meeting-transcripts',body:{action:'guru-draft',objectId:driveId,mode:'summary'}}]);
 sent=true;
 assert.equal(await port.summarize!(driveId,'analysis'),null);
});
