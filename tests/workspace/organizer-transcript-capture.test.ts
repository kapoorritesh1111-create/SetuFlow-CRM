import test from 'node:test';
import {externalGuestHttp} from "../../src/lib/workspace/meet-recovery/external-guest-http";
import assert from 'node:assert/strict';
import {organizerTranscriptCapture} from '../../src/lib/workspace/meet-recovery/organizer-transcript-capture';
import {parseOrganizerLease} from '../../src/lib/workspace/meet-recovery/organizer-capture-shapes';

const turn=()=>new Promise(resolve=>setImmediate(resolve));
const origin='wss://fixtures.livekit.cloud';
const scope={attemptId:'12345678-1111-4111-8111-111111111111',
  connectionEpoch:'12345678-2222-4222-8222-222222222222',noticeVersion:'transcription-notice-v1'};
function lease(){
  const expiresAt=Date.now()+10000;
  return {...scope,publicationName:'setu-capture-'+'a'.repeat(32),expiresAt,
    publisher:{providerOrigin:origin,token:'aaa.bbb.ccc',roomName:'setu-xcv-'+'b'.repeat(40),roomSid:'RM_test',expiresAt}};
}
test('host-only source opens only after server authority and live unmute; mute tears down private publication',async()=>{
 const audio=new EventTarget() as MediaStreamTrack;
 const done:string[]=[];
 Object.defineProperties(audio,{kind:{value:'audio'},readyState:{value:'live'},stop:{value:()=>done.push('device stopped')}});
 const capture=organizerTranscriptCapture({issue:async()=>{done.push('lease');return lease();},
   bind:async()=>{done.push('bound');return {bound:true,expiresAt:Date.now()+40000}},mute:async()=>{done.push('retire');return true;},
   open:async()=>{done.push('fresh device');return audio;},publish:async()=>({sid:'TR_test',close:async()=>{done.push('closed');}}),observe:()=>{}});
 capture.enable();
 capture.microphone({connected:true,published:true,unmuted:true,generation:1});
 capture.notice({...scope,acknowledged:false});
 await turn();
 assert.deepEqual(done,[]);
 capture.notice({...scope,acknowledged:true});
 await turn();
 assert.deepEqual(done,['lease','fresh device','bound']);
 capture.microphone({connected:true,published:true,unmuted:false,generation:1});
 await turn();
 assert.deepEqual(done,['lease','fresh device','bound','device stopped','closed','retire']);
});
test('lease must target trusted origin, exact epoch and bounded time',()=>{
 const grant=lease();
 assert.equal(parseOrganizerLease(grant,scope,origin)?.publisher.roomSid,'RM_test');
 assert.equal(parseOrganizerLease({...grant,publisher:{...grant.publisher,providerOrigin:'wss://different.livekit.cloud'}},scope,origin),null);
 assert.equal(parseOrganizerLease(grant,{...scope,connectionEpoch:scope.attemptId},origin),null);
 assert.equal(parseOrganizerLease(grant,scope,origin,grant.expiresAt),null);
});

test('host HTTP accepts only enabled, same-origin organizer input with exact fields',async()=>{
  const bind={action:'transcript-input-bind',...scope,publicationName:'setu-capture-'+'a'.repeat(32),trackSid:'TR_voice'};
  const hostOrigin='https://crm-preview.example',eventId='12345678-3333-4333-8333-333333333333';
  const request=(body:object,site='same-origin')=>new Request(hostOrigin+'/api/workspace/meet-guest/'+eventId,{
    method:'POST',headers:{'Content-Type':'application/json','origin':hostOrigin,'sec-fetch-site':site},body:JSON.stringify(body)});
  let calls=0;
  const setup=(enabled:boolean,authorized=true)=>externalGuestHttp({admission:{} as never,hostOrigin,
    guestOrigin:'https://guest-preview.example',eventId,verifiedHost:async()=>authorized?{} as never:null,now:Date.now,
    transcriptInput:enabled?async(op,input)=>{calls++;assert.equal(op,'bind');assert.equal(input.trackSid,'TR_voice');return {bound:true};}:undefined});
  assert.equal((await setup(false).host(request(bind))).status,404);
  assert.equal((await setup(true,false).host(request(bind))).status,404);
  assert.equal((await setup(true).host(request(bind,'cross-site'))).status,404);
  assert.equal((await setup(true).host(request({...bind,guestId:eventId}))).status,404);
  assert.equal((await setup(true).host(request(bind))).status,200);
  assert.equal(calls,1);
});

test('explicit Stop cuts microphone synchronously without erasing durable input before worker freeze',async()=>{
 const audio=new EventTarget() as MediaStreamTrack;
 const events:string[]=[];
 Object.defineProperties(audio,{kind:{value:'audio'},readyState:{value:'live'},stop:{value:()=>events.push('device stopped')}});
 const capture=organizerTranscriptCapture({issue:async()=>lease(),bind:async()=>({bound:true,expiresAt:Date.now()+40000}),
   mute:async()=>{events.push('retire');return true;},open:async()=>audio,
   publish:async()=>({sid:'TR_test',close:async()=>{events.push('closed');}}),observe:()=>{}});
 capture.enable();capture.microphone({connected:true,published:true,unmuted:true,generation:1});
 capture.notice({...scope,acknowledged:true});await turn();
 capture.finish();await turn();
 assert.deepEqual(events,['device stopped','closed']);
 capture.reset();assert.deepEqual(events,['device stopped','closed']);
});
