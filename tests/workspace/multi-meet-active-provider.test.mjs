import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as sdk from 'livekit-server-sdk';
import {multiMeetCallProvider} from '../../supabase/templates/s54-multi-meet-gateway/call-provider.mjs';
test('LiveKit provider observations exclude non-active peers, allow admitted muted notice, and deny malformed room',async()=>{
 const eventId='8a9e0841-f90a-4a5d-8bba-a1f986720641',organizationId='86ce0685-928b-4c41-a9c3-879a995b7359',ownerId='abcfc79a-25c3-426f-8aa6-87e296d22302';
 const s={eventId,organizationId,ownerId,revision:1,endsAt:Date.now()+60_000};
 const {ACTIVE,JOINING,JOINED,DISCONNECTED}=sdk.ParticipantInfo_State;
 const mic={source:sdk.TrackSource.MICROPHONE,type:sdk.TrackType.AUDIO};
 const guest='guest-'+eventId;
 let p, participantLookups=0,roomTagValid=true;
 const roster=[
   {identity:ownerId,sid:'PA_organizer',state:ACTIVE,tracks:[{...mic,muted:false}]},
   {identity:guest,sid:'PA_guest',state:ACTIVE,tracks:[{...mic,muted:true}]},
   {identity:'joining',sid:'PA_joining',state:JOINING,tracks:[{...mic,muted:false}]},
   {identity:'joined',sid:'PA_joined',state:JOINED,tracks:[{...mic,muted:false}]},
   {identity:'disconnected',sid:'PA_gone',state:DISCONNECTED,tracks:[]},
 ];
 const rooms={
   listRooms:async()=>{const room=p.derive(s);return [{name:room.name,metadata:roomTagValid?room.tag:'wrong',sid:'RM_normal',maxParticipants:5}];},
   listParticipants:async()=>{participantLookups++;return roster;},
   getParticipant:async(_,id)=>roster.find(row=>row.identity===id),
 };
 p=multiMeetCallProvider({rooms,sdk,env:{LIVEKIT_URL:'wss://fixture.livekit.cloud',LIVEKIT_API_KEY:'fixture',LIVEKIT_API_SECRET:'test-only-not-a-real-secret'}});
 assert.deepEqual(await p.observe(s,guest),{callSid:'PA_guest',unmuted:false});
 for(const who of ['joining','joined','disconnected','absent'])assert.equal(await p.observe(s,who),null);
 assert.deepEqual(await p.observeActive(s),new Map([[ownerId,{callSid:'PA_organizer',unmuted:true}],[guest,{callSid:'PA_guest',unmuted:false}]]));
 assert.equal(participantLookups,1);
 roomTagValid=false;assert.equal(await p.observeActive(s),null);assert.equal(participantLookups,1);
});

import {createPrivateTranscriptLiveKit} from '../../supabase/templates/s54-guest-gateway/transcript-provider.mjs';
import {createHash} from 'node:crypto';
test('exact private room read gates parallel ordinary-mute and private publisher verification',async()=>{
 const env={LIVEKIT_URL:'wss://fixture.livekit.cloud',LIVEKIT_API_KEY:'fixture',LIVEKIT_API_SECRET:'test-only-not-a-real-secret'};
 const binding={mode:'multi-meet-v3',rehearsalId:'event-test',meetingId:'meeting-test',attemptId:'attempt-test',organizationId:'org-test',workerId:'worker-test',normalRoomName:'ordinary-room',endsAt:Date.now()+60000};
 const session={rehearsalId:binding.rehearsalId,attemptId:binding.attemptId,callIdentity:'host-test',callParticipantSid:'PA_exactHost',connectionEpoch:'epoch-test',acknowledged:true,current:true};
 const identity='setu-caption-'+createHash('sha256').update(JSON.stringify([binding.rehearsalId,binding.attemptId,session.callIdentity,session.callParticipantSid,session.connectionEpoch])).digest('hex').slice(0,35);
 const mic={source:sdk.TrackSource.MICROPHONE,type:sdk.TrackType.AUDIO,muted:false};
 let room,wrongRoom=false,requested=[],resolveOrdinary,resolvePrivate;
 const started=()=>new Promise(r=>setImmediate(r));
 const mock={
   createRoom:async x=>room={...x,sid:'RM_exactRoom'},
   listRooms:async()=>[wrongRoom?{...room,sid:'RM_otherRoom'}:room],
   getParticipant:(name,id)=>{
     requested.push([name,id]);
     return new Promise(resolve=>{if(name===binding.normalRoomName)resolveOrdinary=resolve;else resolvePrivate=resolve;});
   }
 };
 class MockRoomServiceClient{constructor(){return mock;}}
 const p=createPrivateTranscriptLiveKit({env,sdk:{...sdk,RoomServiceClient:MockRoomServiceClient},authorizedMode:'multi-meet-v3'});
 const ref=await p.startAuthorized(binding);assert.ok(ref);
 const run=()=>p.observePublisher(binding,ref,session);
 let done=false;const value=run().then(x=>{done=true;return x});await started();
 assert.deepEqual(requested,[[binding.normalRoomName,session.callIdentity],[ref.name,identity]]);
 resolvePrivate({identity,sid:'PA_private',tracks:[{...mic,sid:'TR_exactTrack',name:'setu-capture-'+'a'.repeat(32)}]});
 await started();assert.equal(done,false,'private response alone cannot authorize');
 resolveOrdinary({identity:session.callIdentity,sid:session.callParticipantSid,tracks:[mic]});
 assert.equal((await value).participantSid,'PA_private');
 requested=[];const muted=run();await started();
 resolvePrivate({identity,sid:'PA_private',tracks:[{...mic,sid:'TR_exactTrack',name:'setu-capture-'+'a'.repeat(32)}]});
 resolveOrdinary({identity:session.callIdentity,sid:session.callParticipantSid,tracks:[{...mic,muted:true}]});
 assert.equal(await muted,null);
 requested=[];wrongRoom=true;assert.equal(await run(),null);assert.deepEqual(requested,[]);
 assert.equal(await p.observePublisher(binding,ref,{...session,acknowledged:false}),null);
});

test('managed agent sidecar idle timers follow signed capture window; expired claim only permits exact cleanup',async()=>{
 let t=1_000_000,room,deleted=0;
 const env={LIVEKIT_URL:'wss://fixture.livekit.cloud',LIVEKIT_API_KEY:'fixture',LIVEKIT_API_SECRET:'test-only-not-a-real-secret'};
 const b={mode:'multi-meet-v3',rehearsalId:'event-test',meetingId:'meeting-test',attemptId:'attempt-test',organizationId:'org-test',workerId:'worker-test',normalRoomName:'ordinary-room',endsAt:t+300_000};
 const mock={createRoom:async x=>room={...x,sid:'RM_exactRoom'},listRooms:async()=>[room],deleteRoom:async n=>{assert.equal(n,room.name);deleted++;}};
 class MockRoomServiceClient{constructor(){return mock;}}
 const p=createPrivateTranscriptLiveKit({env,sdk:{...sdk,RoomServiceClient:MockRoomServiceClient},now:()=>t,authorizedMode:'multi-meet-v3'});
 const ref=await p.startAuthorized(b);assert.ok(ref);assert.equal(room.emptyTimeout,330);assert.equal(room.departureTimeout,330);
 t=b.endsAt+1000;
 assert.equal(await p.issueSubscriber({workerId:b.workerId,rehearsalId:b.rehearsalId,providerOrigin:env.LIVEKIT_URL},{providerBinding:b,providerRoom:ref,attemptId:b.attemptId,roomSid:ref.sid,providerRun:'run-test'}),null);
 assert.equal(await p.closeAuthorized(b,{...ref,sid:'RM_wrongRoom'}),false);assert.equal(deleted,0);
 assert.equal(await p.closeAuthorized(b,ref),true);assert.equal(deleted,1);
 t=b.endsAt+121000;assert.equal(await p.closeAuthorized(b,ref),false);assert.equal(deleted,1);
 // Protected preview retains its existing short room lifetimes.
 t=1_000_000;
 const q=createPrivateTranscriptLiveKit({env,sdk:{...sdk,RoomServiceClient:MockRoomServiceClient},now:()=>t});
 const short=await q.startAuthorized({...b,mode:'protected-preview',endsAt:t+60000});
 assert.ok(short);assert.equal(room.emptyTimeout,20);assert.equal(room.departureTimeout,5);
});
