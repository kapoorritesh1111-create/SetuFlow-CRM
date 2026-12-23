'use client';

import {useEffect,useMemo,useRef,useState,type ComponentProps} from 'react';
import {ExternalMeetingOrganizer} from './external-meeting-organizer';
import type {MeetPerson} from '@/lib/workspace/meet-recovery/livekit-transport';
import {organizerCapturePort} from './organizer-capture-port';
import {createOrganizerTranscriptPort} from './organizer-transcript-port';
import {externalGuestMedia} from '@/lib/workspace/meet-recovery/external-guest-media';

const button='min-h-11 rounded-ctl border border-line bg-surface-1 px-3 py-2 text-sm font-semibold disabled:opacity-50';

export function ExternalMeetingOrganizerMount(props:{
  eventId:string;guestOrigin:string;providerOrigin:string;expiresAt:number;
  transcription?:ComponentProps<typeof ExternalMeetingOrganizer>['transcription'];
  transcriptPilot?:boolean;
}){
  const audio=useRef<HTMLElement|null>(null),video=useRef<HTMLElement|null>(null),self=useRef<HTMLElement|null>(null);
  const cameraPreview=useRef<HTMLVideoElement|null>(null),localPreview=useRef<MediaStream|null>(null);
  const previewEpoch=useRef(0);
  const [previewOn,setPreviewOn]=useState(false),[previewBusy,setPreviewBusy]=useState(false);
  const [connected,setConnected]=useState(false),[busy,setBusy]=useState(false);
  const [blocked,setBlocked]=useState(false),[mic,setMic]=useState(false),[camera,setCamera]=useState(false);
  const [notice,setNotice]=useState(''),[people,setPeople]=useState<MeetPerson[]>([]);
  useEffect(()=>()=>{previewEpoch.current++;localPreview.current?.getTracks().forEach(t=>t.stop());localPreview.current=null;},[]);
  function stopPreview(){
    previewEpoch.current++;
    localPreview.current?.getTracks().forEach(t=>t.stop());localPreview.current=null;
    if(cameraPreview.current)cameraPreview.current.srcObject=null;
    setPreviewOn(false);setPreviewBusy(false);
  }
  async function togglePreview(){
    if(previewOn){stopPreview();return;}
    const attempt=++previewEpoch.current;
    setPreviewBusy(true);setNotice('');
    try{
      const stream=await navigator.mediaDevices.getUserMedia({video:true,audio:false});
      if(previewEpoch.current!==attempt||!cameraPreview.current){stream.getTracks().forEach(t=>t.stop());return;}
      localPreview.current=stream;cameraPreview.current.srcObject=stream;
      setPreviewOn(true);
    }catch{if(previewEpoch.current===attempt)setNotice('Camera preview is unavailable. You can still start with your camera off.');}
    finally{if(previewEpoch.current===attempt)setPreviewBusy(false);}
  }
  const [hostInput,setHostInput]=useState<'idle'|'starting'|'included'|'unavailable'>('idle');
  const capture=useMemo(()=>props.transcriptPilot?organizerCapturePort(props.eventId,props.providerOrigin,setHostInput):null,
    [props.transcriptPilot,props.eventId,props.providerOrigin]);
  useEffect(()=>()=>capture?.stop(),[capture]);
  const transport=useMemo(()=>externalGuestMedia({providerOrigin:props.providerOrigin,endsAt:props.expiresAt,onParticipants:setPeople,onLocalMicrophone:capture?.microphone,
    onJoinFailure:reason=>setNotice(reason==='media-timeout'?'The audio and video connection timed out.':
      reason==='signaling-unreachable'?'This browser couldn’t reach the meeting service.':
      reason==='provider-rejected'?'The meeting service didn’t accept this join pass.':
      reason==='access-unavailable'?'This browser couldn’t confirm access to the meeting.':
      'The audio and video connection failed.'),
    mounts:()=>audio.current&&video.current?{audioMount:audio.current,videoMount:video.current,selfMount:self.current??undefined}:null}),
    [props.providerOrigin,props.expiresAt,capture]);
  const media=useMemo(()=>({async join(url:string,token:string){
    // Never publish the preview. Stop its local tracks before opening the call.
    stopPreview();setNotice('');
    const leave=await transport.join(url,token);
    const off=transport.subscribeAudioBlocked(setBlocked);
    setConnected(true);
    return ()=>{off();leave();setBlocked(false);setConnected(false);setMic(false);setCamera(false);setPeople([]);};
  }}),[transport]);
  async function toggle(source:'microphone'|'camera',enabled:boolean){
    if(!connected||busy)return;
    setBusy(true);setNotice('');
    try{
      if(!await transport.setSource(source,enabled))throw Error('Device unavailable');
      (source==='microphone'?setMic:setCamera)(enabled);
    }catch{setNotice('Couldn’t change your '+source+'. Check your browser permissions.');}
    finally{setBusy(false);}
  }
  const preview=<div className="space-y-2">
    <div className="flex aspect-video items-center justify-center overflow-hidden rounded-ctl bg-slate-950 text-white">
      <video hidden={!previewOn} ref={cameraPreview} autoPlay playsInline muted className="h-full w-full object-cover"/>
      {!previewOn&&<span>Your camera is off</span>}
    </div>
    <button type="button" className={button} disabled={previewBusy} onClick={()=>void togglePreview()}>
      {previewOn?'Turn off camera preview':'Preview camera'}
    </button>
  </div>;
  const local=people.find(p=>p.local);
  const remote=people.filter(p=>!p.local);
  const tiles='relative isolate flex min-h-36 min-w-0 flex-col items-center justify-center overflow-hidden rounded-card bg-slate-900 text-center text-white';
  const stage=<div className="rounded-panel bg-slate-950 p-2 text-white sm:p-3">
    <section ref={audio} aria-label="Meeting audio"/>
    <div className={remote.length?'grid gap-2 min-[520px]:grid-cols-2':'mx-auto grid max-w-2xl'}>
      <div className={tiles+' aspect-video max-h-[52svh]'}>
        <section ref={self} aria-label="Your camera" className="absolute inset-0 [&>video]:h-full [&>video]:w-full [&>video]:object-cover"/>
        {!local?.camera&&<div className="pointer-events-none relative flex flex-col items-center gap-2">
          <span aria-hidden="true" className="grid h-12 w-12 place-items-center rounded-full bg-slate-700 text-lg font-semibold">{(local?.name||'You').trim().charAt(0).toUpperCase()}</span>
          <span className="text-xs text-slate-200">Camera off</span>
        </div>}
        <span className="absolute bottom-2 left-2 max-w-[90%] truncate rounded-ctl bg-slate-950/85 px-2 py-1 text-sm font-medium">
          {local?.name&&local.name!=='You'?local.name+' (you)':'You'} · Host
        </span>
        {local?.speaking&&<span className="absolute right-2 top-2 rounded-ctl bg-slate-950/85 px-2 py-1 text-xs">Speaking</span>}
      </div>
      <div hidden={!remote.length} className="min-w-0">
        <section ref={video} aria-label="Guest video" className="[&>[data-meet-tile]]:relative [&>[data-meet-tile]]:aspect-video [&>[data-meet-tile]]:overflow-hidden [&>[data-meet-tile]]:rounded-card [&_video]:h-full [&_video]:w-full [&_video]:object-cover [&_[data-meet-name]]:absolute [&_[data-meet-name]]:bottom-2 [&_[data-meet-name]]:left-2 [&_[data-meet-name]]:max-w-[90%] [&_[data-meet-name]]:truncate [&_[data-meet-name]]:rounded-ctl [&_[data-meet-name]]:bg-slate-950/85 [&_[data-meet-name]]:px-2 [&_[data-meet-name]]:py-1 [&_[data-meet-mic]]:absolute [&_[data-meet-mic]]:right-2 [&_[data-meet-mic]]:top-2 [&_[data-meet-mic]]:rounded-ctl [&_[data-meet-mic]]:bg-slate-950/85 [&_[data-meet-mic]]:px-2 [&_[data-meet-mic]]:py-1 [&_[data-meet-mic]]:text-xs"/>
        {remote.filter(person=>!person.camera).map(person=><div key={person.id} className={tiles+' aspect-video'}>
          <span aria-hidden="true" className="grid h-12 w-12 place-items-center rounded-full bg-slate-700 text-lg font-semibold">{person.name.charAt(0).toUpperCase()}</span>
          <span className="absolute bottom-2 left-2 max-w-[90%] truncate rounded-ctl bg-slate-950/85 px-2 py-1 text-sm font-medium">{person.name}</span>
          <span className="mt-2 text-xs text-slate-200">{person.speaking?'Speaking':'Camera off'}</span>
        </div>)}
      </div>
    </div>
  </div>;
  const controls=connected&&<>
    <button type="button" className={button} aria-pressed={mic} disabled={busy} onClick={()=>void toggle('microphone',!mic)}>
      {mic?'Mute microphone':'Unmute microphone'}
    </button>
    <button type="button" className={button} aria-pressed={camera} disabled={busy} onClick={()=>void toggle('camera',!camera)}>
      {camera?'Turn camera off':'Turn camera on'}
    </button>
    {blocked&&<button type="button" className={button} onClick={()=>void transport.enableSound().catch(()=>setNotice('Sound is still blocked. Try Enable sound again.'))}>Enable sound</button>}
  </>;
  const transcriptPort=useMemo(()=>{
    if(props.transcription)return props.transcription;
    if(!capture)return undefined;
    const port=createOrganizerTranscriptPort(props.eventId);
    if(!port)return undefined;
    let locallyStopped=false;
    return {...port,async read(){
      const state=await port.read();if(!locallyStopped)void capture.update(state?.phase);return state;
    },async start(){
      const state=await port.start();
      if(state?.phase==='capturing'){locallyStopped=false;void capture.update(state.phase);}
      return state;
    },stop(){locallyStopped=true;capture.finish();return port.stop();}};
  },[props.eventId,capture,props.transcription]);
  return <><ExternalMeetingOrganizer {...props} transcription={transcriptPort} media={media} preview={preview} stage={stage} controls={controls} people={people}/>
    {hostInput==='unavailable'&&connected&&<p role="status" className="mx-auto max-w-5xl px-4 text-sm text-content-secondary">Your microphone is not reaching transcription. The meeting audio can still work.</p>}
    {notice&&<p role="status" className="mx-auto max-w-5xl px-4 text-sm text-content-secondary">{notice}</p>}</>;
}
