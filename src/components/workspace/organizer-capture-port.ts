'use client';
import {organizerTranscriptCapture,openFreshTranscriptMicrophone,type CallMicrophone,type CapturePhase} from '@/lib/workspace/meet-recovery/organizer-transcript-capture';
import {parseOrganizerLease,parseOrganizerNotice,type NoticeBinding} from '@/lib/workspace/meet-recovery/organizer-capture-shapes';
import {publishPrivateTranscriptTrack} from '@/lib/workspace/meet-recovery/transcript-private-publisher';

export function organizerCapturePort(eventId:string,providerOrigin:string,observe:(phase:CapturePhase)=>void,send=fetch){
  let mic:CallMicrophone={connected:false,published:false,unmuted:false,generation:0};
  let revision=0,active=false,pending=false;
  const route='/api/workspace/meet-guest/'+eventId;
  async function request(verb:'status'|'lease'|'bind'|'mute',fields?:object,signal?:AbortSignal){
    const r=await send(route,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',
      cache:'no-store',redirect:'error',body:JSON.stringify({action:'transcript-input-'+verb,...fields}),
      signal:signal?AbortSignal.any([signal,AbortSignal.timeout(4500)]):AbortSignal.timeout(4500)});
    return r.ok&&r.headers.get('content-type')?.includes('application/json')?await r.json():null;
  }
  const capture=organizerTranscriptCapture({
    async issue(scope,signal){return parseOrganizerLease(await request('lease',scope,signal),scope,providerOrigin);},
    async bind(scope:NoticeBinding,publicationName,trackSid,signal){
      const result=await request('bind',{...scope,publicationName,trackSid},signal);
      if(result?.bound!==true||!Number.isSafeInteger(result.expiresAt)||result.expiresAt<=Date.now()||
         result.expiresAt>Date.now()+90000)return null;
      return {bound:true,expiresAt:result.expiresAt};
    },
    async mute(scope){return await request('mute',scope)===true;},
    open:openFreshTranscriptMicrophone,
    publish:(track,lease,signal)=>publishPrivateTranscriptTrack(track,lease,signal,
      ()=>active&&mic.connected&&mic.unmuted,()=>capture.suspend()),
    observe,
  });
  const stop=()=>{active=false;revision++;capture.reset();};
  return {
    microphone(next:CallMicrophone){mic=next;capture.microphone(next);if(!next.connected)stop();},
    async update(phase:string|undefined){
      if(phase!=='capturing'||!mic.connected){stop();return;}
      if(!active){active=true;capture.microphone(mic);capture.enable();}
      if(pending)return;
      pending=true;
      const current=revision;
      try{
        const next=parseOrganizerNotice(await request('status'));
        if(active&&revision===current)capture.notice(next);
      }catch{if(active&&revision===current)capture.notice(null);}
      finally{pending=false;}
    },
    stop,
    finish(){active=false;revision++;capture.finish();},
  };
}
