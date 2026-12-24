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
