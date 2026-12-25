'use client';
import {organizerTranscriptCapture,openFreshTranscriptMicrophone,type CallMicrophone,type CapturePhase} from '@/lib/workspace/meet-recovery/organizer-transcript-capture';
import {parseOrganizerLease,parseOrganizerNotice,type NoticeBinding} from '@/lib/workspace/meet-recovery/organizer-capture-shapes';
import {publishPrivateTranscriptTrack} from '@/lib/workspace/meet-recovery/transcript-private-publisher';

export function multiMeetCapturePort(endpoint:string,providerOrigin:string,observe:(phase:CapturePhase)=>void,send=fetch){
 let attemptId:string|null=null,active=false,mic:CallMicrophone={connected:false,published:false,unmuted:false,generation:0};
 const request=async(id:string,op:string,data:object={},signal?:AbortSignal)=>{
   const r=await send(endpoint,{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({operation:'transcript_input',input:{attemptId:id,op,data}}),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(4500)]):AbortSignal.timeout(4500)});
   return r.ok?await r.json():null;
 };
 const capture=organizerTranscriptCapture({
   issue:async(scope,signal)=>parseOrganizerLease(await request(scope.attemptId,'lease',scope,signal),scope,providerOrigin),
   bind:async(scope,name,sid,signal)=>{const r=await request(scope.attemptId,'bind',{...scope,publicationName:name,trackSid:sid},signal);return r?.bound===true&&Number.isSafeInteger(r.expiresAt)&&r.expiresAt>Date.now()&&r.expiresAt<=Date.now()+20000?r:null;},
   renew:async(scope,name,sid,signal)=>request(scope.attemptId,'renew',{...scope,publicationName:name,trackSid:sid},signal),
   mute:async scope=>await request(scope.attemptId,'mute',scope)===true,
   // The ordinary call's actual device was reported locally by the RTC SDK.
   // The fresh private stream is acquired only after the existing notice and
   // grant checks; a selected device is never replaced with the default.
   open:()=>openFreshTranscriptMicrophone(undefined,mic.deviceId,mic.requiresExactDevice),
   publish:(track,lease,signal)=>publishPrivateTranscriptTrack(track,lease,signal,()=>active&&mic.connected&&mic.unmuted,()=>capture.suspend()),
   observe
 });
 return {
   microphone(next:CallMicrophone){mic=next;capture.microphone(next);},
   async update(id:string|null,phase:string){
     if(phase!=='capturing'||!id){if(active){active=false;capture.finish();}attemptId=null;return;}
     if(id!==attemptId){capture.reset();attemptId=id;active=true;capture.microphone(mic);capture.enable();}
     const requested=id;
     try{const next=parseOrganizerNotice(await request(id,'status'));if(active&&attemptId===requested)capture.notice(next);}
     catch{if(active&&attemptId===requested)capture.notice(null);}
   },
   finish(){active=false;capture.finish();attemptId=null;},
   stop(){active=false;capture.reset();attemptId=null;},
 };
}
