import { ConnectionError, ConnectionErrorReason, Room, RoomEvent, Track, TrackEvent, type LocalTrack, type LocalTrackPublication, type RemoteParticipant, type RemoteTrack } from 'livekit-client';
import {safeMeetName} from './meet-name';
import {createMeetActivity,decodeMeetActivity,meetActivityTopic,type MeetActivity} from './room-activity';
import type { CallMicrophone } from './organizer-transcript-capture';
import {defaultMeetDevices,hardwareDeviceId,validMeetDeviceId,type CallSource,type MeetDeviceKind,type MeetDevicePreferences} from './call-controls';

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
type RemoteMedia={track:RemoteTrack;participant:RemoteParticipant;element:HTMLMediaElement;tile?:HTMLElement;label?:HTMLElement;status?:HTMLElement;handBadge?:HTMLElement};
export type MeetPerson={id:string;name:string;local:boolean;camera:boolean;microphone:boolean;speaking:boolean;presenting:boolean};
export type LiveKitTransportOptions={
  trustedOrigin:string;
  getConnection:(signal:AbortSignal)=>Promise<ConnectionDescriptor>;
  audioMount:HTMLElement;
  videoMount:HTMLElement;
  selfMount?:HTMLElement;
  endsAt?:number;
  prepareCameraEffect?:PrepareMeetCamera;
  preferredDevices?:Partial<MeetDevicePreferences>;
  onDeviceIssue?:(kind:MeetDeviceKind)=>void;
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
  const room=options.room??new Room({adaptiveStream:true,dynacast:true,
    ...(options.preferredDevices?.audiooutput?{audioOutput:{deviceId:options.preferredDevices.audiooutput}}:{})});
  const remote=new Map<RemoteTrack,RemoteMedia>();
  const activity=options.onActivity?createMeetActivity(Date.now):null;
  let expiration:ReturnType<typeof setTimeout>|undefined;
  let inFlight=false;
  const activityOpen=()=>!!activity&&!closed&&phase==='connected'&&Number.isSafeInteger(options.endsAt)&&Date.now()<options.endsAt!;
  const emitActivity=()=>{
    if(!activity||closed)return;
    const snapshot=activity.snapshot(),raised=new Set(snapshot.raised);
    // Camera-on remote tiles are SDK-created DOM, not React placeholders.
    // Use the authenticated SDK participant identity, never display names or
    // sender-supplied identities, to keep their badge in sync with hand state.
    for(const row of remote.values())if(row.tile&&row.handBadge){
      const up=raised.has(row.participant.identity);row.tile.dataset.meetHandRaised=String(up);row.handBadge.hidden=!up;
    }
    options.onActivity?.(snapshot);
  };
  const resetActivity=()=>{clearTimeout(expiration);activity?.close();emitActivity();};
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
  const preferred={...defaultMeetDevices(),...options.preferredDevices};
  const needsApply=new Set<MeetDeviceKind>((['audioinput','videoinput'] as const).filter(k=>!!preferred[k]));
  const isConcrete=(id:string)=>!!id&&id!=='default';
  const setDevice=async(kind:MeetDeviceKind,id:string)=>{
    const value=id||(kind==='audiooutput'?'':'default');
    return await room.switchActiveDevice(kind,value,isConcrete(id));
  };
  const currentTrack=(kind:'audioinput'|'videoinput')=>room.localParticipant.getTrackPublication?.(kind==='audioinput'?Track.Source.Microphone:Track.Source.Camera)?.track?.mediaStreamTrack;
  const confirmed=(kind:'audioinput'|'videoinput')=>!isConcrete(preferred[kind])||hardwareDeviceId(currentTrack(kind))===preferred[kind];
  async function applySelectedInput(kind:'audioinput'|'videoinput'){
    if(!needsApply.has(kind)&&(!isConcrete(preferred[kind])||!currentTrack(kind)||confirmed(kind)))return true;
    const ok=await setDevice(kind,preferred[kind]);
    if(ok)needsApply.delete(kind);
    return ok;
  }
  let lastDeviceIssue=false;
  const remoteAudio=()=>Array.from(remote.values()).filter(x=>x.track.kind===Track.Kind.Audio);
  async function routeAudioElement(element:HTMLMediaElement,id:string){
    // Don't play through the wrong speaker if the selected output is no
    // longer available. Route and verify before enabling incoming sound.
    const output=element as HTMLMediaElement&{setSinkId?:(id:string)=>Promise<void>;sinkId?:string};
    element.muted=true;
    if(output.setSinkId){
      await output.setSinkId(id);
      if(output.sinkId!==id)throw Error('Audio output not confirmed');
    }else if(id)throw Error('Audio output unavailable');
    if(closed||preferred.audiooutput!==id||!remoteAudio().some(x=>x.element===element))return false;
    element.muted=false;return true;
  }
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
  let micSdkTrack:LocalTrack|null=null;
  let micGeneration=0;
  let micDeviceId:string|undefined;
  function reportMic(){
    if(!options.onLocalMicrophone)return;
    const mic=closed||phase!=='connected'?undefined:room.localParticipant.getTrackPublication?.(Track.Source.Microphone);
    const sdkTrack=mic?.track??null;
    if(sdkTrack!==micSdkTrack){
      micSdkTrack?.off?.(TrackEvent.Restarted,reportMic);
      sdkTrack?.on?.(TrackEvent.Restarted,reportMic);
      micSdkTrack=sdkTrack;
    }
    const track=sdkTrack?.mediaStreamTrack??null;
    const id=hardwareDeviceId(track);
    if(track!==micTrack){
      micTrack?.removeEventListener('ended',reportMic);
      track?.addEventListener('ended',reportMic);
      micTrack=track;
      micGeneration++;
    }else if(micDeviceId!==id)micGeneration++;
    micDeviceId=id;
    const requiresExactDevice=isConcrete(preferred.audioinput);
    const unmuted=!!mic?.trackSid&&track?.readyState==='live'&&!mic?.isMuted&&room.localParticipant.isMicrophoneEnabled===true;
    const mismatch=unmuted&&requiresExactDevice&&id!==preferred.audioinput;
    if(mismatch&&!lastDeviceIssue)options.onDeviceIssue?.('audioinput');
    lastDeviceIssue=mismatch;
    options.onLocalMicrophone({connected:!closed&&phase==='connected',published:!!mic?.trackSid&&track?.readyState==='live',
      // If the browser silently falls back, stop private capture instead of
      // reopening an unrelated microphone. Device IDs remain in this closure.
      unmuted:unmuted&&!mismatch,generation:micGeneration,deviceId:mismatch?undefined:id,requiresExactDevice});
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
  function deviceInventoryChanged(){
    // If the browser withholds a concrete microphone ID, a hardware change
    // during a live call cannot prove continued input identity. Retire it
    // until the existing notice/connection authority is refreshed.
    if(micTrack&&!micDeviceId)micGeneration++;
    roster();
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
      if(track.kind===Track.Kind.Audio&&preferred.audiooutput)element.muted=true;
      if(track.kind===Track.Kind.Video){
        element.setAttribute('playsinline','');
        element.setAttribute('data-meet-source',track.source===Track.Source.ScreenShare?'presentation':'camera');
        element.setAttribute('aria-label',track.source===Track.Source.ScreenShare?'Shared screen':'Participant camera');
      }
      let tile:HTMLElement|undefined,label:HTMLElement|undefined,status:HTMLElement|undefined,handBadge:HTMLElement|undefined;
      if(track.source===Track.Source.Camera&&options.onParticipants){
        tile=mount.ownerDocument.createElement('div');
        tile.dataset.meetTile='camera';
        label=mount.ownerDocument.createElement('span');
        label.textContent=personName(participant);
        label.dataset.meetName = '';
        status=mount.ownerDocument.createElement('span');
        status.dataset.meetMic = '';
        handBadge=mount.ownerDocument.createElement('span');
        handBadge.dataset.meetHand='';handBadge.hidden=true;handBadge.title='Hand raised';
        const handIcon=mount.ownerDocument.createElement('span');handIcon.textContent='✋';handIcon.setAttribute('aria-hidden','true');
        const handText=mount.ownerDocument.createElement('span');handText.textContent='Hand raised';
        handBadge.append(handIcon,handText);
        tile.append(element,label,status,handBadge);
      }
      remote.set(track,{track,participant,element,tile,label,status,handBadge});
      mount.appendChild(tile??element);
      if(track.kind===Track.Kind.Audio&&preferred.audiooutput){
        const target=element,id=preferred.audiooutput;
        void routeAudioElement(target,id).catch(()=>{if(!closed&&preferred.audiooutput===id)options.onDeviceIssue?.('audiooutput');});
      }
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
    .on(RoomEvent.TrackUnmuted,roster)
    .on(RoomEvent.ActiveDeviceChanged,roster)
    .on(RoomEvent.MediaDevicesChanged,deviceInventoryChanged);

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
      .off(RoomEvent.TrackUnmuted,roster)
      .off(RoomEvent.ActiveDeviceChanged,roster)
      .off(RoomEvent.MediaDevicesChanged,deviceInventoryChanged);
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
    async selectDevice(kind:MeetDeviceKind,id:string){
      if(closed||phase!=='connected'||pending||!validMeetDeviceId(id)||!['audioinput','videoinput','audiooutput'].includes(kind))return false;
      const local=room.localParticipant;
      if(kind==='videoinput'&&(processedCamera||effectAbort))return false;
      if(kind!=='audiooutput'){
        const on=kind==='audioinput'?local.isMicrophoneEnabled:local.isCameraEnabled;
        if(!on){
          // Choosing a device while off must not open the hardware. Apply the
          // choice only on the next explicit camera-on/unmute action.
          preferred[kind]=id;needsApply.add(kind);return true;
        }
      }
      pending=true;
      const previous=preferred[kind];preferred[kind]=id;
      if(kind==='audioinput'){
        // A guest may learn that a remote transcription just started while
        // switching. Stop the old private input before asking the SDK to
        // change the active device. A new grant/notice epoch is still required.
        micGeneration++;
        options.onLocalMicrophone?.({connected:true,published:false,unmuted:false,generation:micGeneration,requiresExactDevice:isConcrete(id)});
      }
      try{
        if(kind==='audiooutput')for(const row of remoteAudio())row.element.muted=true;
        if(!await setDevice(kind,id)||closed||(kind!=='audiooutput'&&!confirmed(kind)))throw Error('Selected device unavailable');
        if(kind==='audiooutput'&&!(await Promise.all(remoteAudio().map(row=>routeAudioElement(row.element,id)))).every(Boolean))throw Error('Selected output unavailable');
        needsApply.delete(kind);roster();return true;
      }catch{
        preferred[kind]=previous;
        // Fail safe: never present the wrong active input as the selected
        // one; explicitly mute/off on failure and leave the rest of the call.
        if(kind==='audioinput')await local.setMicrophoneEnabled(false).catch(()=>{});
        if(kind==='videoinput'){await local.setCameraEnabled(false).catch(()=>{});clearSelf();}
        if(kind!=='audiooutput')needsApply.add(kind);
        else{for(const row of remoteAudio())row.element.muted=true;options.onDeviceIssue?.('audiooutput');}
        roster();return false;
      }finally{pending=false;}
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
        if(source==='microphone'){
          if(enabled&&!await applySelectedInput('audioinput'))return false;
          await local.setMicrophoneEnabled(enabled,enabled&&isConcrete(preferred.audioinput)?{deviceId:{exact:preferred.audioinput}}:undefined);
          if(enabled&&!confirmed('audioinput')){await local.setMicrophoneEnabled(false);roster();return false;}
        }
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
            if(enabled&&!await applySelectedInput('videoinput'))return false;
            const publication=await local.setCameraEnabled(enabled,enabled&&isConcrete(preferred.videoinput)?{deviceId:{exact:preferred.videoinput}}:undefined);
            if(enabled&&!confirmed('videoinput')){await local.setCameraEnabled(false);clearSelf();roster();return false;}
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
