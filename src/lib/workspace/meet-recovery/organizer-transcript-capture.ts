'use client';
import type {OrganizerTranscriptNotice,NoticeBinding,TranscriptLease} from './organizer-capture-shapes';
import {sameNotice} from './organizer-capture-shapes';
import {hardwareDeviceId,validMeetDeviceId} from './call-controls';

export type CallMicrophone=Readonly<{
  connected:boolean;
  /** Provider-observed local publication and actual live MediaStreamTrack. */
  published:boolean;
  unmuted:boolean;
  /** Changes on local normal call mic replacement or transport reconnect. */
  generation:number;
  /** Local browser-only actual call device. Never included in a provider grant. */
  deviceId?:string;
  /** A concrete user selection must be verified; no default fallback. */
  requiresExactDevice?:boolean;
}>;
type Publication={sid:string;close:()=>Promise<void>};
export type CapturePhase='idle'|'starting'|'included'|'unavailable';
type CapturePorts={
  issue:(scope:NoticeBinding,signal:AbortSignal)=>Promise<TranscriptLease|null>;
  bind:(scope:NoticeBinding,name:string,sid:string,signal:AbortSignal)=>Promise<{bound:true;expiresAt?:number}|null>;
  renew?:(scope:NoticeBinding,name:string,sid:string,signal:AbortSignal)=>Promise<{expiresAt:number}|null>;
  mute:(scope:NoticeBinding)=>Promise<boolean>;
  open:()=>Promise<MediaStreamTrack>;
  publish:(track:MediaStreamTrack,lease:TranscriptLease,signal:AbortSignal)=>Promise<Publication>;
  observe:(phase:CapturePhase)=>void;
  now?:()=>number;
};
const noMic={connected:false,published:false,unmuted:false,generation:0} as const;
const key=(n:NoticeBinding)=>JSON.stringify([n.attemptId,n.connectionEpoch,n.noticeVersion]);
const fields=({attemptId,connectionEpoch,noticeVersion}:NoticeBinding)=>({attemptId,connectionEpoch,noticeVersion});

/** No native permission request before explicit authority plus the actual
 * ordinary call mic being live/unmuted. The ordinary call track is never used. */
export function organizerTranscriptCapture(ports:CapturePorts){
  const now=ports.now??Date.now;
  let notice:OrganizerTranscriptNotice|null=null,mic:CallMicrophone=noMic,wanted=false;
  let attemptedKey:string|null=null,retiredNotice:string|null=null,muting:Promise<boolean>|null=null;
  let active:{scope:NoticeBinding;controller:AbortController;track?:MediaStreamTrack;publication?:Publication;
    timer?:ReturnType<typeof setTimeout>;renewTimer?:ReturnType<typeof setTimeout>;issued:boolean}|null=null;
  let reported:CapturePhase='idle';
  const report=(phase:CapturePhase)=>{if(reported!==phase){reported=phase;ports.observe(phase);}};
  function stop(phase:CapturePhase='idle',retainForStop=false){
    const previous=active;
    active=null;
    report(phase);
    if(!previous)return;
    previous.controller.abort();
    clearTimeout(previous.timer);clearTimeout(previous.renewTimer);
    previous.track?.stop();
    if(previous.publication)void previous.publication.close().catch(()=>{});
    // Local release is synchronous and never waits for the server marker.
    // The server independently confirms the call mic. A stale lease/bind must
    // have the exact scoped epoch, cannot overwrite a new publication.
    if(previous.issued&&!retainForStop){
      const result=ports.mute(previous.scope).catch(()=>false);
      muting=result;
      void result.then(ok=>{
        if(muting!==result)return;
        if(ok){muting=null;drive();}
        // Unknown state does not automatically start another capture.
      });
    }
  }
  async function start(scope:NoticeBinding){
    const entry:NonNullable<typeof active>={scope,controller:new AbortController(),issued:false};
    active=entry;report('starting');
    const valid=()=>active===entry&&!entry.controller.signal.aborted;
    const signal=entry.controller.signal;
    const fail=()=>{if(valid())stop('unavailable');};
    try{
      // If aborted while issuing, attempt a scope-only clear; the protected
      // server independently serializes decisions and observes mute.
      entry.issued=true;
      const lease=await ports.issue(scope,signal);
      if(!valid())return;
      if(!lease||!sameNotice(lease,scope)||lease.expiresAt<=now()){fail();return;}
      entry.timer=setTimeout(fail,Math.max(0,lease.expiresAt-now()));
      const fresh=await ports.open();
      if(!valid()){fresh.stop();return;}
      entry.track=fresh;
      fresh.addEventListener('ended',fail,{once:true});
      if(fresh.kind!=='audio'||fresh.readyState!=='live'){fail();return;}
      const publication=await ports.publish(fresh,lease,signal);
      if(!valid()){await publication.close();return;}
      entry.publication=publication;
      if(!/^TR_[A-Za-z0-9]+$/.test(publication.sid)){fail();return;}
      const bound=await ports.bind(scope,lease.publicationName,publication.sid,signal);
      if(!valid())return;
      if(!bound?.bound){fail();return;}
      if(bound.expiresAt!==undefined&&Number.isSafeInteger(bound.expiresAt)&&bound.expiresAt>now()&&bound.expiresAt<=now()+90_000){
        clearTimeout(entry.timer);
        entry.timer=setTimeout(fail,bound.expiresAt-now());
      }
      if(ports.renew){
        let expires=bound.expiresAt??lease.expiresAt;
        // Renewable short-lived publication authority. Never keep using an
        // input while a heartbeat is unconfirmed; local expiry timer remains.
        const schedule=()=>{
          if(!valid())return;
          clearTimeout(entry.timer);clearTimeout(entry.renewTimer);
          entry.timer=setTimeout(fail,Math.max(0,expires-now()));
          entry.renewTimer=setTimeout(async()=>{
            try{
              const next=await ports.renew!(scope,lease.publicationName,publication.sid,signal);
              if(!valid())return;
              if(!next||!Number.isSafeInteger(next.expiresAt)||next.expiresAt<=now()||next.expiresAt>now()+20000){fail();return;}
              expires=next.expiresAt;schedule();
            }catch{fail();}
          },Math.max(1000,Math.min(8000,expires-now()-4000)));
        };schedule();
      }
      report('included');
    }catch{fail();}
  }
  function drive(){
    if(!wanted||!mic.connected||!mic.published||!mic.unmuted||!notice?.acknowledged||key(notice)===retiredNotice){
      if(active)stop();
      return;
    }
    const mark=key(notice)+'|'+mic.generation;
    if(active||muting||attemptedKey===mark)return;
    attemptedKey=mark;
    void start(fields(notice));
  }
  return {
    notice(next:OrganizerTranscriptNotice|null){
      // An absent/changed or revoked authoritative notice stops input now,
      // even while the ordinary call or a browser permission prompt continues.
      if(!sameNotice(notice,next)||notice?.acknowledged&&!next?.acknowledged){
        const epochChanged=!!next&&!sameNotice(notice,next);
        attemptedKey=null;stop();
        if(epochChanged)muting=null;
      }
      notice=next;drive();
    },
    microphone(state:CallMicrophone){
      if(mic.connected&&!state.connected||mic.generation!==0&&mic.generation!==state.generation){
        if(notice)retiredNotice=key(notice);
        attemptedKey=null;stop();
      }else if(!state.unmuted){
        attemptedKey=null;
        if(active)stop();
      }
      mic=state;drive();
    },
    enable(){wanted=true;drive();},
    suspend(){
      wanted=false;attemptedKey=null;stop();
    },
    finish(){
      // Explicit Stop: cut off the locally published track synchronously,
      // but preserve the already-authorized durable input for worker freeze.
      // Ordinary mute/disconnect/reset still writes the retirement marker.
      wanted=false;attemptedKey=null;
      if(notice)retiredNotice=key(notice);
      notice=null;stop('idle',true);
    },
    reset(){
      wanted=false;attemptedKey=null;
      if(notice)retiredNotice=key(notice);
      notice=null;mic=noMic;stop();
    },
  };
}

export async function openFreshTranscriptMicrophone(mediaDevices=globalThis.navigator?.mediaDevices,deviceId?:string,requiresExactDevice=false){
  if(!mediaDevices?.getUserMedia)throw Error('Microphone unavailable');
  const exact=validMeetDeviceId(deviceId)&&!!deviceId&&deviceId!=='default'?deviceId:undefined;
  if(requiresExactDevice&&!exact)throw Error('Selected microphone unavailable');
  const stream=await mediaDevices.getUserMedia({audio:exact?{deviceId:{exact}}:true,video:false});
  const audio=stream.getAudioTracks();
  if(audio.length!==1||audio[0].readyState!=='live'||!!exact&&hardwareDeviceId(audio[0])!==exact){
    for(const track of stream.getTracks())track.stop();
    throw Error('Microphone unavailable');
  }
  for(const track of stream.getTracks())if(track!==audio[0])track.stop();
  return audio[0];
}
