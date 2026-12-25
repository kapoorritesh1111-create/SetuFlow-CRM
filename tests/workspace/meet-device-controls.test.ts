import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {RoomEvent,Track,type Room} from 'livekit-client';
import {createLiveKitTransport} from '../../src/lib/workspace/meet-recovery/livekit-transport';
import {externalGuestMedia} from '../../src/lib/workspace/meet-recovery/external-guest-media';
import {enumerateMeetDevices,openMeetDevicePreview,canUseNativeMeetBlur,hasNativeMeetBlur} from '../../src/lib/workspace/meet-recovery/call-controls';
import {openFreshTranscriptMicrophone,organizerTranscriptCapture,type CallMicrophone} from '../../src/lib/workspace/meet-recovery/organizer-transcript-capture';

const origin='wss://fixture.livekit.cloud';
const turn=()=>new Promise(resolve=>setImmediate(resolve));
function mockTrack(id:string,kind:'audio'|'video'='audio'){
 let stopped=false;const t=new EventTarget();
 Object.assign(t,{kind,id:'track-'+id,getSettings:()=>({deviceId:id}),stop:()=>{stopped=true;}});
 Object.defineProperty(t,'readyState',{get:()=>stopped?'ended':'live'});
 return t as MediaStreamTrack;
}
function stream(track:MediaStreamTrack){
 return {getTracks:()=>[track],getAudioTracks:()=>track.kind==='audio'?[track]:[],getVideoTracks:()=>track.kind==='video'?[track]:[]} as MediaStream;
}
function fixture(){
 const emitter=new EventEmitter(),calls:string[]=[],reports:CallMicrophone[]=[];
 const devices:any={audioinput:'micA',videoinput:'camA',audiooutput:'default'};
 const trackMap=new Map<any,any>();
 const local:any={identity:'host',name:'Host',isCameraEnabled:false,isMicrophoneEnabled:false,isScreenShareEnabled:false,
  getTrackPublication:(source:any)=>trackMap.get(source),
  async setMicrophoneEnabled(on:boolean,options?:any){calls.push('mic:'+on);this.isMicrophoneEnabled=on;
   if(on){const track=mockTrack(options?.deviceId?.exact??devices.audioinput);trackMap.set(Track.Source.Microphone,{trackSid:'TR_mic',track:{mediaStreamTrack:track,isMuted:false},isMuted:false});}
   else if(trackMap.has(Track.Source.Microphone))trackMap.get(Track.Source.Microphone).isMuted=true;
   return trackMap.get(Track.Source.Microphone);},
  async setCameraEnabled(on:boolean,options?:any){calls.push('camera:'+on);this.isCameraEnabled=on;
   if(on){trackMap.set(Track.Source.Camera,{track:{mediaStreamTrack:mockTrack(options?.deviceId?.exact??devices.videoinput,'video')}});}
   return trackMap.get(Track.Source.Camera);},
  async setScreenShareEnabled(){calls.push('screen');}
 };
 let failure=false;
 const room:any={localParticipant:local,remoteParticipants:new Map(),activeSpeakers:[],canPlaybackAudio:true,
  on(event:any,fn:any){emitter.on(event,fn);return this;},off(event:any,fn:any){emitter.off(event,fn);return this;},
  async connect(){calls.push('connect');},async disconnect(){calls.push('disconnect');},
  async switchActiveDevice(kind:string,id:string,exact:boolean){
   calls.push('switch:'+kind+':'+id+':'+exact);
   if(failure)return false;
   devices[kind]=id;
   if(kind==='audioinput'&&local.isMicrophoneEnabled)trackMap.set(Track.Source.Microphone,{trackSid:'TR_mic2',track:{mediaStreamTrack:mockTrack(id)},isMuted:false});
   if(kind==='videoinput'&&local.isCameraEnabled)trackMap.set(Track.Source.Camera,{track:{mediaStreamTrack:mockTrack(id,'video')}});
   emitter.emit(RoomEvent.ActiveDeviceChanged,kind,id);return true;
  }
 };
 const audioMount={appendChild:()=>{}} as unknown as HTMLElement;
 const transport=createLiveKitTransport({room:room as Room,trustedOrigin:origin,getConnection:async()=>({url:origin,token:'a.b.c'}),
  audioMount,videoMount:{} as HTMLElement,endsAt:Date.now()+60000,onPhase:()=>{},onLocalMicrophone:r=>reports.push(r)});
 return {transport,calls,reports,local,trackMap,emitter,room,fail:()=>{failure=true;}};
}
test('off-device selections acquire nothing until explicit toggle; active changes report actual microphone and retire old device generation',async()=>{
 const f=fixture();
 assert.equal(await f.transport.join(),true);assert.deepEqual(f.calls,['connect']);
 assert.equal(await f.transport.selectDevice('audioinput','micB'),true);
 assert.equal(await f.transport.selectDevice('videoinput','camB'),true);
 assert.deepEqual(f.calls,['connect']);
 assert.equal(await f.transport.setSource('microphone',true),true);
 assert.deepEqual(f.calls,['connect','switch:audioinput:micB:true','mic:true']);
 assert.equal(f.reports.at(-1)?.deviceId,'micB');assert.equal(f.reports.at(-1)?.requiresExactDevice,true);
 const firstGeneration=f.reports.at(-1)!.generation;
 assert.equal(await f.transport.selectDevice('audioinput','micC'),true);
 assert.ok(f.reports.at(-1)!.generation>firstGeneration);assert.equal(f.reports.at(-1)?.deviceId,'micC');
 assert.equal(await f.transport.setSource('camera',true),true);
 assert.ok(f.calls.includes('switch:videoinput:camB:true'));
 assert.equal(await f.transport.selectDevice('audiooutput','speakerB'),true);
 assert.ok(f.calls.includes('switch:audiooutput:speakerB:true'));
 f.emitter.emit(RoomEvent.Reconnecting);
 assert.equal(f.reports.at(-1)?.connected,false);
 assert.equal(await f.transport.selectDevice('audioinput','micD'),false);
 f.emitter.emit(RoomEvent.Reconnected);assert.equal(f.reports.at(-1)?.connected,true);
 f.fail();assert.equal(await f.transport.selectDevice('audioinput','missing'),false);
 assert.equal(f.local.isMicrophoneEnabled,false);
 assert.equal(f.reports.at(-1)?.unmuted,false);
 await f.transport.leave();
});
test('device enumeration does not acquire; explicit local preview uses exact choice and stops mismatch',async()=>{
 const calls:unknown[]=[];
 const selected=mockTrack('micB');
 const media={enumerateDevices:async()=>[{kind:'audioinput',deviceId:'micB',label:'USB mic'},{kind:'audioinput',deviceId:'',label:''}],
  getUserMedia:async(c:any)=>{calls.push(c);return stream(selected);}} as unknown as MediaDevices;
 assert.deepEqual(await enumerateMeetDevices(media),[{kind:'audioinput',deviceId:'micB',label:'USB mic'}]);assert.deepEqual(calls,[]);
 const preview=await openMeetDevicePreview('audioinput','micB',media);
 assert.deepEqual(calls,[{audio:{deviceId:{exact:'micB'}},video:false}]);preview.getTracks().forEach(t=>t.stop());
 const wrong=mockTrack('micA');
 const mismatch={getUserMedia:async()=>stream(wrong)} as unknown as MediaDevices;
 await assert.rejects(openMeetDevicePreview('audioinput','micB',mismatch));assert.equal(wrong.readyState,'ended');
});
test('fresh private capture keeps exact selected ordinary microphone; unavailable concrete selection never opens a default',async()=>{
 const requests:unknown[]=[],fresh=mockTrack('micB');
 const media={getUserMedia:async(c:any)=>{requests.push(c);return stream(fresh);}} as unknown as MediaDevices;
 await assert.rejects(openFreshTranscriptMicrophone(media,undefined,true));assert.equal(requests.length,0);
 assert.equal(await openFreshTranscriptMicrophone(media,'micB',true),fresh);
 assert.deepEqual(requests,[{audio:{deviceId:{exact:'micB'}},video:false}]);
 const wrong=mockTrack('micA');await assert.rejects(openFreshTranscriptMicrophone({getUserMedia:async()=>stream(wrong)} as unknown as MediaDevices,'micB',true));assert.equal(wrong.readyState,'ended');
});
test('fresh selected device follows existing notice/lease rule, old device generation cannot continue private capture',async()=>{
 const events:string[]=[],fresh=mockTrack('micB');
 const scope={attemptId:'12345678-1111-4111-8111-111111111111',connectionEpoch:'12345678-2222-4222-8222-222222222222',noticeVersion:'transcription-notice-v1'} as const;
 const lease={...scope,publicationName:'setu-capture-'+'a'.repeat(32),expiresAt:Date.now()+12000,publisher:{providerOrigin:origin,token:'aaa.bbb.ccc',roomName:'setu-xcv-'+'b'.repeat(40),roomSid:'RM_test',expiresAt:Date.now()+12000}};
 const capture=organizerTranscriptCapture({issue:async()=>{events.push('lease');return lease;},
  bind:async()=>{events.push('bind');return {bound:true};},mute:async()=>{events.push('retire');return true;},
  open:()=>openFreshTranscriptMicrophone({getUserMedia:async c=>{assert.deepEqual(c,{audio:{deviceId:{exact:'micB'}},video:false});events.push('open exact mic');return stream(fresh);}} as MediaDevices,'micB',true),
  publish:async()=>({sid:'TR_test',close:async()=>{events.push('closed');}}),observe:()=>{}});
 capture.enable();capture.microphone({connected:true,published:true,unmuted:true,generation:1,deviceId:'micB',requiresExactDevice:true});capture.notice({...scope,acknowledged:false});
 await turn();assert.deepEqual(events,[]);
 capture.notice({...scope,acknowledged:true});await turn();assert.deepEqual(events,['lease','open exact mic','bind']);
 capture.microphone({connected:true,published:true,unmuted:true,generation:2,deviceId:'micC',requiresExactDevice:true});
 await turn();assert.equal(fresh.readyState,'ended');assert.deepEqual(events,['lease','open exact mic','bind','closed','retire']);
 capture.notice({...scope,acknowledged:true});await turn();assert.equal(events.filter(x=>x==='open exact mic').length,1);
 capture.reset();
});

test('a selected speaker is verified before incoming audio is unmuted; failed output switch remains paused',async()=>{
 const f=fixture();await f.transport.join();assert.equal(await f.transport.selectDevice('audiooutput','speakerB'),true);
 let resolveRouting:()=>void=()=>{};
 const element:any={muted:false,autoplay:false,sinkId:'',srcObject:{},remove(){},setAttribute(){},
  setSinkId(id:string){if(id==='speakerC')return Promise.reject(Error('not available'));return new Promise<void>(resolve=>{resolveRouting=()=>{element.sinkId=id;resolve();};});}};
 const track:any={kind:Track.Kind.Audio,source:Track.Source.Microphone,attach:()=>element,detach:()=>{},isMuted:false};
 const participant:any={identity:'guest1',name:'Guest',isMicrophoneEnabled:true,isCameraEnabled:false,isScreenShareEnabled:false};
 f.room.remoteParticipants.set(participant.identity,participant);
 f.emitter.emit(RoomEvent.TrackSubscribed,track,{},participant);
 assert.equal(element.muted,true);resolveRouting();await turn();
 assert.equal(element.sinkId,'speakerB');assert.equal(element.muted,false);
 assert.equal(await f.transport.selectDevice('audiooutput','speakerC'),false);assert.equal(element.muted,true);
 await f.transport.leave();
});


test('native blur is acquired only on explicit choice and never accepted when the camera does not confirm it',async()=>{
 const calls:unknown[]=[];
 const blurred=mockTrack('camB','video');Object.assign(blurred,{getSettings:()=>({deviceId:'camB',backgroundBlur:true})});
 const media={getSupportedConstraints:()=>({backgroundBlur:true}),getUserMedia:async(c:any)=>{calls.push(c);return stream(blurred);}} as unknown as MediaDevices;
 assert.equal(canUseNativeMeetBlur(media),true);assert.deepEqual(calls,[]);
 assert.equal(hasNativeMeetBlur(blurred),true);
 const preview=await openMeetDevicePreview('videoinput','camB',media,true);
 assert.deepEqual(calls,[{audio:false,video:{deviceId:{exact:'camB'},backgroundBlur:{exact:true}}}]);
 assert.equal(preview.getVideoTracks()[0],blurred);preview.getTracks().forEach(t=>t.stop());
 const raw=mockTrack('camB','video');
 await assert.rejects(openMeetDevicePreview('videoinput','camB',{...media,getUserMedia:async()=>stream(raw)} as MediaDevices,true));
 assert.equal(raw.readyState,'ended');
 let unsupportedCalls=0;
 const unsupported={getSupportedConstraints:()=>({}),getUserMedia:async()=>{unsupportedCalls++;return stream(raw);}} as unknown as MediaDevices;
 assert.equal(canUseNativeMeetBlur(unsupported),false);
 await assert.rejects(openMeetDevicePreview('videoinput','camB',unsupported,true));assert.equal(unsupportedCalls,0);
});


test('actual shared media adapter publishes only a verified blur track after connection; unconfirmed effect remains off',async()=>{
 const previous=Object.getOwnPropertyDescriptor(globalThis,'navigator');
 const requests:unknown[]=[],published:MediaStreamTrack[]=[],issues:string[]=[];
 let confirms=true,active:MediaStreamTrack|null=null;
 const media={getSupportedConstraints:()=>({backgroundBlur:true}),getUserMedia:async(c:any)=>{
  requests.push(c);const track=mockTrack('camB','video');Object.assign(track,{getSettings:()=>({deviceId:'camB',backgroundBlur:confirms})});active=track;return stream(track);
 }} as unknown as MediaDevices;
 Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:media}});
 const emitter=new EventEmitter();let publication:any=null;
 const local:any={identity:'guest',name:'Guest',isCameraEnabled:false,isMicrophoneEnabled:false,isScreenShareEnabled:false,
  getTrackPublication:(source:any)=>source===Track.Source.Camera?publication:undefined,
  async publishTrack(track:MediaStreamTrack,options:any){assert.equal(options.source,Track.Source.Camera);published.push(track);this.isCameraEnabled=true;publication={track:{mediaStreamTrack:track}};return publication;},
  async unpublishTrack(){publication=null;this.isCameraEnabled=false;},
  async setCameraEnabled(on:boolean){assert.equal(on,false);this.isCameraEnabled=false;return null;}
 };
 const room:any={localParticipant:local,remoteParticipants:new Map(),activeSpeakers:[],canPlaybackAudio:true,
  on(event:any,fn:any){emitter.on(event,fn);return this;},off(event:any,fn:any){emitter.off(event,fn);return this;},
  async connect(){},async disconnect(){local.isCameraEnabled=false;},
  async switchActiveDevice(){return true;}
 };
 const transport=externalGuestMedia({providerOrigin:origin,endsAt:Date.now()+60000,
  mounts:()=>({audioMount:{} as HTMLElement,videoMount:{} as HTMLElement}),roomForTest:()=>room as Room,onDeviceIssue:kind=>issues.push(kind)});
 try{
  assert.equal(await transport.selectDevice('videoinput','camB'),true);assert.equal(await transport.setCameraEffect('blur'),true);
  assert.deepEqual(requests,[]);assert.equal(await transport.setSource('camera',true),false);
  await transport.join(origin,'a.b.c');assert.deepEqual(requests,[]);assert.deepEqual(published,[]);
  assert.equal(await transport.setSource('camera',true),true);assert.equal(published.length,1);
  assert.deepEqual(requests,[{audio:false,video:{deviceId:{exact:'camB'},backgroundBlur:{exact:true}}}]);
  assert.equal(await transport.setSource('camera',false),true);assert.equal(published[0].readyState,'ended');
  confirms=false;assert.equal(await transport.setSource('camera',true),false);assert.equal(published.length,1);assert.equal((active as MediaStreamTrack|null)?.readyState,'ended');
  confirms=true;assert.equal(await transport.setSource('camera',true),true);assert.equal(published.length,2);
  confirms=false;await new Promise(r=>setTimeout(r,700));assert.equal(published[1].readyState,'ended');assert.equal(local.isCameraEnabled,false);assert.ok(issues.includes('videoinput'));
 }finally{transport.disconnect();if(previous)Object.defineProperty(globalThis,'navigator',previous);else Reflect.deleteProperty(globalThis,'navigator');}
});
