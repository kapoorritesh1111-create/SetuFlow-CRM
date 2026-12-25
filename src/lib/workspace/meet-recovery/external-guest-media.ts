'use client';

import type {Room} from 'livekit-client';
import type {CallMicrophone} from './organizer-transcript-capture';
import type {MeetActivity} from './room-activity';
import {canSelectMeetSpeaker,canUseNativeMeetBlur,hasNativeMeetBlur,openMeetDevicePreview,defaultMeetDevices,validMeetDeviceId,type CallSource,type MeetDeviceKind,type MeetCameraPreference} from './call-controls';
import {createLiveKitTransport,parseLiveKitConnection,type JoinFailure,type MeetPerson,type MediaPhase} from './livekit-transport';

// Shared by the organizer and the standalone accountless guest page. The
// existing Workspace room transport owns media and browser audio state.
export function externalGuestMedia({
  providerOrigin,endsAt,mounts,roomForTest,onJoinFailure,onParticipants,onLocalMicrophone,onActivity,onDeviceIssue,onConnectionPhase,
}:{
  providerOrigin:string;endsAt:number;
  mounts:()=>{audioMount:HTMLElement;videoMount:HTMLElement;selfMount?:HTMLElement}|null;
  roomForTest?:()=>Room;
  onJoinFailure?:(reason:JoinFailure)=>void;
  onLocalMicrophone?:(mic:CallMicrophone)=>void;
  onParticipants?:(people:MeetPerson[])=>void;
  onActivity?:(activity:MeetActivity)=>void;
  onDeviceIssue?:(kind:MeetDeviceKind)=>void;
  onConnectionPhase?:(phase:MediaPhase)=>void;
}){
  let current:ReturnType<typeof createLiveKitTransport>|null=null;
  let blocked=false,chosenEffect:MeetCameraPreference='none',effectReady=true;
  let disconnectCurrent:(()=>void)|null=null;
  const selected=defaultMeetDevices();
  const listeners=new Set<(value:boolean)=>void>();
  const audio=(value:boolean)=>{
    blocked=value;
    for(const notify of listeners)notify(value);
  };
  return {
    subscribeAudioBlocked(listener:(value:boolean)=>void){
      listeners.add(listener);listener(blocked);
      return ()=>{listeners.delete(listener);};
    },
    // Do not await anything before invoking from the user's "Enable sound"
    // click: Safari may otherwise lose the user gesture before startAudio.
    enableSound(){
      return current?.startAudio()??Promise.reject(Error('No active meeting'));
    },
    async selectDevice(kind:MeetDeviceKind,id:string){
      if(!validMeetDeviceId(id)||!['audioinput','videoinput','audiooutput'].includes(kind)||kind==='audiooutput'&&!!id&&!canSelectMeetSpeaker())return false;
      if(current&&!await current.selectDevice(kind,id))return false;
      selected[kind]=id;return true;
    },
    async setCameraEffect(mode:MeetCameraPreference){
      if(!['none','blur'].includes(mode)||mode==='blur'&&!canUseNativeMeetBlur())return false;
      if(current&&!await current.setCameraEffect(mode))return false;
      chosenEffect=mode;effectReady=true;return true;
    },
    disconnect(){disconnectCurrent?.();},
    setSource(source:CallSource,enabled:boolean){
      // An explicit mic, camera or share action is the only way to publish.
      return source==='camera'&&enabled&&!effectReady?Promise.resolve(false):current?.setSource(source,enabled)??Promise.resolve(false);
    },
    sendActivity(payload:Parameters<ReturnType<typeof createLiveKitTransport>['sendActivity']>[0]){
      return current?.sendActivity(payload)??Promise.resolve(false);
    },
    async join(url:string,token:string){
      if(current||!Number.isSafeInteger(endsAt)||Date.now()>=endsAt||
        !parseLiveKitConnection({url,token},providerOrigin))throw Error('This meeting is unavailable');
      const elements=mounts();
      if(!elements)throw Error('Meeting media is not ready');
      let timer:ReturnType<typeof setTimeout>|undefined;
      const transport=createLiveKitTransport({...elements,trustedOrigin:providerOrigin,endsAt,
        getConnection:async()=>({url,token}),onAudioBlocked:audio,onJoinFailure,onParticipants,onLocalMicrophone,onActivity,onDeviceIssue,preferredDevices:selected,
        onPhase:phase=>{if(phase==='disconnected')audio(false);onConnectionPhase?.(phase);},
        ...(canUseNativeMeetBlur()?{prepareCameraEffect:async(mode,{signal,onLost})=>{
          if(mode!=='blur'||signal.aborted)throw Error('Effect unavailable');
          const stream=await openMeetDevicePreview('videoinput',selected.videoinput,undefined,true),track=stream.getVideoTracks()[0];
          let stopped=false,monitor:ReturnType<typeof setInterval>|undefined;
          const stop=async()=>{if(stopped)return;stopped=true;clearInterval(monitor);signal.removeEventListener('abort',aborted);track.removeEventListener('ended',lost);stream.getTracks().forEach(t=>t.stop());};
          const aborted=()=>{void stop();};
          const lost=()=>{void stop();onLost();onDeviceIssue?.('videoinput');};
          if(signal.aborted){await stop();throw Error('Effect interrupted');}
          signal.addEventListener('abort',aborted,{once:true});track.addEventListener('ended',lost,{once:true});
          monitor=setInterval(()=>{if(track.readyState!=='live'||!hasNativeMeetBlur(track))lost();},500);
          return {track,stop};
        }}:{}),
        ...(roomForTest?{room:roomForTest()}:{}),
      });
      current=transport;
      const leave=()=>{
        if(current!==transport)return;
        current=null;disconnectCurrent=null;clearTimeout(timer);audio(false);void transport.leave();
      };
      disconnectCurrent=leave;
      timer=setTimeout(leave,Math.min(2_147_483_647,Math.max(0,endsAt-Date.now())));
      if(!await transport.join()||current!==transport){leave();throw Error('Could not connect to the test room');}
      // A previously selected output can be routed after connecting, without
      // acquiring mic/camera or requiring another permission prompt.
      if(selected.audiooutput&&!await transport.selectDevice('audiooutput',selected.audiooutput))onDeviceIssue?.('audiooutput');
      if(current!==transport)throw Error('Could not connect to the test room');
      effectReady=chosenEffect==='none'||await transport.setCameraEffect(chosenEffect);
      if(!effectReady){
        // Do not silently publish an untreated camera after a blur choice.
        // Keep the established room and camera off; the explicit on action
        // below is also blocked if switching the effect cannot be verified.
        onDeviceIssue?.('videoinput');
      }
      if(current!==transport)throw Error('Could not connect to the test room');
      return leave;
    },
  };
}
