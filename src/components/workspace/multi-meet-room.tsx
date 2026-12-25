'use client';
import {useEffect,useMemo,useRef,useState} from 'react';
import {externalGuestMedia} from '@/lib/workspace/meet-recovery/external-guest-media';
import type {MeetPerson} from '@/lib/workspace/meet-recovery/livekit-transport';
import {emptyMeetActivity,messageLimit} from '@/lib/workspace/meet-recovery/room-activity';
import {meetingReactions,type MeetingReaction} from '@/lib/workspace/meet-recovery/meeting-interactions';
import {multiMeetCapturePort} from './multi-meet-capture-port';
const emoji:Record<MeetingReaction,string>={'thumbs-up':'👍',heart:'❤️',clap:'👏',celebrate:'🎉',laugh:'😂'};
const btn='rounded-lg border border-line bg-surface-1 px-4 py-3 text-sm font-semibold text-content-primary disabled:opacity-50';
type Scope={eventId:string;role:'host'|'guest';providerOrigin:string;endsAt:number;name?:string;title?:string;transcriptionEnabled:boolean};
type LobbyGuest={guestId:string;name:string|null;phase:string};
type Status={phase:string;guestId?:string;attemptId?:string|null;noticeRequired?:boolean;noticeConnectionEpoch?:string|null;transcriptPhase?:string;guests?:LobbyGuest[]};
export function MultiMeetRoom({eventId,role,providerOrigin,endsAt,name:initialName,title,transcriptionEnabled}:Scope){
 const path=role==='host'?'/api/workspace/meet-rooms/'+eventId:'/api/meet/'+eventId;
 const [name,setName]=useState(initialName??''),[status,setStatus]=useState<Status|null>(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[joined,setJoined]=useState(false),[ended,setEnded]=useState(false);
 const [attempt,setAttempt]=useState<string|null>(null),[capturePhase,setCapturePhase]=useState('off'),[inputPhase,setInputPhase]=useState('idle');
 const [mic,setMic]=useState(false),[camera,setCamera]=useState(false),[sharing,setSharing]=useState(false),[blocked,setBlocked]=useState(false),[people,setPeople]=useState<MeetPerson[]>([]);
 const [activity,setActivity]=useState(emptyMeetActivity),[chat,setChat]=useState(''),[showChat,setShowChat]=useState(false),[showPeople,setShowPeople]=useState(true);
 const localId=people.find(p=>p.local)?.id,raised=!!localId&&activity.raised.includes(localId);
 const [preview,setPreview]=useState(false);
 const transcriptNotice=useRef<HTMLElement|null>(null);
 const invitation=useRef<string|null>(null),previewRef=useRef<HTMLVideoElement|null>(null),previewStream=useRef<MediaStream|null>(null),audio=useRef<HTMLDivElement|null>(null),video=useRef<HTMLDivElement|null>(null),self=useRef<HTMLDivElement|null>(null),leave=useRef<(()=>void)|null>(null);
 const call=async(operation:string,input:object={})=>{
  const r=await fetch(path,{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation,input})});
  return r.ok?await r.json():null;
 };
 const capture=useMemo(()=>transcriptionEnabled?multiMeetCapturePort(path,providerOrigin,setInputPhase):null,[path,providerOrigin,transcriptionEnabled]);
 const transport=useMemo(()=>externalGuestMedia({providerOrigin,endsAt,mounts:()=>audio.current&&video.current?{audioMount:audio.current,videoMount:video.current,selfMount:self.current??undefined}:null,
  onParticipants:setPeople,onActivity:setActivity,onLocalMicrophone:capture?.microphone,onJoinFailure:()=>setMessage('Could not connect. Check your browser or network and try again.')}),[providerOrigin,endsAt,capture]);
 const stopPreview=()=>{previewStream.current?.getTracks().forEach(t=>t.stop());previewStream.current=null;setPreview(false);};
 async function testCamera(){try{if(preview){stopPreview();return;}const stream=await navigator.mediaDevices.getUserMedia({video:true,audio:false});previewStream.current=stream;if(previewRef.current)previewRef.current.srcObject=stream;setPreview(true);}catch{setMessage('Camera preview unavailable. You can still join with camera off.');}}
 useEffect(()=>{
  if(role==='guest'){
    const hash=window.location.hash.match(/^#invite=([A-Za-z0-9_-]{43})$/);
    invitation.current=hash?.[1]??null;
    // Scrub one-use proof immediately; only explicit Join lobby sends it.
    if(window.location.hash)window.history.replaceState(null,'',window.location.pathname);
  }else void call('open').then(setStatus).catch(()=>setMessage('Meeting unavailable.'));
  return()=>{capture?.stop();leave.current?.();previewStream.current?.getTracks().forEach(t=>t.stop());};
 // Each route creates one room instance; credentials remain in closure only.
 },[path]);
 useEffect(()=>{
  if(ended)return;
  let alive=true,running=false;
  const tick=async()=>{
   if(running)return;running=true;
   try{
    const result:Status|null=await call('status');if(!alive)return;
    if(result)setStatus(result);
    if(joined&&(!result||result.phase==='closed')){capture?.finish();leave.current?.();leave.current=null;setJoined(false);setEnded(true);return;}
    if(role==='guest'&&result){
     await capture?.update(result.attemptId??null,joined&&result.attemptId&&result.noticeConnectionEpoch&&!result.noticeRequired&&result.phase==='admitted'&&result.transcriptPhase==='capturing'?'capturing':'off');
    }else if(role==='host'&&attempt){
     const t=await call('transcript_status',{attemptId:attempt});
     if(alive&&t){setCapturePhase(t.phase);await capture?.update(attempt,t.phase);}
    }
   }catch{}finally{running=false;}
  };
  void tick();const timer=setInterval(tick,1200);
  return()=>{alive=false;clearInterval(timer);};
 },[path,role,joined,ended,attempt,capture]);
 // Once ordinary media closes, the organizer may still need to wait for
 // finalization. Poll only that exact attempt, and stop on a durable outcome.
 useEffect(()=>{
  if(role!=='host'||!ended||!attempt||!transcriptionEnabled||['saved','failed','unconfirmed'].includes(capturePhase))return;
  let alive=true,running=false;const deadline=Date.now()+3*60_000;
  const tick=async()=>{
   if(running)return;
   if(Date.now()>deadline){if(alive)setCapturePhase('unconfirmed');return;}
   running=true;
   try{const t=await call('transcript_status',{attemptId:attempt});
    if(alive&&t?.attemptId===attempt)setCapturePhase(t.phase);
   }catch{}finally{running=false;}
  };
  void tick();const timer=setInterval(tick,2500);
  return()=>{alive=false;clearInterval(timer);};
 },[path,role,ended,attempt,transcriptionEnabled,capturePhase]);
 // Report that the informational notice has been visibly rendered. This is
 // not an affirmative approval, and it never gates the host or other inputs.
 useEffect(()=>{
  if(role!=='guest'||!joined||ended||!status?.noticeRequired||status.transcriptPhase!=='capturing'||
    !status.attemptId||!status.noticeConnectionEpoch)return;
  const attemptId=status.attemptId,connectionEpoch=status.noticeConnectionEpoch;
  let alive=true,busy=false,first=0,second=0,retry:ReturnType<typeof setTimeout>|undefined;
  function schedule(){
   if(!alive||busy||document.visibilityState!=='visible')return;
   cancelAnimationFrame(first);cancelAnimationFrame(second);
   first=requestAnimationFrame(()=>{second=requestAnimationFrame(async()=>{
    if(!alive||document.visibilityState!=='visible'||!transcriptNotice.current?.getClientRects().length)return;
    busy=true;
    const next=await call('ack',{attemptId,connectionEpoch,noticeVersion:'transcription-notice-v1'}).catch(()=>null);
    busy=false;
    if(!alive)return;
    if(next?.attemptId===attemptId&&next.noticeConnectionEpoch===connectionEpoch&&next.noticeRequired===false)
      setStatus(current=>current?.attemptId===attemptId&&current.noticeConnectionEpoch===connectionEpoch?next:current);
    else retry=setTimeout(schedule,1200);
   });});
  }
  schedule();document.addEventListener('visibilitychange',schedule);
  return()=>{alive=false;cancelAnimationFrame(first);cancelAnimationFrame(second);clearTimeout(retry);document.removeEventListener('visibilitychange',schedule);};
 },[path,role,joined,ended,status?.noticeRequired,status?.transcriptPhase,status?.attemptId,status?.noticeConnectionEpoch]);
 async function redeem(){
  if(!invitation.current||!name.trim())return;
  setBusy(true);setMessage('');
  try{const r=await fetch(path,{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation:'redeem',invite:invitation.current,name:name.trim()})});
    if(!r.ok)throw Error();setStatus(await r.json());invitation.current=null;
  }catch{setMessage('Invitation could not be confirmed. Ask the host for a new link.');}finally{setBusy(false);}
 }
 async function join(){
  setBusy(true);setMessage('');stopPreview();
  try{
    const grant=await call('join',role==='host'?{name}:{});if(!grant?.token||grant.providerOrigin!==providerOrigin)throw Error();
    const disconnect=await transport.join(grant.providerOrigin,grant.token),off=transport.subscribeAudioBlocked(setBlocked);leave.current=()=>{off();disconnect();setBlocked(false);};setJoined(true);
  }catch{setMessage('Unable to join the meeting.');}finally{setBusy(false);}
 }
 async function leaveMeeting(){
  setBusy(true);
  try{
   capture?.finish();
   if(role==='host'){const r=await call('close');if(!r?.closed){setMessage('Unable to confirm room closure. Try again.');return;}if(!r.mediaClosed)setMessage('Room closed in SETU; media cleanup is pending.');}
   else await fetch(path,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation:'leave'})});
   leave.current?.();leave.current=null;setJoined(false);setEnded(true);
  }finally{setBusy(false);}
 }
 async function toggle(source:'microphone'|'camera'|'screen',value:boolean){
  try{if(!await transport.setSource(source,value))throw Error();(source==='microphone'?setMic:source==='camera'?setCamera:setSharing)(value);}
  catch{setMessage('Unable to change device. Check permissions.');}
 }
 async function interaction(payload:Parameters<typeof transport.sendActivity>[0]){
  if(!await transport.sendActivity(payload))setMessage('Could not send meeting activity. Try again.');
 }
 async function sendChat(){
  if(!chat.trim())return;
  if(await transport.sendActivity({kind:'chat',text:chat.trim()}))setChat('');
  else setMessage('Could not send the message. Try again.');
 }
 async function startTranscript(){
  const r=await call('transcript_start');if(r?.attemptId){setAttempt(r.attemptId);setCapturePhase('awaiting');}else setMessage('Transcript could not start. Your call is unaffected.');
 }
 async function stopTranscript(){
  if(!attempt)return;capture?.finish();
  const r=await call('transcript_stop',{attemptId:attempt});if(r){setCapturePhase(r.phase==='failed'?'failed':'stopping');}else setMessage('Transcript stop not confirmed; retry.');
 }
 return <main className="mx-auto max-w-6xl space-y-4 bg-surface-app p-4 text-content-primary">
  <header><h1 className="text-2xl font-semibold">{title||'SETU Meet'}</h1><p className="text-sm">{joined?people.length+' in meeting':ended?'Meeting ended':role==='host'?'Organizer':'Guest access'}</p></header>
  {message&&<p role="status" className="rounded-lg bg-surface-3 p-3 text-content-primary">{message}</p>}
  {!ended&&role==='guest'&&status?.phase==='admitted'&&status.transcriptPhase==='capturing'&&
    <section ref={transcriptNotice} className="rounded-xl border border-line bg-surface-2 p-4" role="status" aria-label="Transcription notice">
      <h2 className="font-semibold">This meeting is being transcribed</h2>
      <p className="text-sm text-content-secondary">SETU saves a text transcript. No audio or video file is saved. To keep your speech out, stay muted or leave the call.</p>
    </section>}
  {!joined&&!ended&&<section className="mx-auto max-w-xl space-y-3 rounded-xl border border-line bg-surface-1 p-4">
   <div className="aspect-video rounded-lg bg-slate-900 grid place-items-center text-white"><video ref={previewRef} autoPlay playsInline muted hidden={!preview} className="h-full w-full object-cover"/>{!preview&&<span>Camera off</span>}</div>
   <button className={btn} onClick={()=>void testCamera()}>{preview?'Turn camera preview off':'Check camera'}</button>
   {role==='guest'&&!status&&<><label className="block">Your name<input className="w-full rounded-lg border border-line bg-surface-1 p-3 text-content-primary" maxLength={64} value={name} onChange={e=>setName(e.target.value)}/></label><button className={btn} disabled={busy||!name.trim()} onClick={()=>void redeem()}>Enter waiting room</button></>}
   {role==='guest'&&status?.phase==='waiting'&&<p role="status">Waiting for the organizer to admit you.</p>}
   {(role==='host'&&status?.phase==='open'||role==='guest'&&status?.phase==='admitted')&&<button className={btn} disabled={busy} onClick={()=>void join()}>Join meeting</button>}
  </section>}
  <section hidden={!joined} className="rounded-xl bg-slate-900 text-white p-3">
   <div ref={audio}/><div className="grid gap-2 sm:grid-cols-2">
    <div className="aspect-video rounded-lg bg-slate-800 relative"><div ref={self} className="absolute inset-0 [&>video]:h-full [&>video]:w-full"/><span className="absolute bottom-2 left-2">You</span></div>
    <div ref={video} className="grid gap-2 [&>div]:relative [&>div]:aspect-video [&_video]:h-full [&_video]:w-full"/>
   </div><div aria-live="polite" className="flex flex-wrap gap-2 pt-3">{people.filter(p=>p.speaking).map(p=><span key={p.id}>{p.name} · speaking</span>)}{activity.reactions.map(r=><span key={r.id}>{r.name} {emoji[r.reaction]}</span>)}</div>
  </section>
  {joined&&<div className="flex flex-wrap gap-2">{blocked&&<button className={btn} onClick={()=>void transport.enableSound().catch(()=>setMessage('Sound is blocked; check browser settings.'))}>Enable sound</button>}<button className={btn} onClick={()=>void toggle('microphone',!mic)}>{mic?'Mute':'Unmute'}</button><button className={btn} onClick={()=>void toggle('camera',!camera)}>{camera?'Camera off':'Camera on'}</button><button className={btn} onClick={()=>void toggle('screen',!sharing)}>{sharing?'Stop sharing':'Share screen'}</button><button className="rounded-lg border border-danger-border bg-danger-solid px-4 py-3 text-sm font-semibold text-white disabled:opacity-50" disabled={busy} onClick={()=>void leaveMeeting()}>{role==='host'?'End meeting':'Leave'}</button></div>}
  {joined&&<div className="flex flex-wrap gap-2">
   <button className={btn} aria-pressed={raised} onClick={()=>void interaction({kind:'hand',raised:!raised})}>{raised?'Lower hand':'Raise hand'}</button>
   {meetingReactions.map(r=><button key={r} className={btn} aria-label={'React '+r} onClick={()=>void interaction({kind:'reaction',reaction:r})}>{emoji[r]}</button>)}
   <button className={btn} aria-expanded={showPeople} onClick={()=>setShowPeople(v=>!v)}>Participants ({people.length})</button>
   <button className={btn} aria-expanded={showChat} onClick={()=>setShowChat(v=>!v)}>Chat</button>
  </div>}
  {joined&&showPeople&&<section aria-label="Participants" className="rounded-xl border border-line bg-surface-1 p-4"><h2 className="font-semibold">Participants ({people.length})</h2><ul className="space-y-1">{people.map(p=><li key={p.id}>{p.name}{p.local?' (you)':''}{activity.raised.includes(p.id)?' · ✋ Hand raised':''}{p.speaking?' · speaking':''}</li>)}</ul></section>}
  {joined&&showChat&&<section aria-label="Meeting chat" className="rounded-xl border border-line bg-surface-1 p-4 space-y-3"><h2 className="font-semibold">Meeting chat</h2><p className="text-xs text-content-secondary">Messages are shared only in this live meeting.</p><ul className="max-h-64 overflow-y-auto space-y-2" aria-live="polite">{activity.messages.map(m=><li key={m.id}><strong>{m.name}:</strong> <span className="break-words">{m.text}</span></li>)}</ul><form className="flex gap-2" onSubmit={e=>{e.preventDefault();void sendChat();}}><input aria-label="Chat message" className="min-w-0 flex-1 rounded-lg border border-line bg-surface-1 px-3 text-content-primary" maxLength={messageLimit} value={chat} onChange={e=>setChat(e.target.value)} /><button className={btn} disabled={!chat.trim()}>Send</button></form></section>}
  {role==='host'&&!ended&&<section className="rounded-xl border border-line bg-surface-1 p-4"><h2 className="font-semibold">Waiting room and participants</h2>{status?.guests?.filter(g=>g.phase==='waiting'||g.phase==='admitted').map(g=><div key={g.guestId} className="flex justify-between items-center gap-2 py-2"><span>{g.name||'Guest'} · {g.phase}</span><button className={btn} onClick={()=>void call(g.phase==='waiting'?'admit':'revoke',{guestId:g.guestId})}>{g.phase==='waiting'?'Admit':'Remove'}</button></div>)}</section>}
  {joined&&transcriptionEnabled&&role==='host'&&<section className="rounded-xl border border-line bg-surface-1 p-4"><h2 className="font-semibold">SETU Transcribe</h2><p className="text-sm">Transcript only. No audio or video recording is saved.</p><p aria-live="polite">{capturePhase} · {inputPhase}</p>{['off','saved','failed'].includes(capturePhase)?<button className={btn} onClick={()=>void startTranscript()}>Start transcript</button>:<button disabled={capturePhase==='stopping'} className={btn} onClick={()=>void stopTranscript()}>Stop transcript</button>}</section>}
  {ended&&<section className="space-y-2 rounded-xl border border-line bg-surface-1 p-4">
   <p>Meeting ended.</p>
   {role==='host'&&attempt&&<div aria-live="polite">
     {capturePhase==='saved'?<p>Transcript saved privately in Drive → Meetings. <a className="underline" href="/mail/workspace/drive">Open Drive</a> and choose Meetings.</p>:
      capturePhase==='failed'?<p role="alert">No transcript was saved for this meeting. Check your meeting connection and try again.</p>:
      capturePhase==='unconfirmed'?<p role="status">Final save status could not be verified. Check Drive → Meetings later.</p>:
      <p>Finishing transcription. Keep this tab open to see whether saving succeeds.</p>}
   </div>}
  </section>}
 </main>;
}
