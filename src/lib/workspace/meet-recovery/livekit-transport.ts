import { ConnectionError, ConnectionErrorReason, Room, RoomEvent, Track, type LocalTrack, type LocalTrackPublication, type RemoteParticipant, type RemoteTrack } from 'livekit-client';
import {safeMeetName} from './meet-name';
import {createMeetActivity,decodeMeetActivity,meetActivityTopic,type MeetActivity} from './room-activity';
import type { CallMicrophone } from './organizer-transcript-capture';
import type { CallSource } from './call-controls';

export type MeetCameraEffect='none'|'blur'|'studio';
export type ProcessedMeetCamera={track:MediaStreamTrack;stop:()=>Promise<void>};
export type PrepareMeetCamera=(mode:Exclude<MeetCameraEffect,'none'>,options:{signal:AbortSignal;onLost:()=>void})=>Promise<ProcessedMeetCamera>;
export type MediaPhase='idle'|'connecting'|'connected'|'reconnecting'|'disconnected';
export type JoinFailure='access-unavailable'|'signaling-unreachable'|'media-timeout'|'provider-rejected'|'connection-failed';
export function classifyMeetJoinFailure(error:unknown,phase:'access'|'media',timedOut:boolean):JoinFailure{
  if(phase==='access')return 'access-unavailable';
  if(timedOut)return 'media-timeout';
  if(error instanceof ConnectionError){
    if(error.reason===ConnectionErrorReason.Timeout)return 'media-timeout';
    if(error.reason===ConnectionErrorReason.NotAllowed)return 'provider-rejected';
    if(error.reason===ConnectionErrorReason.ServerUnreachable||error.reason===ConnectionErrorReason.WebSocket)return 'signaling-unreachable';
  }
  return 'connection-failed';
}
export type ConnectionDescriptor={url:string;token:string};
type RemoteMedia={track:RemoteTrack;participant:RemoteParticipant;element:HTMLMediaElement;tile?:HTMLElement;label?:HTMLElement;status?:HTMLElement};
export type MeetPerson={id:string;name:string;local:boolean;camera:boolean;microphone:boolean;speaking:boolean;presenting:boolean};
export type LiveKitTransportOptions={
  trustedOrigin:string;
  getConnection:(signal:AbortSignal)=>Promise<ConnectionDescriptor>;
  audioMount:HTMLElement;
  videoMount:HTMLElement;
  selfMount?:HTMLElement;
  endsAt?:number;
  prepareCameraEffect?:PrepareMeetCamera;
  onActivity?:(activity:MeetActivity)=>void;
  onParticipants?:(participants:MeetPerson[])=>void;
  onLocalMicrophone?:(mic:CallMicrophone)=>void;
  onAudioBlocked?:(blocked:boolean)=>void;
  onSourceStopped?:(source:CallSource)=>void;
  onPhase:(phase:MediaPhase)=>void;
  room?:Room;
  joinTimeoutMs?:number;
  relayOnly?:boolean;
  onJoinAccess?:()=>void;
  onJoinFailure?:(reason:JoinFailure)=>void;
};
const maxToken=16384;

// The server-rendered expected origin must not come from a query parameter or
// a join response. Both backend and browser check it before a token is sent out.
export function parseLiveKitConnection(value:unknown,expectedOrigin:string):ConnectionDescriptor|null{
  if(!value||typeof value!=='object'||!('url' in value)||typeof value.url!=='string'||
     !('token' in value)||typeof value.token!=='string'||value.token.length>maxToken||
     !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value.token))return null;
  try{
    const provider=new URL(value.url);
    if(provider.protocol!=='wss:'||provider.port||provider.username||provider.password||
      provider.pathname!=='/'||provider.search||provider.hash||
      !/^[a-z0-9][a-z0-9-]*\.livekit\.cloud$/.test(provider.hostname)||
      provider.origin!==expectedOrigin)return null;
    return {url:provider.origin,token:value.token};
  }catch{return null;}
}

// One transport per join attempt. Destroy it when the user leaves; a retry
// creates a fresh transport and asks the same-origin endpoint for a new token.
export function createLiveKitTransport(options:LiveKitTransportOptions){
  const room=options.room??new Room({adaptiveStream:true,dynacast:true});
  const remote=new Map<RemoteTrack,RemoteMedia>();
  const activity=options.onActivity?createMeetActivity(Date.now):null;
  let expiration:ReturnType<typeof setTimeout>|undefined;
  let inFlight=false;
  const activityOpen=()=>!!activity&&!closed&&phase==='connected'&&Number.isSafeInteger(options.endsAt)&&Date.now()<options.endsAt!;
  const emitActivity=()=>{if(activity&&!closed)options.onActivity?.(activity.snapshot());};
  const resetActivity=()=>{clearTimeout(expiration);activity?.close();};
  function refreshReactions(){
    emitActivity();
    clearTimeout(expiration);
    const next=Math.min(...(activity?.snapshot().reactions??[]).map(x=>x.until));
    if(Number.isFinite(next))expiration=setTimeout(refreshReactions,Math.max(1,next-Date.now()));
  }
  async function sendActivity(payload:Parameters<NonNullable<typeof activity>['encode']>[0],destination?:string){
    if(!activityOpen()||!activity||inFlight&&!destination)return false;
    const packet=activity.encode(payload);
    if(!packet)return false;
    if(!destination)inFlight=true;
    try{
      await room.localParticipant.publishData(packet.bytes,{topic:meetActivityTopic,reliable:true,
        ...(destination?{destinationIdentities:[destination]}:{})});
      if(!activityOpen())return false;
      if(!destination){activity.apply(room.localParticipant.identity,packet.result);refreshReactions();}
      return true;
    }catch{return false;}
    finally{if(!destination)inFlight=false;}
  }
  function received(bytes:Uint8Array,participant?:RemoteParticipant,_kind?:unknown,topic?:string){
    if(!activityOpen()||!activity||!participant||topic!==meetActivityTopic||
      room.remoteParticipants.get(participant.identity)!==participant)return;
    const item=decodeMeetActivity(bytes);
    if(item&&activity.apply(participant.identity,item))refreshReactions();
  }
  let phase:MediaPhase='idle', closed=false, started=false;
  let abort:AbortController|null=null;
  let pending=false;
  let self:{track:LocalTrack;element:HTMLMediaElement}|null=null;
  let processedCamera:ProcessedMeetCamera|null=null;
  let effectAbort:AbortController|null=null;
  let effect:MeetCameraEffect='none';
  let cameraOn=false;
  let reconnectNeedsCameraCleanup=false;
  function stopEffect(){
    cameraOn=false;
    effectAbort?.abort();effectAbort=null;
    if(processedCamera){
      const active=processedCamera;processedCamera=null;
      active.track.stop();void active.stop().catch(()=>{});
    }
  }
  async function unpublishCamera(){
    const local=room.localParticipant;
    const camera=local.getTrackPublication?.(Track.Source.Camera)?.track;
    if(camera)await local.unpublishTrack(camera,true);
    else await local.setCameraEnabled(false);
    clearSelf();
  }
  function clearSelf(){
    if(!self)return;
    const {track,element}=self;self=null;
    try{track.detach(element);}finally{element.srcObject=null;element.remove();}
  }
  function showSelf(track:LocalTrack|undefined){
    clearSelf();
    if(!options.selfMount||!track)return;
    const element=track.attach();
    self={track,element};
    element.muted=true;element.defaultMuted=true;element.autoplay=true;
    element.setAttribute('playsinline','');
    options.selfMount.appendChild(element);
  }
  const localStopped=(publication:LocalTrackPublication)=>{
    if(publication.source===Track.Source.Camera){
      stopEffect();clearSelf();options.onSourceStopped?.('camera');
    }else if(publication.source===Track.Source.ScreenShare)options.onSourceStopped?.('screen');
    else if(publication.source===Track.Source.Microphone)options.onSourceStopped?.('microphone');
    roster();
  };
  const personName=(p:{name?:string},local=false)=>safeMeetName(p.name)||(local?'You':'Participant');
  let micTrack:MediaStreamTrack|null=null;
  let micGeneration=0;
  function reportMic(){
    if(!options.onLocalMicrophone)return;
    const mic=closed||phase!=='connected'?undefined:room.localParticipant.getTrackPublication?.(Track.Source.Microphone);
    const track=mic?.track?.mediaStreamTrack??null;
    if(track!==micTrack){
      micTrack?.removeEventListener('ended',reportMic);
      track?.addEventListener('ended',reportMic);
      micTrack=track;
      micGeneration++;
    }
    options.onLocalMicrophone({connected:!closed&&phase==='connected',published:!!mic?.trackSid&&track?.readyState==='live',
      unmuted:!!mic?.trackSid&&track?.readyState==='live'&&!mic?.isMuted&&room.localParticipant.isMicrophoneEnabled===true,
      generation:micGeneration});
  }
  function roster(){
    reportMic();
    if(closed||!options.onParticipants&&!activity)return;
    const local=room.localParticipant;
    const speakers = new Set(room.activeSpeakers ?? []);
    const state = (p: Room['localParticipant'] | RemoteParticipant) => ({
      microphone: p.isMicrophoneEnabled === true,
      speaking: p.isMicrophoneEnabled === true && speakers.has(p),
      presenting: p.isScreenShareEnabled === true,
    });
    const people=Array.from(room.remoteParticipants?.values()??[]).map(p=>({
      id:p.identity,name:personName(p),local:false,...state(p),
      camera:[...remote.values()].some(x=>x.participant===p&&x.track.source===Track.Source.Camera&&!x.track.isMuted),
    }));
    for(const row of remote.values())if(row.label && row.tile && row.status){
      const current = state(row.participant);
      const name = personName(row.participant);
      row.label.textContent=name;
      row.label.title=name;
      row.element.setAttribute('aria-label',name+' camera');
      row.tile.hidden=row.track.isMuted;
      row.tile.dataset.meetSpeaking = String(current.speaking);
      row.status.hidden = current.microphone && !current.speaking;
      row.status.textContent = current.speaking ? 'Speaking' : 'Muted';
    }
    const snapshot=[{id:local.identity,name:personName(local,true),local:true,camera:!!self,...state(local)},...people];
    activity?.people(snapshot);
    options.onParticipants?.(snapshot);
    emitActivity();
  }
  const notify=(next:MediaPhase)=>{if(phase!==next){phase=next;reportMic();options.onPhase(next);}};
  function detach(track:RemoteTrack){
    const row=remote.get(track);
    if(!row)return;
    remote.delete(track);
    try{row.track.detach(row.element);}finally{row.element.srcObject=null;(row.tile??row.element).remove();}
  }
  function releaseAll(){
    for(const track of remote.keys())try{detach(track);}catch{ /* Container cleanup continued. */ }
  }
  const subscribe=(track:RemoteTrack,_publication:unknown,participant:RemoteParticipant)=>{
    if(closed||remote.has(track))return;
    if(!((track.kind===Track.Kind.Audio&&track.source===Track.Source.Microphone)||
        (track.kind===Track.Kind.Video&&[Track.Source.Camera,Track.Source.ScreenShare].includes(track.source))))return;
    const mount=track.kind===Track.Kind.Audio?options.audioMount:options.videoMount;
    let element:HTMLMediaElement|null=null;
    try{
      element=track.attach();
      element.autoplay=true;
      if(track.kind===Track.Kind.Video){
        element.setAttribute('playsinline','');
        element.setAttribute('data-meet-source',track.source===Track.Source.ScreenShare?'presentation':'camera');
        element.setAttribute('aria-label',track.source===Track.Source.ScreenShare?'Shared screen':'Participant camera');
      }
      let tile:HTMLElement|undefined,label:HTMLElement|undefined,status:HTMLElement|undefined;
      if(track.source===Track.Source.Camera&&options.onParticipants){
        tile=mount.ownerDocument.createElement('div');
        tile.dataset.meetTile='camera';
        label=mount.ownerDocument.createElement('span');
        label.textContent=personName(participant);
        label.dataset.meetName = '';
        status=mount.ownerDocument.createElement('span');
        status.dataset.meetMic = '';
        tile.append(element,label,status);
      }
      remote.set(track,{track,participant,element,tile,label,status});
      mount.appendChild(tile??element);
      roster();
    }catch{
      if(element)try{detach(track);}catch{ /* Element cleanup attempted. */ }
    }
  };
  const unsubscribe=(track:RemoteTrack)=>{try{detach(track);}catch{ /* Element cleaned in finally. */ }roster();};
  const departed=(participant:RemoteParticipant)=>{
    for(const [track,row] of remote)if(row.participant===participant)unsubscribe(track);
    roster();
  };
  const arrived=(participant:RemoteParticipant)=>{
    roster();
    if(activity?.localHand())void sendActivity({kind:'hand',raised:true},participant.identity);
  };
  const audioChanged=()=>{if(!closed)options.onAudioBlocked?.(room.canPlaybackAudio===false);};
  const connectingAgain=()=>{
    if(closed)return;
    if(processedCamera||effectAbort){
      reconnectNeedsCameraCleanup=true;stopEffect();clearSelf();options.onSourceStopped?.('camera');
    }
    notify('reconnecting');
  };
  const connectedAgain=()=>{
    if(closed)return;
    if(reconnectNeedsCameraCleanup){
      reconnectNeedsCameraCleanup=false;
      void unpublishCamera().catch(()=>{}).finally(()=>{if(!closed){notify('connected');audioChanged();roster();}});
      return;
    }
    notify('connected');audioChanged();roster();
  };
  const disconnected=()=>{stopEffect();clearSelf();releaseAll();resetActivity();notify('disconnected');};
  room.on(RoomEvent.TrackSubscribed,subscribe)
    .on(RoomEvent.TrackUnsubscribed,unsubscribe)
    .on(RoomEvent.ParticipantDisconnected,departed)
    .on(RoomEvent.Reconnecting,connectingAgain)
    .on(RoomEvent.Reconnected,connectedAgain)
    .on(RoomEvent.Disconnected,disconnected)
    .on(RoomEvent.LocalTrackUnpublished,localStopped)
    .on(RoomEvent.AudioPlaybackStatusChanged,audioChanged)
    .on(RoomEvent.ParticipantConnected,arrived)
    .on(RoomEvent.DataReceived,received)
    .on(RoomEvent.ParticipantNameChanged,roster)
    .on(RoomEvent.ActiveSpeakersChanged,roster)
    .on(RoomEvent.TrackPublished,roster)
    .on(RoomEvent.TrackUnpublished,roster)
    .on(RoomEvent.LocalTrackPublished,roster)
    .on(RoomEvent.TrackMuted,roster)
    .on(RoomEvent.TrackUnmuted,roster);

  async function leave(){
    if(closed)return;
    closed=true;
    abort?.abort();
    resetActivity();
    stopEffect();
    clearSelf();
    releaseAll();
    room.off(RoomEvent.TrackSubscribed,subscribe)
      .off(RoomEvent.TrackUnsubscribed,unsubscribe)
      .off(RoomEvent.ParticipantDisconnected,departed)
      .off(RoomEvent.Reconnecting,connectingAgain)
      .off(RoomEvent.Reconnected,connectedAgain)
      .off(RoomEvent.Disconnected,disconnected)
      .off(RoomEvent.LocalTrackUnpublished,localStopped)
      .off(RoomEvent.AudioPlaybackStatusChanged,audioChanged)
      .off(RoomEvent.ParticipantConnected,arrived)
      .off(RoomEvent.DataReceived,received)
      .off(RoomEvent.ParticipantNameChanged,roster)
      .off(RoomEvent.ActiveSpeakersChanged,roster)
      .off(RoomEvent.TrackPublished,roster)
      .off(RoomEvent.TrackUnpublished,roster)
      .off(RoomEvent.LocalTrackPublished,roster)
      .off(RoomEvent.TrackMuted,roster)
      .off(RoomEvent.TrackUnmuted,roster);
    notify('disconnected');
    try{await room.disconnect(true);}catch{ /* End local state even if SDK reports a disconnect error. */ }
  }

  return {
    async join(){
      if(closed||started)return false;
      started=true;
      const attempt=new AbortController();abort=attempt;notify('connecting');
      let timedOut=false,step:'access'|'media'='access';
      const timeout=setTimeout(()=>{timedOut=true;attempt.abort();},options.joinTimeoutMs??22_000);
      const interrupted=new Promise<never>((_,reject)=>{
        if(attempt.signal.aborted)reject(Error('Join interrupted'));
        else attempt.signal.addEventListener('abort',()=>reject(Error('Join interrupted')),{once:true});
      });
      try{
        const offered=await Promise.race([interrupted,options.getConnection(attempt.signal)]);
        const descriptor=parseLiveKitConnection(offered,options.trustedOrigin);
        if(closed||attempt.signal.aborted||!descriptor)throw Error('Unavailable');
        options.onJoinAccess?.();
        step='media';
        const connecting=room.connect(descriptor.url,descriptor.token,{
          autoSubscribe:true,
          ...(options.relayOnly?{rtcConfig:{iceTransportPolicy:'relay' as const}}:{}),
        }).then(()=>{
          // A provider that ignores cancellation must not leave a late room open.
          if(closed||attempt.signal.aborted){void room.disconnect(true).catch(()=>{});}
        });
        await Promise.race([interrupted,connecting]);
        if(closed||attempt.signal.aborted)return false;
        notify('connected');audioChanged();roster();
        return true;
      }catch(error){if(!closed)options.onJoinFailure?.(classifyMeetJoinFailure(error,step,timedOut));void leave();return false;}
      finally{clearTimeout(timeout);if(abort===attempt)abort=null;}
    },
    async setCameraEffect(mode:MeetCameraEffect){
      if(closed||pending||phase!=='connected'||mode!=='none'&&!options.prepareCameraEffect)return false;
      if(effect===mode)return true;
      if(cameraOn||processedCamera){
        pending=true;
        try{stopEffect();await unpublishCamera();options.onSourceStopped?.('camera');}
        catch{return false;}
        finally{pending=false;}
      }
      if(closed)return false;
      effect=mode;
      return true;
    },
    async setSource(source:CallSource,enabled:boolean){
      if(closed||phase!=='connected'||pending)return false;
      pending=true;
      try{
        const local=room.localParticipant;
        if(source==='microphone')await local.setMicrophoneEnabled(enabled);
        else if(source==='camera'){
          if(!enabled&&options.prepareCameraEffect){
            stopEffect();await unpublishCamera();
          }else if(enabled&&effect!=='none'){
            if(!options.prepareCameraEffect)return false;
            const controller=new AbortController();
            effectAbort=controller;
            let launch:ProcessedMeetCamera|undefined;
            try{
              launch=await options.prepareCameraEffect(effect,{signal:controller.signal,onLost:()=>{
                if(effectAbort!==controller||closed)return;
                stopEffect();clearSelf();options.onSourceStopped?.('camera');
                if(!pending)void unpublishCamera().catch(()=>{});
              }});
              if(closed||controller.signal.aborted||launch.track.readyState!=='live'){
                launch.track.stop();await launch.stop();return false;
              }
              processedCamera=launch;
              const publication=await local.publishTrack(launch.track,{source:Track.Source.Camera});
              if(closed||controller.signal.aborted||launch.track.readyState!=='live'){
                stopEffect();await unpublishCamera();return false;
              }
              cameraOn=true;
              try{showSelf(publication.track);}catch{clearSelf();}
            }catch{
              stopEffect();await unpublishCamera().catch(()=>{});
              return false;
            }
          }else{
            const publication=await local.setCameraEnabled(enabled);
            if(!closed){
              cameraOn=enabled;
              try{showSelf(enabled?publication?.track:undefined);}catch{clearSelf();}
            }
          }
        }
        else if(source==='screen')await local.setScreenShareEnabled(enabled,{audio:false});
        else return false;
        if(closed){await room.disconnect(true);return false;}
        roster();
        return true;
      }catch{return false;}
      finally{pending=false;}
    },
    async startAudio(){if(!closed&&phase==='connected'){await room.startAudio();audioChanged();}},
    sendActivity,
    leave,
  };
}
