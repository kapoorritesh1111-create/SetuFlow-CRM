'use client';
import {useEffect,useMemo,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {externalGuestMedia} from '@/lib/workspace/meet-recovery/external-guest-media';
import type {MeetPerson,MediaPhase} from '@/lib/workspace/meet-recovery/livekit-transport';
import {emptyMeetActivity,messageLimit} from '@/lib/workspace/meet-recovery/room-activity';
import {meetingReactions,type MeetingReaction} from '@/lib/workspace/meet-recovery/meeting-interactions';
import {canSelectMeetSpeaker,canUseNativeMeetBlur,defaultMeetDevices,enumerateMeetDevices,meetSpeakerTest,openMeetDevicePreview,type MeetDevice,type MeetDeviceKind,type MeetCameraPreference} from '@/lib/workspace/meet-recovery/call-controls';
import {multiMeetCapturePort} from './multi-meet-capture-port';
const emoji:Record<MeetingReaction,string>={'thumbs-up':'👍',heart:'❤️',clap:'👏',celebrate:'🎉',laugh:'😂'};
const btn='meet-button';
type IconName='mic'|'mic-off'|'camera'|'camera-off'|'screen'|'phone'|'people'|'chat'|'hand'|'dots'|'share'|'tiles'|'close'|'transcribe'|'settings'|'speaker'|'clock';
const icons:Record<IconName,ReactNode>={
 mic:<><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8"/></>,
 'mic-off':<><path d="m3 3 18 18M9 5a3 3 0 0 1 6 0v6M5 10v2a7 7 0 0 0 11 5.7M19 10v2a7 7 0 0 1-.4 2.3M12 19v3m-4 0h8"/></>,
 camera:<><rect x="3" y="5" width="13" height="14" rx="2"/><path d="m16 9 5-3v12l-5-3"/></>,
 'camera-off':<><path d="m3 3 18 18M3 7v10a2 2 0 0 0 2 2h9M9 5h5a2 2 0 0 1 2 2v2l5-3v12l-4-2"/></>,
 screen:<><rect x="3" y="3" width="18" height="14" rx="2"/><path d="M8 21h8m-4-4v4m-4-11 4-4 4 4m-4-4v8"/></>,
 phone:<path d="M4 14h3l2-3a9 9 0 0 1 6 0l2 3h3a2 2 0 0 0 2-2c-1-7-19-7-20 0a2 2 0 0 0 2 2z"/>,
 people:<><circle cx="9" cy="7" r="3"/><path d="M2 20v-3a7 7 0 0 1 14 0v3m2-17a3 3 0 0 1 0 6m1 3a5 5 0 0 1 3 5v3"/></>,
 chat:<path d="M20 15a2 2 0 0 1-2 2H8l-5 3V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2zM7 8h9m-9 4h6"/>,
 hand:<path d="M8 13V6a1.5 1.5 0 0 1 3 0v5-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v6a8 8 0 0 1-15 4l-3-5a1.5 1.5 0 0 1 2.4-1.8z"/>,
 dots:<><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></>,
 share:<><path d="M12 16V3m-5 5 5-5 5 5M4 13v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6"/></>,
 tiles:<><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>,
 close:<path d="m6 6 12 12M18 6 6 18"/>,
 settings:<><circle cx="12" cy="12" r="3"/><path d="m10 2-1 3-3 1-3-1-2 3 2 2v4l-2 2 2 3 3-1 3 1 1 3h4l1-3 3-1 3 1 2-3-2-2v-4l2-2-2-3-3 1-3-1-1-3z"/></>,
 clock:<><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></>,
 speaker:<><path d="M3 9v6h4l5 4V5L7 9zM16 9a4 4 0 0 1 0 6m3-10a8 8 0 0 1 0 14"/></>,
 transcribe:<><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h10M7 16h6"/></>,
};
function Icon({name}:{name:IconName}){return <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{icons[name]}</svg>;}
const initials=(name:string)=>name.trim().split(/\s+/u).slice(0,2).map(x=>Array.from(x)[0]||'').join('').toUpperCase()||'S';
const emailPattern=/^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,189}\.[A-Za-z]{2,24}$/;
const phaseLabel:Record<string,string>={off:'Transcribe off',awaiting:'Starting transcription',reserved:'Starting transcription',submitting:'Connecting transcription',capturing:'Transcribing live',stopping:'Finishing transcript',stopped:'Saving transcript',saved:'Transcript saved',failed:'Transcription failed',unconfirmed:'Save not confirmed'};
function Control({icon,label,displayLabel,active=false,disabled=false,danger=false,expanded,onClick}:{icon:IconName;label:string;displayLabel?:string;active?:boolean;disabled?:boolean;danger?:boolean;expanded?:boolean;onClick:()=>void}){
 return <button type="button" className={'meet-control '+(danger?'meet-danger':'')} data-active={active} aria-pressed={danger||expanded!==undefined?undefined:active} aria-expanded={expanded} aria-label={label} disabled={disabled} onClick={onClick}><Icon name={icon}/><span>{displayLabel??label}</span></button>;
}
function formatCallElapsed(seconds:number){
 const pad=(part:number)=>String(part).padStart(2,'0');
 const hours=Math.floor(seconds/3600),minutes=Math.floor(seconds/60)%60,rest=seconds%60;
 return hours?pad(hours)+':'+pad(minutes)+':'+pad(rest):pad(minutes)+':'+pad(rest);
}
function CallElapsed({startedAt,stoppedAt}:{startedAt:number;stoppedAt:number|null}){
 // A monotonic, local session clock. We intentionally do not use the
 // scheduled Calendar time or the lobby's opening time as meeting start.
 const [seconds,setSeconds]=useState(0);
 useEffect(()=>{
  const update=()=>setSeconds(Math.max(0,Math.floor(((stoppedAt??performance.now())-startedAt)/1000)));
  update();if(stoppedAt!==null)return;
  const tick=setInterval(update,250);document.addEventListener('visibilitychange',update);
  return()=>{clearInterval(tick);document.removeEventListener('visibilitychange',update);};
 },[startedAt,stoppedAt]);
 return <div className="meet-elapsed" title="Elapsed time since you connected to this call"><Icon name="clock"/><span className="meet-elapsed-label">Time in call</span><span role="timer" aria-label="Time in this call" aria-live="off">{formatCallElapsed(seconds)}</span></div>;
}
type Scope={eventId:string;role:'host'|'guest';providerOrigin:string;endsAt:number;name?:string;title?:string;transcriptionEnabled:boolean};
type LobbyGuest={guestId:string;name:string|null;phase:string};
type Status={phase:string;guestId?:string;attemptId?:string|null;noticeRequired?:boolean;noticeConnectionEpoch?:string|null;transcriptPhase?:string;guests?:LobbyGuest[]};
export function MultiMeetRoom({eventId,role,providerOrigin,endsAt,name:initialName,title,transcriptionEnabled}:Scope){
 const path=role==='host'?'/api/workspace/meet-rooms/'+eventId:'/api/meet/'+eventId;
 const [name,setName]=useState(initialName??''),[status,setStatus]=useState<Status|null>(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[joined,setJoined]=useState(false),[ended,setEnded]=useState(false);
 const [joinedAt,setJoinedAt]=useState<number|null>(null),[disconnectedAt,setDisconnectedAt]=useState<number|null>(null),[mediaPhase,setMediaPhase]=useState<MediaPhase>('idle');
 const [attempt,setAttempt]=useState<string|null>(null),[capturePhase,setCapturePhase]=useState('off'),[inputPhase,setInputPhase]=useState('idle');
 const [mic,setMic]=useState(false),[camera,setCamera]=useState(false),[sharing,setSharing]=useState(false),[blocked,setBlocked]=useState(false),[people,setPeople]=useState<MeetPerson[]>([]);
 const [activity,setActivity]=useState(emptyMeetActivity),[chat,setChat]=useState('');
 const [handNotice,setHandNotice]=useState(''),[handBusy,setHandBusy]=useState(false);
 const previousHands=useRef(new Set<string>()),handNoticeTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),handInFlight=useRef(false);
 const [panel,setPanel]=useState<'people'|'chat'|'invite'|'settings'|null>(null),[more,setMore]=useState(false),[hideTiles,setHideTiles]=useState(false),[canPresent,setCanPresent]=useState(false);
 const [inviteEmail,setInviteEmail]=useState(''),[inviteMessage,setInviteMessage]=useState(''),[inviteBusy,setInviteBusy]=useState(false);
 const [privateInvite,setPrivateInvite]=useState<{url:string;expiresAt:number}|null>(null);
 const inviteInFlight=useRef(false);
 useEffect(()=>{if(ended||role!=='host')setPrivateInvite(null);},[ended,role]);
 useEffect(()=>{setPrivateInvite(null);},[eventId]);
 useEffect(()=>{if(!privateInvite)return;const timer=setTimeout(()=>setPrivateInvite(null),Math.max(0,privateInvite.expiresAt-Date.now()));return()=>clearTimeout(timer);},[privateInvite]);
 const [deviceBusy,setDeviceBusy]=useState<string|null>(null),[guestAction,setGuestAction]=useState<string|null>(null);
 const [devices,setDevices]=useState<MeetDevice[]>([]),[deviceChoices,setDeviceChoices]=useState(defaultMeetDevices),[settingBusy,setSettingBusy]=useState<MeetDeviceKind|null>(null);
 const [deviceMessage,setDeviceMessage]=useState(''),[speakerSupported,setSpeakerSupported]=useState(false);
 const [micTesting,setMicTesting]=useState(false),[micLevel,setMicLevel]=useState(0),[cameraTesting,setCameraTesting]=useState(false),[speakerTesting,setSpeakerTesting]=useState(false);
 const [transcribeBusy,setTranscribeBusy]=useState(false);
 const [joinRequested,setJoinRequested]=useState(false),[joinMic,setJoinMic]=useState(false),[joinCamera,setJoinCamera]=useState(false);
 const [guestAccessChecked,setGuestAccessChecked]=useState(false),[inviteAvailable,setInviteAvailable]=useState(false);
 const [cameraEffect,setCameraEffect]=useState<MeetCameraPreference>('none'),[blurSupported,setBlurSupported]=useState(false),[effectBusy,setEffectBusy]=useState(false);
 const joinIntent=useRef<{epoch:number;microphone:boolean;camera:boolean}|null>(null),joinEpoch=useRef(0),accessEpoch=useRef(0),joinInFlight=useRef(false),redeeming=useRef(false),disposed=useRef(false);
 const deviceChange=useRef(false),captureChange=useRef(false),cameraEpoch=useRef(0),micEpoch=useRef(0);
 const micTest=useRef<(()=>void)|null>(null),speakerTest=useRef<(()=>void)|null>(null);
 const microphoneLocked=transcribeBusy||(role==='host'?!!attempt&&!['off','saved','failed','unconfirmed'].includes(capturePhase):
   !!status?.attemptId&&!['off','saved','failed','unconfirmed'].includes(status.transcriptPhase??'awaiting'));
 const localPerson=people.find(p=>p.local);
 const presenters=people.filter(p=>p.presenting);
 const waiting=role==='host'?(status?.guests?.filter(g=>g.phase==='waiting')??[]):[];
 const admitted=role==='host'?(status?.guests?.filter(g=>g.phase==='admitted')??[]):[];
 const ownName=localPerson?.name||name||'You';
 const presentation=presenters.length>0||sharing;
 const presentationCount=Math.max(1,Math.min(5,presenters.length+(sharing&&!localPerson?.presenting?1:0)));
 const phaseText=phaseLabel[capturePhase]??'Checking transcription';
 function togglePanel(next:'people'|'chat'|'invite'|'settings'){setPanel(current=>current===next?null:next);setMore(false);}
 function closePanel(){setPanel(null);}
 useEffect(()=>{setCanPresent(typeof navigator.mediaDevices?.getDisplayMedia==='function');setBlurSupported(canUseNativeMeetBlur());},[]);

 const localId=localPerson?.id,raised=!!localId&&activity.raised.includes(localId);
 const raisedPeople=people.filter(p=>activity.raised.includes(p.id));
 useEffect(()=>{
  if(!joined){previousHands.current.clear();clearTimeout(handNoticeTimer.current);setHandNotice('');return;}
  const valid=people.filter(p=>activity.raised.includes(p.id)),current=new Set(valid.map(p=>p.id));
  const fresh=valid.filter(p=>!previousHands.current.has(p.id));previousHands.current=current;
  if(!current.size){clearTimeout(handNoticeTimer.current);setHandNotice('');return;}
  if(!fresh.length)return;
  clearTimeout(handNoticeTimer.current);
  const names=fresh.map(p=>p.local?'You':p.name);
  setHandNotice(names.join(', ')+(fresh.length===1?' raised a hand':' raised their hands'));
  handNoticeTimer.current=setTimeout(()=>setHandNotice(''),3400);
 },[joined,people,activity.raised]);
 useEffect(()=>()=>clearTimeout(handNoticeTimer.current),[]);
 const [preview,setPreview]=useState(false);
 const transcriptNotice=useRef<HTMLElement|null>(null);
 const invitation=useRef<string|null>(null),invitationScope=useRef(path),previewRef=useRef<HTMLVideoElement|null>(null),previewStream=useRef<MediaStream|null>(null),audio=useRef<HTMLDivElement|null>(null),video=useRef<HTMLDivElement|null>(null),self=useRef<HTMLDivElement|null>(null),leave=useRef<(()=>void)|null>(null);
 const call=async(operation:string,input:object={})=>{
  const r=await fetch(path,{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation,input})});
  return r.ok?await r.json():null;
 };
 const capture=useMemo(()=>transcriptionEnabled?multiMeetCapturePort(path,providerOrigin,setInputPhase):null,[path,providerOrigin,transcriptionEnabled]);
 const transport=useMemo(()=>externalGuestMedia({providerOrigin,endsAt,mounts:()=>audio.current&&video.current?{audioMount:audio.current,videoMount:video.current,selfMount:self.current??undefined}:null,
  onParticipants:updated=>{setPeople(updated);const local=updated.find(p=>p.local);
   if(local){if(typeof local.microphone==='boolean')setMic(local.microphone);if(typeof local.camera==='boolean')setCamera(local.camera);if(typeof local.presenting==='boolean')setSharing(local.presenting);}
  },onActivity:setActivity,onLocalMicrophone:capture?.microphone,onConnectionPhase:phase=>{
   setMediaPhase(phase);
   if(phase==='disconnected')setDisconnectedAt(previous=>previous??performance.now());
   else if(phase==='connecting'||phase==='connected')setDisconnectedAt(null);
  },onDeviceIssue:kind=>{
   const note=kind==='audioinput'?'Selected microphone could not be verified. Your transcript will not use an unverified input.':kind==='audiooutput'?'Selected speaker could not be applied. Incoming sound may be paused until you choose an available output.':'Selected camera could not be applied.';
   setDeviceMessage(note);setMessage(note);
  },onJoinFailure:()=>setMessage('Could not connect. Check your browser or network and try again.')}),[providerOrigin,endsAt,capture]);
 const stopPreview=()=>{cameraEpoch.current++;previewStream.current?.getTracks().forEach(t=>t.stop());previewStream.current=null;if(previewRef.current)previewRef.current.srcObject=null;setPreview(false);setCameraTesting(false);};
 const stopMicTest=()=>{micEpoch.current++;micTest.current?.();micTest.current=null;setMicTesting(false);setMicLevel(0);};
 const stopSpeakerTest=()=>{speakerTest.current?.();speakerTest.current=null;setSpeakerTesting(false);};
 async function refreshDevices(){
  try{setDevices(await enumerateMeetDevices());setSpeakerSupported(canSelectMeetSpeaker());setBlurSupported(canUseNativeMeetBlur());}
  catch{setDeviceMessage('Device list is unavailable. Check browser permissions and use system defaults.');}
 }
 useEffect(()=>{
  if(joined&&panel!=='settings'){stopMicTest();stopSpeakerTest();return;}
  void refreshDevices();
  const media=navigator.mediaDevices,changed=()=>void refreshDevices();
  media?.addEventListener?.('devicechange',changed);
  return()=>media?.removeEventListener?.('devicechange',changed);
 },[panel,joined]);
 useEffect(()=>{if(microphoneLocked||mic)stopMicTest();},[microphoneLocked,mic]);
 useEffect(()=>{if(ended){stopPreview();stopMicTest();stopSpeakerTest();}},[ended]);
 async function openCameraPreview(effect=cameraEffect){
  if(joined||ended||joinIntent.current)return false;
  stopPreview();const version=++cameraEpoch.current;setCameraTesting(true);setMessage('');
  try{
   const stream=await openMeetDevicePreview('videoinput',deviceChoices.videoinput,undefined,effect==='blur');
   if(version!==cameraEpoch.current){stream.getTracks().forEach(t=>t.stop());return false;}
   previewStream.current=stream;if(previewRef.current)previewRef.current.srcObject=stream;setPreview(true);
   void refreshDevices();return true;
  }catch{if(version===cameraEpoch.current)setMessage(effect==='blur'?'Background blur could not be verified on this camera. Video stays off.':'Camera preview unavailable. Check permissions or choose an available camera.');return false;}
  finally{if(version===cameraEpoch.current)setCameraTesting(false);}
 }
 async function testCamera(){
  if(joined||ended||cameraTesting||joinIntent.current)return;
  if(preview){stopPreview();setJoinCamera(false);return;}
  await openCameraPreview();
 }
 async function toggleJoinCamera(){
  if(joinIntent.current||cameraTesting||deviceChange.current||effectBusy)return;
  if(joinCamera){setJoinCamera(false);stopPreview();return;}
  // A local test does not opt the user into publishing; only this explicit
  // prejoin toggle makes the camera eligible after admission.
  const ready=preview||await openCameraPreview();if(!disposed.current&&!joinIntent.current)setJoinCamera(ready);
 }
 async function chooseCameraEffect(mode:MeetCameraPreference){
  if(joinIntent.current||ended||effectBusy||deviceChange.current||deviceBusy||mode==='blur'&&!blurSupported)return;
  if(cameraEffect===mode)return;
  setEffectBusy(true);setDeviceMessage('');
  const wasCamera=joined?camera:joinCamera,wasPreview=preview;
  try{
   if(joined&&wasCamera){if(!await transport.setSource('camera',false))throw Error();setCamera(false);}
   if(!await transport.setCameraEffect(mode))throw Error();
   setCameraEffect(mode);
   if(!joined&&wasPreview){const ready=await openCameraPreview(mode);setJoinCamera(wasCamera&&ready);if(!ready)throw Error();}
   if(joined&&wasCamera){if(!await transport.setSource('camera',true))throw Error();setCamera(true);}
   setDeviceMessage(mode==='blur'?'Background blur selected. Video is only enabled when the camera confirms the effect.':'No background effect selected.');
  }catch{if(!joined){stopPreview();setJoinCamera(false);}setDeviceMessage('The camera effect could not be confirmed. Check your camera; choose No effect to use a regular camera.');}
  finally{setEffectBusy(false);}
 }
 async function testMicrophone(){
  if(ended||mic||microphoneLocked||joinIntent.current)return;
  if(micTesting){stopMicTest();return;}
  const version=++micEpoch.current;setMicTesting(true);setDeviceMessage('');
  let stream:MediaStream|null=null,context:AudioContext|null=null,timer:ReturnType<typeof setInterval>|undefined,deadline:ReturnType<typeof setTimeout>|undefined;
  const release=()=>{clearInterval(timer);clearTimeout(deadline);stream?.getTracks().forEach(t=>t.stop());stream=null;if(context){void context.close().catch(()=>{});context=null;}};
  micTest.current=release;
  try{
   stream=await openMeetDevicePreview('audioinput',deviceChoices.audioinput);
   if(version!==micEpoch.current){release();return;}
   void refreshDevices();
   const Context=window.AudioContext||(window as Window&{webkitAudioContext?:typeof AudioContext}).webkitAudioContext;
   if(!Context){setDeviceMessage('Microphone access verified. A level meter is not supported in this browser.');stopMicTest();return;}
   context=new Context();const analyser=context.createAnalyser();analyser.fftSize=256;
   // Local analyser only; deliberately no output/destination or room publish.
   context.createMediaStreamSource(stream).connect(analyser);
   if(context.state==='suspended')await context.resume();
   if(version!==micEpoch.current){release();return;}
   const data=new Uint8Array(analyser.fftSize);
   timer=setInterval(()=>{analyser.getByteTimeDomainData(data);const rms=Math.sqrt(data.reduce((a,v)=>a+(v-128)*(v-128),0)/data.length)/128;setMicLevel(Math.min(100,Math.round(rms*350)));},100);
   deadline=setTimeout(()=>{if(version===micEpoch.current){stopMicTest();setDeviceMessage('Microphone test ended. The test stream is closed.');}},8000);
  }catch{if(version===micEpoch.current){stopMicTest();setDeviceMessage('Microphone test failed. Check browser permissions or choose a connected microphone.');}else release();}
 }
 async function testSpeaker(){
  if(ended||joinIntent.current)return;
  if(speakerTesting){stopSpeakerTest();return;}
  setDeviceMessage('');setSpeakerTesting(true);
  try{const run=meetSpeakerTest(deviceChoices.audiooutput);speakerTest.current=run.stop;
   await run.play;if(speakerTest.current===run.stop){setDeviceMessage('Test sound started. If you cannot hear it, check your output device and volume.');setTimeout(()=>{if(speakerTest.current===run.stop)stopSpeakerTest();},650);}
  }catch{stopSpeakerTest();setDeviceMessage('The test sound could not play on the selected output. Check browser or system audio settings.');}
 }
 async function chooseDevice(kind:MeetDeviceKind,id:string){
  if(joinIntent.current||deviceChange.current||ended||effectBusy||kind==='audioinput'&&microphoneLocked||kind==='audiooutput'&&id&&!speakerSupported)return;
  deviceChange.current=true;setSettingBusy(kind);setDeviceMessage('');
  if(kind==='videoinput'&&!joined){stopPreview();setJoinCamera(false);}
  if(kind==='audioinput')stopMicTest();if(kind==='audiooutput')stopSpeakerTest();
  try{
   if(!await transport.selectDevice(kind,id))throw Error();
   setDeviceChoices(old=>({...old,[kind]:id}));
   const label=kind==='audioinput'?'Microphone':kind==='videoinput'?'Camera':'Speaker';
   setDeviceMessage(!joined||kind==='audioinput'&&!mic||kind==='videoinput'&&!camera?
    label+' preference set. It will be applied when used.':label+' selection applied.');
  }catch{setDeviceMessage('Could not apply that device. Check permissions and connected devices. If the input was active, turn it back on after selecting an available device.');}
  finally{deviceChange.current=false;setSettingBusy(null);}
 }
 useEffect(()=>{
  disposed.current=false;
  if(role==='guest'){
    const hash=window.location.hash.match(/^#invite=([A-Za-z0-9_-]{43})$/);
    if(invitationScope.current!==path){invitationScope.current=path;invitation.current=null;}
    // React may replay effects in development after scrubbing the URL. Retain
    // only the proof already captured for this same exact meeting path.
    if(hash)invitation.current=hash[1];setInviteAvailable(!!invitation.current);
    // Scrub one-use proof immediately; only explicit Join lobby sends it.
    if(window.location.hash)window.history.replaceState(null,'',window.location.pathname);
  }else void call('open').then(setStatus).catch(()=>setMessage('Meeting unavailable.'));
  return()=>{disposed.current=true;joinEpoch.current++;accessEpoch.current++;joinIntent.current=null;capture?.stop();leave.current?.();transport.disconnect?.();cameraEpoch.current++;micEpoch.current++;micTest.current?.();speakerTest.current?.();previewStream.current?.getTracks().forEach(t=>t.stop());};
 // Each route creates one room instance; credentials remain in closure only.
 },[path]);
 useEffect(()=>{
  if(ended)return;
  let alive=true,running=false;
  const tick=async()=>{
   if(running)return;running=true;const epoch=accessEpoch.current;
   try{
    const result:Status|null=await call('status');if(!alive||epoch!==accessEpoch.current)return;
    if(role==='guest')setGuestAccessChecked(true);
    if(result)setStatus(result);
    else if(role==='guest'&&!redeeming.current)setStatus(null);
    const lost=(!result||result.phase==='closed'||role==='guest'&&result.phase!=='admitted'&&joined);
    if(joined&&lost){clearJoinRequest();capture?.finish();leave.current?.();leave.current=null;setDisconnectedAt(previous=>previous??performance.now());setJoined(false);setEnded(true);return;}
    // A revoked or expired waiting admission must not create a late provider
    // connection. Do not confuse an initial anonymous cookie check with loss.
    if(joinIntent.current&&!redeeming.current&&!invitation.current&&(lost||role==='guest'&&!['waiting','admitted'].includes(result?.phase??''))){
     joinEpoch.current++;joinIntent.current=null;setJoinRequested(false);transport.disconnect?.();setMessage('Meeting access is no longer available. Use the original invitation or ask the organizer for a new link.');
    }
    if(role==='guest'&&result){
     await capture?.update(result.attemptId??null,joined&&result.attemptId&&result.noticeConnectionEpoch&&!result.noticeRequired&&result.phase==='admitted'&&result.transcriptPhase==='capturing'?'capturing':'off');
    }else if(role==='host'&&attempt){
     const t=await call('transcript_status',{attemptId:attempt});
     if(alive&&t){setCapturePhase(t.phase);await capture?.update(attempt,t.phase);}
    }
   }catch{if(alive&&role==='guest')setGuestAccessChecked(true);}finally{running=false;}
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
 function clearJoinRequest(){
  joinEpoch.current++;joinIntent.current=null;setJoinRequested(false);
 }
 async function requestJoin(){
  if(joinIntent.current||joinInFlight.current||redeeming.current||joined||ended||deviceChange.current||effectBusy||cameraTesting)return;
  if(role==='host'&&status?.phase!=='open')return;
  if(role==='guest'&&!['waiting','admitted'].includes(status?.phase??'')&&(!invitation.current||!name.trim()))return;
  const epoch=++joinEpoch.current;joinIntent.current={epoch,microphone:joinMic,camera:joinCamera};
  setJoinRequested(true);setMessage('');stopPreview();stopMicTest();stopSpeakerTest();
  if(role==='guest'&&!['waiting','admitted'].includes(status?.phase??'')){
   redeeming.current=true;accessEpoch.current++;setBusy(true);
   try{
    const r=await fetch(path,{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation:'redeem',invite:invitation.current,name:name.trim()})});
    if(!r.ok)throw Error();const admittedStatus=await r.json();
    if(admittedStatus?.phase!=='waiting')throw Error();
    if(disposed.current||joinIntent.current?.epoch!==epoch)return;
    accessEpoch.current++;invitation.current=null;setInviteAvailable(false);setStatus(admittedStatus);setGuestAccessChecked(true);
   }catch{if(!disposed.current&&joinIntent.current?.epoch===epoch){clearJoinRequest();setMessage('Invitation could not be confirmed. Ask the host for a new link.');}}
   finally{redeeming.current=false;if(!disposed.current)setBusy(false);}
  }
 }
 async function connectRequested(intent:NonNullable<typeof joinIntent.current>){
  if(joinInFlight.current||joinIntent.current!==intent||disposed.current)return;
  joinInFlight.current=true;setBusy(true);setMessage('');
  const valid=()=>!disposed.current&&joinIntent.current===intent&&joinEpoch.current===intent.epoch;
  let disconnect:(()=>void)|undefined;
  try{
   const grant=await call('join',role==='host'?{name}:{});
   if(!valid())return;
   if(!grant?.token||grant.providerOrigin!==providerOrigin)throw Error();
   disconnect=await transport.join(grant.providerOrigin,grant.token);
   if(!valid()){disconnect();return;}
   const off=transport.subscribeAudioBlocked(setBlocked);leave.current=()=>{off();disconnect?.();setBlocked(false);};
   setJoinedAt(performance.now());setDisconnectedAt(null);setJoined(true);
   // Explicitly selected devices only. A local preview or test never turns
   // on a meeting source. The server still grants each admitted participant
   // ordinary media separately; private capture retains its own notice lease.
   const failures:string[]=[];
   if(intent.microphone&&valid()){
    // A late guest admitted while the tab is hidden should join muted if a
    // transcript is already active. No hidden/background notice or capture.
    if(role==='guest'&&document.visibilityState!=='visible')failures.push('microphone (tab was not visible)');
    else if(await transport.setSource('microphone',true)){if(valid())setMic(true);}
    else failures.push('microphone');
   }
   if(intent.camera&&valid()){
    if(await transport.setSource('camera',true)){if(valid())setCamera(true);}
    else failures.push('camera');
   }
   if(valid()&&failures.length)setMessage('Joined successfully. Could not enable '+failures.join(' and ')+'. Check device settings; media stays off until enabled.');
  }catch{disconnect?.();if(valid())setMessage('Unable to join the meeting. Your settings are preserved; try Join meeting again.');}
  finally{joinInFlight.current=false;if(!disposed.current){if(joinIntent.current===intent)clearJoinRequest();setBusy(false);}}
 }
 // This is the sole auto-join trigger and consumes an explicit local intent.
 // A status poll, bare Calendar link or restored cookie alone never joins.
 useEffect(()=>{
  if(!joinRequested||busy||joined||ended||!joinIntent.current)return;
  if(role==='host'&&status?.phase==='open'||role==='guest'&&status?.phase==='admitted')void connectRequested(joinIntent.current);
 },[joinRequested,busy,joined,ended,role,status?.phase]);
 async function leaveMeeting(){
  setBusy(true);
  try{
   capture?.finish();
   if(role==='host'){const r=await call('close');if(!r?.closed){setMessage('Unable to confirm room closure. Try again.');return;}if(!r.mediaClosed)setMessage('Room closed in SETU; media cleanup is pending.');}
   else await fetch(path,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation:'leave'})});
   leave.current?.();leave.current=null;setDisconnectedAt(previous=>previous??performance.now());setJoined(false);setEnded(true);
  }finally{setBusy(false);}
 }
 async function toggle(source:'microphone'|'camera'|'screen',value:boolean){
  if(deviceBusy||settingBusy||busy||effectBusy)return;
  if(source==='microphone')stopMicTest();
  setDeviceBusy(source);setMessage('');
  try{if(!await transport.setSource(source,value))throw Error();(source==='microphone'?setMic:source==='camera'?setCamera:setSharing)(value);}
  catch{setMessage('Unable to change device. Check permissions.');}
  finally{setDeviceBusy(null);}
 }
 async function toggleHand(){
  if(handInFlight.current||!joined||mediaPhase==='reconnecting'||mediaPhase==='disconnected')return;
  handInFlight.current=true;setHandBusy(true);
  try{if(!await transport.sendActivity({kind:'hand',raised:!raised}))setMessage('Could not change your raised hand. Try again.');}
  catch{setMessage('Could not change your raised hand. Try again.');}
  finally{handInFlight.current=false;setHandBusy(false);}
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
  if(role!=='host'||!joined||busy||!transcriptionEnabled||captureChange.current||deviceChange.current)return;
  stopMicTest();captureChange.current=true;setTranscribeBusy(true);
  try{const r=await call('transcript_start');if(r?.attemptId){setAttempt(r.attemptId);setCapturePhase('awaiting');}else setMessage('Transcript could not start. Your call is unaffected.');}
  catch{setMessage('Transcript start could not be confirmed. Your call is unaffected.');}
  finally{captureChange.current=false;setTranscribeBusy(false);}
 }
 async function stopTranscript(){
  if(!attempt||role!=='host'||captureChange.current)return;
  captureChange.current=true;setTranscribeBusy(true);capture?.finish();
  try{const r=await call('transcript_stop',{attemptId:attempt});if(r){setCapturePhase(r.phase==='failed'?'failed':'stopping');}else setMessage('Transcript stop not confirmed; retry.');}
  catch{setMessage('Transcript stop not confirmed; retry.');}
  finally{captureChange.current=false;setTranscribeBusy(false);}
 }
 async function copyPrivateInvitation(link:string){
  try{await navigator.clipboard.writeText(link);setInviteMessage('Guest link copied. Paste it into your private chat with this attendee.');}
  catch{setInviteMessage('Copy the link from the field below and paste it into your private chat.');}
 }
 async function sendInvitation(e?:FormEvent<HTMLFormElement>,copy=false){
  e?.preventDefault();
  // The server issues exactly one private credential per new named attendee.
  // Keep it in organizer component state only; do not persist or share a host URL.
  if(role!=='host'||ended||status?.phase!=='open'||inviteInFlight.current)return;
  const email=inviteEmail.trim();
  if(!emailPattern.test(email)){setInviteMessage('Enter a valid attendee email address.');return;}
  inviteInFlight.current=true;setInviteBusy(true);setInviteMessage('');setPrivateInvite(null);
  try{
   const r=await fetch('/api/workspace/calendar/meet-v3',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation:copy?'copy_invitation':'forward',eventId,email})});
   const result=await r.json().catch(()=>null);
   if(!r.ok){setInviteMessage(typeof result?.error==='string'?result.error:'Invitation unavailable. No link was copied.');return;}
   if(copy){
    const link=result?.invitation?.joinUrl,expiry=result?.invitation?.expiresAt;
    let valid=false;try{const u=new URL(link);valid=['https://meet.setuflowcrm.com','https://setu-meet-guest.vercel.app'].includes(u.origin)&&u.pathname==='/join/'+eventId&&!u.search&&!u.username&&!u.password&&/^#invite=[A-Za-z0-9_-]{43}$/.test(u.hash);}catch{}
    if(result?.invitation?.status!=='ready'||!valid||!Number.isFinite(expiry)||expiry<=Date.now()){setInviteMessage('Guest link could not be confirmed. Check Calendar before trying again.');return;}
    setPrivateInvite({url:link,expiresAt:expiry});setInviteEmail('');await copyPrivateInvitation(link);return;
   }
   if(result?.invitation?.status==='accepted'){setInviteMessage('Invitation accepted for delivery. Ask the attendee to check their email for the private join link.');setInviteEmail('');}
   else setInviteMessage('Invitation delivery could not be confirmed. Check Calendar before sending again.');
  }catch{setInviteMessage(copy?'Could not confirm the guest link. Check Calendar before trying again.':'Could not confirm invitation delivery. Check Calendar before trying again.');}
  finally{inviteInFlight.current=false;setInviteBusy(false);}
 }
 async function manageGuest(g:LobbyGuest){
  if(role!=='host'||!['waiting','admitted'].includes(g.phase)||guestAction)return;
  setGuestAction(g.guestId);setMessage('');
  try{const action=g.phase==='waiting'?'admit':'revoke',result=await call(action,{guestId:g.guestId});
    if(!result?.[action==='admit'?'admitted':'revoked'])setMessage('Could not confirm participant change. Try again.');
    else if(action==='revoke'&&result.mediaRemoved===false)setMessage('Access revoked; waiting for media cleanup.');
    else{const updated=await call('status');if(updated)setStatus(updated);}
  }catch{setMessage('Could not confirm participant change. Try again.');}
  finally{setGuestAction(null);}
 }
 const inviteForm=<div className="meet-invite-form">
  <div className="meet-share-heading"><span className="meet-emblem meet-small-emblem"><Icon name="share"/></span><div><h2>Share meeting</h2><p>Invite a guest privately</p></div></div>
  <p>Enter a new attendee’s email, then copy their single-use guest link for a private chat or send it by email. They will wait for you to admit them. Already invited guests should use their original invitation.</p>
  <form onSubmit={e=>void sendInvitation(e)}>
   <label htmlFor="meet-invite-email">Attendee email address</label>
   <input id="meet-invite-email" type="email" autoComplete="off" placeholder="name@example.com" value={inviteEmail} onChange={e=>setInviteEmail(e.target.value)} required maxLength={254}/>
   <button className="meet-primary" type="button" disabled={inviteBusy||!inviteEmail.trim()||status?.phase!=='open'} onClick={()=>void sendInvitation(undefined,true)}>Copy guest link</button>
   <button className={btn} type="submit" disabled={inviteBusy||!inviteEmail.trim()||status?.phase!=='open'}>Send invitation by email</button>
  </form>
  {inviteMessage&&<p role="status" className="meet-panel-note">{inviteMessage}</p>}
  {privateInvite&&!ended&&privateInvite.expiresAt>Date.now()&&<div className="meet-invite-private"><label htmlFor="meet-private-invite">Private guest link</label><input id="meet-private-invite" readOnly value={privateInvite.url} onFocus={e=>e.currentTarget.select()}/><button className={btn} type="button" onClick={()=>void copyPrivateInvitation(privateInvite.url)}>Copy link again</button><p className="meet-muted">One attendee only. It expires when the meeting ends; share with the named attendee privately, not in a group chat.</p></div>}
  <p className="meet-muted">Never share the organizer page. Use a private guest link.</p>
 </div>;
 const deviceSelect=(kind:MeetDeviceKind,label:string,disabled=false)=>{
  const choices=devices.filter(d=>d.kind===kind&&d.deviceId!=='default');
  return <label className="meet-device-field"><span className="meet-sr-only">{label}</span>
   <select aria-label={label} value={deviceChoices[kind]} onChange={e=>void chooseDevice(kind,e.target.value)} disabled={disabled||joinRequested||settingBusy!==null||busy||deviceBusy!==null||effectBusy}>
    <option value="">System default</option>
    {deviceChoices[kind]&&!choices.some(d=>d.deviceId===deviceChoices[kind])&&<option value={deviceChoices[kind]}>Previously selected (not listed)</option>}
    {choices.map((d,i)=><option key={d.deviceId} value={d.deviceId}>{d.label||label+' '+(i+1)}</option>)}
   </select>
  </label>;
 };
 const effectField=<div className="meet-device-block meet-effect-block"><h3>Camera effects</h3>
  <label className="meet-device-field"><span className="meet-sr-only">Camera effect</span><select aria-label="Camera effect" value={cameraEffect} disabled={joinRequested||busy||settingBusy!==null||effectBusy||deviceBusy!==null||cameraTesting} onChange={e=>void chooseCameraEffect(e.target.value as MeetCameraPreference)}><option value="none">No effect</option><option value="blur" disabled={!blurSupported}>Background blur {blurSupported?'':'(unavailable)'}</option></select></label>
  <p>{blurSupported?'Native camera blur is verified before video can be shared.':'Background blur is not available on this browser/device. No effect is applied.'}</p>
 </div>;
 const settingsForm=<section className="meet-device-settings" aria-label="Audio and video settings">
  <div className="meet-share-heading"><span className="meet-emblem meet-small-emblem"><Icon name="settings"/></span><div><h2>Audio &amp; video</h2><p>Settings apply only to your device.</p></div></div>
  <p>Device names may appear after browser permission. Tests are local only; meeting media follows your explicit prejoin choices.</p>
  <div className="meet-device-block">
   <h3><Icon name="mic"/> Microphone</h3>
   {deviceSelect('audioinput','Microphone',microphoneLocked)}
   {microphoneLocked?<p className="meet-device-lock">Microphone switching and testing are locked while transcription is starting or active. Stop transcription and wait for it to finish before changing microphones.</p>:null}
   {!mic&&!microphoneLocked?<><button type="button" className={btn} disabled={joinRequested||settingBusy!==null||busy||effectBusy} onClick={()=>void testMicrophone()}>{micTesting?'Stop microphone test':'Test microphone'}</button>
    {micTesting&&<div className="meet-meter"><span>Local input level</span><progress aria-label="Local microphone level" max={100} value={micLevel}/></div>}<p>Speak during the short local test. Nothing is sent or recorded.</p></>:mic?<p>Microphone is on. Other participants can hear you. Mute it to run a private test.</p>:null}
  </div>
  <div className="meet-device-block">
   <h3><Icon name="camera"/> Camera</h3>{deviceSelect('videoinput','Camera')}
   {!joined?<button className={btn} disabled={joinRequested||cameraTesting||settingBusy!==null||busy||effectBusy} onClick={()=>void testCamera()}>{preview?'Stop camera test':'Test camera'}</button>:<p>{camera?'Camera is on in this meeting.':'Selection applies when you turn your camera on.'}</p>}
  </div>
  <div className="meet-device-block">
   <h3><Icon name="speaker"/> Speaker</h3>{deviceSelect('audiooutput','Speaker',!speakerSupported)}
   {!speakerSupported&&<p>Direct speaker selection is not supported in this browser. Change output using your device’s system audio controls.</p>}
   <button type="button" className={btn} disabled={joinRequested||settingBusy!==null||busy||effectBusy} onClick={()=>void testSpeaker()}>{speakerTesting?'Stop speaker test':'Test speaker'}</button>
  </div>
  {joined&&effectField}
  <button type="button" className={btn} disabled={settingBusy!==null} onClick={()=>void refreshDevices()}>Refresh device list</button>
  {deviceMessage&&<p role="status" className="meet-panel-note">{deviceMessage}</p>}
 </section>;
 const transcriptRunning=!!attempt&&!['off','saved','failed','unconfirmed'].includes(capturePhase);
 const isActiveGuestTranscript=!ended&&role==='guest'&&status?.phase==='admitted'&&status.transcriptPhase==='capturing';
 const guestCanJoin=role==='guest'&&(['waiting','admitted'].includes(status?.phase??'')||inviteAvailable&&!!name.trim());
 const pendingJoin=joinRequested||busy;
 const activeSpeaker=people.filter(p=>p.speaking);
 const isHost=role==='host';
 const callConnectionLabel=mediaPhase==='reconnecting'?'Reconnecting':mediaPhase==='disconnected'?'Connection lost':'In meeting';
 const transcriptStatus=transcriptionEnabled?phaseText:'Unavailable for this meeting';
 const compactTranscriptStatus=transcriptionEnabled?({off:'Off',awaiting:'Starting',reserved:'Starting',submitting:'Connecting',capturing:'Live',stopping:'Finishing',stopped:'Saving',saved:'Saved',failed:'Failed',unconfirmed:'Unconfirmed'} as Record<string,string>)[capturePhase]??'Checking':'Unavailable';
 const localTranscriptStatus=inputPhase==='included'?'Your microphone included':inputPhase==='starting'?'Connecting your microphone':inputPhase==='unavailable'?'Your microphone unavailable':'Your microphone not included';
 const transcriptActionLabel=transcriptRunning?'Stop transcript':'Start transcript';
 const shareButton=(className:string)=><button type="button" className={className} aria-label="Share meeting" disabled={status?.phase!=='open'} aria-expanded={panel==='invite'} data-active={panel==='invite'} onClick={()=>togglePanel('invite')}><Icon name="share"/><span>Share meeting</span></button>;
 return <main className="setu-meet-room" data-joined={joined}>
  <style>{meetRoomStyle}</style>
  <header className="meet-header">
   <div className="meet-heading">
    <div className="meet-emblem"><Icon name="camera"/></div>
    <div className="meet-title"><p className="meet-brand">SETU <strong>Meet</strong></p><h1>{title||'Secure meeting'}</h1>
     <p className="meet-subtitle">{ended?'Call closed':joined?isHost?'Organizer · private room':'Guest · private room':isHost?'Organizer · ready to join':'Guest access · private meeting'}</p>
    </div>
   </div>
   <div className="meet-header-actions">
    {joined&&<><div className="meet-status-chip meet-live-status" data-phase={mediaPhase}><i className="meet-status-dot"/>{callConnectionLabel} · {people.length} <span className="meet-count-word">{people.length===1?'participant':'participants'}</span></div>{joinedAt!==null&&<CallElapsed startedAt={joinedAt} stoppedAt={disconnectedAt}/>}</>}
    {!joined&&!ended&&<div className="meet-status-chip"><i className="meet-status-dot"/>{joinRequested&&status?.phase==='waiting'?'Waiting room':pendingJoin?'Joining…':'Ready to join'}</div>}
    {!joined&&!ended&&<button type="button" className="meet-button meet-settings-button" aria-label="Audio and video settings" aria-expanded={panel==='settings'} onClick={()=>togglePanel('settings')}><Icon name="settings"/><span>Settings</span></button>}
   </div>
  </header>
  {message&&<div className="meet-banner" role="status"><span>{message}</span><button type="button" className="meet-icon-close" aria-label="Dismiss message" onClick={()=>setMessage('')}><Icon name="close"/></button></div>}
  {isActiveGuestTranscript&&<section ref={transcriptNotice} className="meet-notice" role="status" aria-label="Transcription notice">
   <Icon name="transcribe"/><div><h2>This meeting is being transcribed</h2><p>SETU saves text only. No audio or video file is saved. To keep your speech out, stay muted or leave the call.</p></div>
  </section>}
  {isHost&&!ended&&waiting.length>0&&<section className="meet-waiting" aria-label="Waiting room and participants">
   <div><h2>Waiting room · {waiting.length}</h2><p>Only you can admit your guests.</p></div>
   <div className="meet-waiting-list">{waiting.map(g=><div key={g.guestId} className="meet-waiting-person"><span title={g.name||'Guest'}>{g.name||'Guest'}</span><button className="meet-primary" disabled={guestAction!==null} onClick={()=>void manageGuest(g)}>Admit</button></div>)}</div>
  </section>}
  {!joined&&!ended&&<section className="meet-prejoin" aria-label="Meeting prejoin">
   <div className="meet-prejoin-card" data-settings={panel==='settings'}>
    <div className="meet-prejoin-media">
     <div className="meet-preview">
      <video ref={previewRef} autoPlay playsInline muted hidden={!preview}/>
      {!preview&&<div className="meet-preview-avatar"><span>{initials(ownName)}</span><p>{joinCamera&&pendingJoin?'Camera ready':'Camera off'}</p><small>{pendingJoin?'No media is published before admission.':'Preview is private. Choose what to turn on when you join.'}</small></div>}
      <div className="meet-prejoin-controls" aria-label="Media when joining">
       <button type="button" aria-pressed={joinMic} aria-label={joinMic?'Join muted':'Join with microphone on'} disabled={pendingJoin||settingBusy!==null} onClick={()=>setJoinMic(v=>!v)}><Icon name={joinMic?'mic':'mic-off'}/><span>{joinMic?'Mic on':'Mic off'}</span></button>
       <button type="button" aria-pressed={joinCamera} aria-label={joinCamera?'Join with camera off':'Join with camera on'} disabled={pendingJoin||cameraTesting||settingBusy!==null||effectBusy} onClick={()=>void toggleJoinCamera()}><Icon name={joinCamera?'camera':'camera-off'}/><span>{cameraTesting?'Checking…':joinCamera?'Camera on':'Camera off'}</span></button>
      </div>
     </div>
     {effectField}
    </div>
    <div className="meet-prejoin-details">
     <div className="meet-label">Private meeting</div>
     <h2>{pendingJoin&&status?.phase==='waiting'?'You’re in the waiting room':pendingJoin?'Connecting to your meeting':'Ready to join?'}</h2>
     {role==='guest'&&inviteAvailable&&!status&&<label className="meet-field-label">Your name<input maxLength={64} value={name} disabled={pendingJoin} onChange={e=>setName(e.target.value)} placeholder="Enter your name"/></label>}
     {role==='guest'&&joinRequested&&status?.phase==='waiting'&&<><p role="status">Waiting for the organizer to admit you.</p><p className="meet-muted">You’ll join automatically when admitted. No second Join button.</p><button type="button" className={btn} disabled={busy} onClick={()=>{clearJoinRequest();setMessage('Automatic joining paused. Select Join meeting when you are ready.');}}>Stop waiting</button></>}
     {role==='guest'&&!pendingJoin&&status?.phase==='waiting'&&<p>Your invitation is verified. Click Join meeting to wait for admission.</p>}
     {role==='guest'&&!pendingJoin&&!inviteAvailable&&!status&&<p role="status">{guestAccessChecked?'Open the original invitation from your email in this browser. If your link has already been used elsewhere or expired, ask the organizer for a new invitation.':'Checking your invitation…'}</p>}
     {((isHost&&status?.phase==='open')||guestCanJoin)&&!(joinRequested&&status?.phase==='waiting')&&<button type="button" className="meet-primary" disabled={pendingJoin||cameraTesting||settingBusy!==null||effectBusy} onClick={()=>void requestJoin()}>{pendingJoin?'Joining…':'Join meeting'}</button>}
     {isHost&&!status&&<p>Preparing your private meeting. Please wait.</p>}
     <p className="meet-muted">You’ll join {joinMic?'with microphone on':'muted'} and {joinCamera?'camera on':'camera off'}. Your settings apply only after admission.</p>
     {role==='guest'&&<p className="meet-muted">No SETU account is required. Only the organizer can admit invited guests.</p>}
     {isHost&&shareButton('meet-button meet-share-button')}
     {isHost&&panel==='invite'&&inviteForm}
     {panel==='settings'&&settingsForm}
     {panel!=='settings'&&!pendingJoin&&<button type="button" className={btn} onClick={()=>togglePanel('settings')}><Icon name="settings"/> Check microphone, camera and speaker</button>}
    </div>
   </div>
  </section>}
  <div className="meet-room-layout" hidden={!joined} data-panel={panel!==null} data-panel-kind={panel??'none'}>
   <section className="meet-stage" aria-label="Meeting stage">
    <div className="meet-stage-head">
     <div><span className="meet-stage-label">{presentation?'Presentation':'Gallery'}</span><span className="meet-stage-subtitle">{presentation?presenters.map(p=>p.local?'You':p.name).join(', ')||'You are presenting':'Your meeting space'}{presentation?' · sharing screen':''}</span></div>
     <button type="button" className="meet-stage-toggle" aria-pressed={hideTiles} onClick={()=>setHideTiles(v=>!v)}><Icon name="tiles"/><span>{hideTiles?'Show camera tiles':'Hide camera tiles'}</span></button>
    </div>
    {raisedPeople.length>0&&<div className="meet-hands-summary" role="status" aria-label="Raised hands"><Icon name="hand"/><strong>{raisedPeople.length} {raisedPeople.length===1?'raised hand':'raised hands'}</strong><span title={raisedPeople.map(p=>p.local?p.name+' (you)':p.name).join(', ')}>{raisedPeople.map(p=>p.local?'You':p.name).join(', ')}</span></div>}
    {handNotice&&<div className="meet-hand-toast" aria-hidden="true"><span aria-hidden="true">✋</span>{handNotice}</div>}
    <div ref={audio} aria-hidden="true" className="meet-audio-mount"/>
    {/* LiveKit's three mount refs remain mounted and retain their identities;
        CSS reflows tracks without changing subscriptions or capture state. */}
    <div className="meet-gallery" data-count={Math.max(1,Math.min(5,people.length))} data-presenting={presentation} data-presentation-count={presentationCount} data-hide-tiles={hideTiles}>
     <div className="meet-media-tile" data-meet-tile="camera" data-meet-speaking={!!localPerson?.speaking} data-meet-hand-raised={raised} aria-label={ownName+' camera tile'}>
      <div className="meet-self-mount" ref={self}/>
      {!camera&&<span className="meet-avatar">{initials(ownName)}</span>}
      <span data-meet-name title={ownName}>{ownName} (you)</span><span data-meet-mic>{mic?'Mic on':'Muted'}</span>
      {raised&&<span data-meet-hand title="Hand raised"><span aria-hidden="true">✋</span><span>Hand raised</span></span>}
     </div>
     <div className="meet-video-mount" ref={video}/>
     {people.filter(p=>!p.local&&!p.camera).map(p=><div key={p.id} className="meet-media-tile" data-meet-tile="camera" data-meet-speaking={p.speaking} data-meet-hand-raised={activity.raised.includes(p.id)}>
       <span className="meet-avatar">{initials(p.name)}</span><span data-meet-name title={p.name}>{p.name}</span><span data-meet-mic>{p.speaking?'Speaking':p.microphone?'Mic on':'Muted'}</span>
       {activity.raised.includes(p.id)&&<span data-meet-hand title="Hand raised"><span aria-hidden="true">✋</span><span>Hand raised</span></span>}
     </div>)}
     {sharing&&<div className="meet-local-presentation"><Icon name="screen"/><strong>You’re presenting</strong><p>Your screen is shared with the meeting.</p></div>}
     {hideTiles&&!presentation&&<div className="meet-gallery-hidden"><Icon name="tiles"/><strong>Camera tiles hidden</strong><p>Audio continues. Show the camera tiles whenever you like.</p></div>}
    </div>
    <div className="meet-stage-foot">
      <div aria-live="polite" className="meet-speaker-status">{activeSpeaker.length>0?activeSpeaker.map(p=>p.name).join(', ')+' · speaking':'No one speaking'}</div>
      <div aria-live="polite" className="meet-reaction-status">{activity.reactions.map(r=><span key={r.id}>{r.name} {emoji[r.reaction]}</span>)}</div>
    </div>
   </section>
   {joined&&panel&&<aside className="meet-sidebar" aria-label={panel==='people'?'Participants':panel==='chat'?'Meeting chat':panel==='settings'?'Device settings':'Share meeting'}>
    <div className="meet-sidebar-head"><h2>{panel==='people'?'Participants ('+people.length+')':panel==='chat'?'Meeting chat':panel==='settings'?'Device settings':'Invite attendee'}</h2><button className="meet-icon-close" aria-label="Close panel" onClick={closePanel}><Icon name="close"/></button></div>
    {panel==='people'&&<div className="meet-sidebar-body">
     <ul className="meet-roster">{people.map(p=><li key={p.id}><span className="meet-roster-avatar">{initials(p.name)}</span><div><strong>{p.name}{p.local?' (you)':''}</strong><small>{p.speaking?'Speaking':p.microphone?'Microphone on':'Muted'}{p.presenting?' · presenting':''}</small>{activity.raised.includes(p.id)&&<span className="meet-roster-hand"><span aria-hidden="true">✋</span> Hand raised</span>}</div><Icon name={p.microphone?'mic':'mic-off'}/></li>)}</ul>
     {isHost&&<div className="meet-guest-controls"><h3>Admitted guests</h3>{admitted.length===0&&<p className="meet-muted">No invited guests admitted yet.</p>}
      {admitted.map(g=><div key={g.guestId}><span>{g.name||'Guest'}</span><button className={btn} disabled={guestAction!==null} onClick={()=>void manageGuest(g)}>Remove</button></div>)}
     </div>}
    </div>}
    {panel==='chat'&&<>
     <div className="meet-sidebar-body meet-chat-feed"><p className="meet-muted">Messages are shared only in this live meeting.</p><ul aria-live="polite">{activity.messages.map(m=><li key={m.id}><strong>{m.name}</strong><p>{m.text}</p></li>)}</ul></div>
     <form className="meet-chat-compose" onSubmit={e=>{e.preventDefault();void sendChat();}}><input aria-label="Chat message" maxLength={messageLimit} value={chat} onChange={e=>setChat(e.target.value)} placeholder="Write a message…"/><button className="meet-primary" disabled={!chat.trim()}>Send</button></form>
    </>}
    {panel==='invite'&&isHost&&<div className="meet-sidebar-body">{inviteForm}</div>}
    {panel==='settings'&&<div className="meet-sidebar-body">{settingsForm}</div>}
   </aside>}
  </div>
  {joined&&<>
   {blocked&&<div className="meet-sound"><span>Your browser blocked incoming sound.</span><button className="meet-primary" onClick={()=>void transport.enableSound().catch(()=>setMessage('Sound is blocked; check browser settings.'))}>Enable sound</button></div>}
   <footer className="meet-footer" aria-label="Meeting controls" data-host={isHost}>
    <div className="meet-tools-main">
     <Control icon={mic?'mic':'mic-off'} label={mic?'Mute':'Unmute'} active={!mic} disabled={busy||effectBusy||deviceBusy!==null||settingBusy!==null} onClick={()=>void toggle('microphone',!mic)}/>
     <Control icon={camera?'camera':'camera-off'} label={camera?'Camera off':'Camera on'} active={!camera} disabled={busy||effectBusy||deviceBusy!==null||settingBusy!==null} onClick={()=>void toggle('camera',!camera)}/>
     <Control icon="screen" label={sharing?'Stop sharing':'Share screen'} active={sharing} disabled={busy||effectBusy||deviceBusy!==null||settingBusy!==null||!canPresent&&!sharing} onClick={()=>void toggle('screen',!sharing)}/>
     {isHost&&<div className="meet-transcribe-slot">
      <button type="button" className="meet-control meet-transcribe-action" aria-label={transcriptActionLabel} aria-describedby="meet-transcript-diagnostic" aria-pressed={transcriptRunning} data-active={transcriptRunning} data-live={capturePhase==='capturing'} disabled={busy||!transcriptionEnabled||transcribeBusy||settingBusy!==null||capturePhase==='stopping'} title={transcriptStatus+(capturePhase==='capturing'?' · '+localTranscriptStatus:'')+' · Text only, no recording'} onClick={()=>void (transcriptRunning?stopTranscript():startTranscript())}>
       <Icon name="transcribe"/><span>{transcriptRunning?'Stop transcript':'Transcribe'}</span><span className="meet-control-state"><span className="meet-state-full">{transcriptStatus}</span><span className="meet-state-compact" aria-hidden="true">{compactTranscriptStatus}</span></span>
       {capturePhase==='capturing'&&<span className="meet-control-input"><span className="meet-state-full">{inputPhase==='included'?'Mic included':inputPhase==='unavailable'?'Mic unavailable':inputPhase==='starting'?'Mic starting':'Mic not included'}</span><span className="meet-state-compact" aria-hidden="true">{inputPhase==='included'?'Mic active':inputPhase==='unavailable'?'Mic issue':inputPhase==='starting'?'Mic wait':'No input'}</span></span>}
      </button>
      <span id="meet-transcript-diagnostic" role="status" className="meet-sr-only">{capturePhase} · {inputPhase} · Text only, no recording</span>
     </div>}
     <Control icon="phone" label={role==='host'?'End meeting':'Leave'} danger disabled={busy} onClick={()=>void leaveMeeting()}/>
    </div>
    <div className="meet-tools-secondary">
      <Control icon="people" label={'Participants ('+people.length+')'} displayLabel={'People ('+people.length+')'} active={panel==='people'} expanded={panel==='people'} onClick={()=>togglePanel('people')}/>
      <button type="button" className="meet-control meet-hand-action" aria-label={raised?'Lower hand':'Raise hand'} aria-pressed={raised} data-active={raised} data-raised={raised} disabled={handBusy||mediaPhase==='reconnecting'||mediaPhase==='disconnected'} onClick={()=>void toggleHand()}><Icon name="hand"/><span>{raised?'Lower hand':'Raise hand'}</span></button>
      <Control icon="chat" label="Chat" active={panel==='chat'} expanded={panel==='chat'} onClick={()=>togglePanel('chat')}/>
      <Control icon="settings" label="Audio and video settings" displayLabel="Settings" active={panel==='settings'} expanded={panel==='settings'} onClick={()=>togglePanel('settings')}/>
      {isHost&&shareButton('meet-control meet-share-action')}
      <button type="button" className="meet-control meet-more-button" aria-label="More" aria-expanded={more} onClick={()=>setMore(v=>!v)}><Icon name="dots"/><span>More</span></button>
    </div>
    <div className="meet-tools-extra" data-open={more}>
     <div className="meet-emojis" aria-label="Reactions">{meetingReactions.map(r=><button key={r} className="meet-emoji" aria-label={'React '+r} onClick={()=>void interaction({kind:'reaction',reaction:r})}>{emoji[r]}</button>)}</div>
    </div>
    {!canPresent&&!sharing&&<p className="meet-present-note">Screen sharing isn’t supported in this browser.</p>}
   </footer>
  </>}
  {ended&&<section className="meet-ended">
   <div className="meet-emblem"><Icon name="phone"/></div><h2>Meeting ended.</h2><p>Your camera and microphone are disconnected.</p>{joinedAt!==null&&disconnectedAt!==null&&<CallElapsed startedAt={joinedAt} stoppedAt={disconnectedAt}/>}
   {role==='host'&&attempt&&<div aria-live="polite">
    {capturePhase==='saved'?<p>Transcript saved privately in Drive → Meetings. <a href="/mail/workspace/drive">Open Drive</a> and choose Meetings.</p>:
     capturePhase==='failed'?<p role="alert">No transcript was saved for this meeting. Check your meeting connection and try again.</p>:
     capturePhase==='unconfirmed'?<p role="status">Final save status could not be verified. Check Drive → Meetings later.</p>:
     <p>Finishing transcription. Keep this tab open to see whether saving succeeds.</p>}
   </div>}
   {role==='host'&&<a href="/calendar" className="meet-button">Return to Calendar</a>}
  </section>}
 </main>;
}
// Shared, narrowly scoped room styles. Kept adjacent to the shared component so
// the existing standalone guest build copies the exact same UI with no new
// dependency or asset trust boundary.
const meetRoomStyle=`
.setu-meet-room{box-sizing:border-box;height:100vh;height:100dvh;min-height:0;display:flex;flex-direction:column;overflow:hidden;background:var(--sf-bg-app);color:var(--sf-text-primary);font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;line-height:1.4}
.setu-meet-room *{box-sizing:border-box}
.setu-meet-room [hidden]{display:none!important}
.setu-meet-room h1,.setu-meet-room h2,.setu-meet-room h3,.setu-meet-room p,.setu-meet-room ul{margin:0}
.setu-meet-room ul{padding:0;list-style:none}
.setu-meet-room button,.setu-meet-room input{font:inherit}
.setu-meet-room button{cursor:pointer}
.setu-meet-room button:disabled{cursor:not-allowed;opacity:.54}
.setu-meet-room button:focus-visible,.setu-meet-room input:focus-visible,.setu-meet-room a:focus-visible{outline:3px solid var(--sf-teal-400);outline-offset:2px}
.setu-meet-room .meet-button,.setu-meet-room .meet-primary{display:inline-flex;justify-content:center;align-items:center;gap:8px;min-height:42px;border-radius:var(--sf-radius-ctl);padding:8px 14px;font-weight:600;border:1px solid var(--sf-border);background:var(--sf-surface-1);color:var(--sf-text-primary);text-decoration:none;white-space:normal}
.setu-meet-room .meet-button:hover{background:var(--sf-surface-2)}
.setu-meet-room .meet-primary{border-color:var(--sf-teal-700);background:var(--sf-teal-700);color:white}
.setu-meet-room .meet-primary:hover{background:var(--sf-teal-800)}
.setu-meet-room .meet-icon-close{display:grid;place-items:center;flex:none;min-width:40px;height:40px;color:inherit;background:transparent;border:0;border-radius:var(--sf-radius-ctl)}
.setu-meet-room .meet-muted{font-size:12px;color:var(--sf-text-secondary);line-height:1.5}
.setu-meet-room .meet-header{flex:none;background:var(--sf-surface-1);display:flex;align-items:center;justify-content:space-between;gap:14px;padding:10px 24px;border-bottom:1px solid var(--sf-border)}
.setu-meet-room .meet-heading,.setu-meet-room .meet-header-actions{display:flex;align-items:center;gap:12px;min-width:0}
.setu-meet-room .meet-emblem{display:grid;place-items:center;flex:none;width:42px;height:42px;background:var(--sf-teal-700);color:white;border-radius:var(--sf-radius-ctl)}
.setu-meet-room .meet-small-emblem{width:36px;height:36px}
.setu-meet-room .meet-title{min-width:0}
.setu-meet-room .meet-title h1{font-size:18px;font-weight:650;letter-spacing:-.025em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.setu-meet-room .meet-brand{font-size:11px;font-weight:650;color:var(--sf-text-secondary);letter-spacing:.065em}
.setu-meet-room .meet-brand strong{font-weight:650;color:var(--sf-text-accent)}
.setu-meet-room .meet-subtitle{font-size:11px;color:var(--sf-text-secondary);line-height:1.3}
.setu-meet-room .meet-hands-summary{flex:none;display:flex;align-items:center;gap:7px;align-self:stretch;min-width:0;min-height:28px;padding:4px 9px;background:#3d2f12;color:#ffe6a4;border:1px solid #a97a2f;border-radius:var(--sf-radius-ctl);font-size:12px}
.setu-meet-room .meet-hands-summary svg{flex:none;width:17px;height:17px;color:#ffd365}
.setu-meet-room .meet-hands-summary strong{white-space:nowrap;font-weight:700}
.setu-meet-room .meet-hands-summary>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.setu-meet-room .meet-hand-toast{position:absolute;top:76px;left:50%;transform:translateX(-50%);width:max-content;max-width:min(90%,400px);display:flex;gap:8px;align-items:center;z-index:7;padding:9px 13px;background:#ffe8a8;color:#33240a;border:1px solid #dda648;border-radius:var(--sf-radius-ctl);box-shadow:0 4px 14px #0005;font-size:13px;font-weight:700;overflow-wrap:anywhere;pointer-events:none}
.setu-meet-room .meet-hand-toast>span{flex:none}
.setu-meet-room .meet-status-chip{display:flex;align-items:center;gap:7px;white-space:nowrap;color:var(--sf-text-secondary);font-size:12px}
.setu-meet-room .meet-status-dot{width:8px;height:8px;background:var(--sf-teal-500);border-radius:50%;flex:none}
.setu-meet-room .meet-elapsed{display:flex;align-items:center;gap:6px;white-space:nowrap;color:var(--sf-text-primary);font-size:12px;font-weight:650;font-variant-numeric:tabular-nums}
.setu-meet-room .meet-elapsed svg{width:17px;height:17px;color:var(--sf-text-accent)}
.setu-meet-room .meet-elapsed-label{font-size:11px;color:var(--sf-text-secondary);font-weight:500}
.setu-meet-room .meet-live-status[data-phase=reconnecting] .meet-status-dot,.setu-meet-room .meet-live-status[data-phase=disconnected] .meet-status-dot{background:var(--sf-danger-solid)}
.setu-meet-room .meet-share-button{background:var(--sf-surface-2)}
.setu-meet-room .meet-settings-button{background:var(--sf-surface-2)}
.setu-meet-room .meet-settings-button[aria-expanded=true]{border-color:var(--sf-teal-400)}
.setu-meet-room .meet-device-settings{display:grid;gap:10px;text-align:left;font-size:13px}
.setu-meet-room .meet-device-settings>p,.setu-meet-room .meet-device-block p{font-size:12px;line-height:1.45;color:var(--sf-text-secondary)}
.setu-meet-room .meet-device-block{display:grid;gap:6px;padding:9px;background:var(--sf-surface-2);border:1px solid var(--sf-border);border-radius:var(--sf-radius-ctl)}
.setu-meet-room .meet-device-block h3{display:flex;align-items:center;gap:7px;font-size:13px;font-weight:650}
.setu-meet-room .meet-device-block svg{width:18px;height:18px;color:var(--sf-text-accent)}
.setu-meet-room .meet-device-field{display:grid;gap:4px;font-size:12px;font-weight:600}
.setu-meet-room .meet-device-field select{width:100%;min-width:0;min-height:44px;font:inherit;background:var(--sf-surface-1);color:var(--sf-text-primary);border:1px solid var(--sf-border-strong);border-radius:var(--sf-radius-ctl);padding:8px;overflow:hidden;text-overflow:ellipsis}
.setu-meet-room .meet-device-field select:focus-visible{outline:3px solid var(--sf-teal-400);outline-offset:2px}
.setu-meet-room .meet-device-field select:disabled{opacity:.75;cursor:not-allowed}
.setu-meet-room .meet-device-block .meet-device-lock{color:var(--sf-warning-fg);background:var(--sf-surface-1);padding:8px;border-radius:var(--sf-radius-ctl);border:1px solid var(--sf-warning-border)}
.setu-meet-room .meet-meter{display:grid;gap:4px;font-size:11px;color:var(--sf-text-secondary)}
.setu-meet-room .meet-meter progress{width:100%;height:12px;accent-color:var(--sf-teal-500)}
.setu-meet-room .meet-sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media(min-width:800px){
 .setu-meet-room .meet-prejoin-card[data-settings=true]{align-items:start;max-height:100%;overflow:hidden}
 .setu-meet-room .meet-prejoin-card[data-settings=true] .meet-prejoin-details{max-height:calc(100dvh - 175px);overflow:auto;padding-right:5px}
 .setu-meet-room .meet-room-layout[data-panel-kind=settings] .meet-sidebar{width:340px}
}

.setu-meet-room .meet-banner,.setu-meet-room .meet-notice,.setu-meet-room .meet-waiting{flex:none;display:flex;align-items:center;gap:12px;padding:8px 20px;background:var(--sf-info-bg);color:var(--sf-info-fg);border-bottom:1px solid var(--sf-info-border)}
.setu-meet-room .meet-banner{justify-content:space-between;background:var(--sf-warning-bg);color:var(--sf-warning-fg);border-color:var(--sf-warning-border)}
.setu-meet-room .meet-notice{align-items:flex-start;background:var(--sf-surface-2);font-size:12px;line-height:1.45}
.setu-meet-room .meet-notice svg{flex:none;margin-top:2px}
.setu-meet-room .meet-notice h2,.setu-meet-room .meet-waiting h2{font-size:13px;font-weight:650}
.setu-meet-room .meet-waiting{justify-content:space-between;background:var(--sf-surface-2);color:var(--sf-text-primary);border-color:var(--sf-border)}
.setu-meet-room .meet-waiting p{font-size:11px;color:var(--sf-text-secondary)}
.setu-meet-room .meet-waiting-list{display:flex;gap:8px;overflow:auto;align-items:center}
.setu-meet-room .meet-waiting-person{display:flex;align-items:center;gap:8px;min-width:0;flex:none;font-size:12px}
.setu-meet-room .meet-waiting-person span{max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.setu-meet-room .meet-waiting-person .meet-primary{min-height:36px;padding:6px 13px}
.setu-meet-room .meet-prejoin{min-height:0;flex:1;overflow:auto;display:grid;place-items:center;padding:24px}
.setu-meet-room .meet-prejoin-card{display:grid;grid-template-columns:1.35fr 1fr;gap:24px;align-items:center;width:min(950px,100%);margin:auto;padding:24px;background:var(--sf-surface-1);border:1px solid var(--sf-border);border-radius:var(--sf-radius-panel)}
.setu-meet-room .meet-preview{position:relative;overflow:hidden;display:grid;place-items:center;aspect-ratio:16/10;background:var(--sf-navy-950);color:white;border-radius:var(--sf-radius-card)}
.setu-meet-room .meet-preview video{width:100%;height:100%;object-fit:cover;position:absolute;inset:0}
.setu-meet-room .meet-preview-avatar{text-align:center;padding:20px 15px 56px;display:grid;place-items:center;gap:8px}
.setu-meet-room .meet-preview-avatar span,.setu-meet-room .meet-avatar{display:grid;place-items:center;width:clamp(56px,8vw,90px);aspect-ratio:1;border-radius:50%;background:var(--sf-teal-300);color:var(--sf-navy-950);font-size:clamp(23px,3vw,34px);font-weight:650;z-index:1}
.setu-meet-room .meet-preview-avatar small{font-size:11px;color:var(--sf-navy-100);max-width:270px}
.setu-meet-room .meet-prejoin-media{min-width:0;display:grid;gap:10px;align-content:start}
.setu-meet-room .meet-prejoin-controls{position:absolute;bottom:12px;left:50%;transform:translateX(-50%);display:flex;gap:8px;z-index:3}
.setu-meet-room .meet-prejoin-controls button{min-height:44px;min-width:100px;display:flex;align-items:center;justify-content:center;gap:6px;border:1px solid var(--sf-navy-600);background:var(--sf-navy-800);color:white;border-radius:var(--sf-radius-ctl);padding:6px 10px;font-weight:600;white-space:nowrap}
.setu-meet-room .meet-prejoin-controls button[aria-pressed=true]{background:var(--sf-teal-700);border-color:var(--sf-teal-300)}
.setu-meet-room .meet-effect-block p{font-size:11px}
.setu-meet-room .meet-preview-toggle{position:absolute;bottom:12px;left:50%;transform:translateX(-50%);min-height:42px;display:flex;align-items:center;justify-content:center;gap:8px;border:1px solid var(--sf-navy-600);border-radius:var(--sf-radius-ctl);background:var(--sf-navy-800);color:white;padding:6px 12px;font-weight:600;white-space:nowrap;z-index:3}
.setu-meet-room .meet-prejoin-details{min-width:0;display:grid;gap:12px}
.setu-meet-room .meet-label{font-size:11px;text-transform:uppercase;letter-spacing:.07em;font-weight:650;color:var(--sf-text-accent)}
.setu-meet-room .meet-prejoin-details h2,.setu-meet-room .meet-ended h2{font-size:clamp(24px,3vw,36px);letter-spacing:-.035em;font-weight:650}
.setu-meet-room .meet-prejoin-details>p{font-size:13px;color:var(--sf-text-secondary)}
.setu-meet-room .meet-prejoin-details>.meet-primary{height:48px;font-size:15px}
.setu-meet-room .meet-field-label{display:grid;gap:7px;font-weight:600}
.setu-meet-room input{width:100%;min-width:0;border:1px solid var(--sf-border-strong);border-radius:var(--sf-radius-ctl);padding:10px 12px;min-height:44px;color:var(--sf-text-primary);background:var(--sf-surface-1)}
.setu-meet-room .meet-room-layout{min-height:0;flex:1;display:flex;background:var(--sf-navy-950);padding:12px;gap:12px;overflow:hidden}
.setu-meet-room .meet-stage{position:relative;flex:1;min-height:0;min-width:0;display:flex;flex-direction:column;gap:8px;color:white}
.setu-meet-room .meet-stage-head,.setu-meet-room .meet-stage-foot{display:flex;justify-content:space-between;align-items:center;gap:10px;flex:none;min-width:0}
.setu-meet-room .meet-stage-head>div{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.setu-meet-room .meet-stage-label{font-weight:650;font-size:13px;margin-right:8px;color:white}
.setu-meet-room .meet-stage-subtitle{font-size:12px;color:var(--sf-navy-100)}
.setu-meet-room .meet-stage-toggle{display:inline-flex;align-items:center;justify-content:center;gap:7px;font-size:11px;font-weight:600;color:var(--sf-teal-200);background:var(--sf-navy-900);border:1px solid var(--sf-navy-700);border-radius:var(--sf-radius-ctl);padding:6px 10px;min-height:38px;white-space:nowrap}
.setu-meet-room .meet-stage-toggle svg{width:16px;height:16px}
.setu-meet-room .meet-audio-mount{position:absolute;width:1px;height:1px;overflow:hidden;pointer-events:none}
.setu-meet-room .meet-gallery{--meet-count:1;--meet-share-count:1;min-height:0;flex:1;display:grid;gap:8px;grid-template-columns:1fr;grid-auto-rows:minmax(0,1fr)}
.setu-meet-room .meet-gallery[data-count="2"]{--meet-count:2;grid-template-columns:repeat(2,minmax(0,1fr))}
.setu-meet-room .meet-gallery[data-count="3"]{--meet-count:3;grid-template-columns:repeat(2,minmax(0,1fr))}
.setu-meet-room .meet-gallery[data-count="4"]{--meet-count:4;grid-template-columns:repeat(2,minmax(0,1fr))}
.setu-meet-room .meet-gallery[data-count="5"]{--meet-count:5;grid-template-columns:repeat(3,minmax(0,1fr))}
.setu-meet-room .meet-gallery[data-presentation-count="2"]{--meet-share-count:2}
.setu-meet-room .meet-gallery[data-presentation-count="3"]{--meet-share-count:3}
.setu-meet-room .meet-gallery[data-presentation-count="4"]{--meet-share-count:4}
.setu-meet-room .meet-gallery[data-presentation-count="5"]{--meet-share-count:5}
.setu-meet-room .meet-video-mount{display:contents}
.setu-meet-room [data-meet-tile="camera"],.setu-meet-room .meet-local-presentation,.setu-meet-room .meet-gallery-hidden{position:relative;display:grid;place-items:center;min-width:0;min-height:0;overflow:hidden;background:var(--sf-navy-900);border:1px solid var(--sf-navy-800);border-radius:var(--sf-radius-ctl)}
.setu-meet-room [data-meet-tile="camera"][data-meet-speaking="true"]{box-shadow:inset 0 0 0 2px var(--sf-teal-300);border-color:var(--sf-teal-300)}
.setu-meet-room [data-meet-tile="camera"] video,.setu-meet-room .meet-self-mount{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.setu-meet-room [data-meet-tile="camera"][data-meet-speaking="true"]::after{content:"";position:absolute;pointer-events:none;inset:1px;border:2px solid var(--sf-teal-300);border-radius:inherit}
.setu-meet-room [data-meet-name],.setu-meet-room [data-meet-mic]{position:absolute;z-index:3;bottom:10px;padding:5px 9px;border-radius:7px;background:var(--sf-navy-950);color:white;max-width:68%;font-size:12px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.setu-meet-room [data-meet-name]{left:10px}
.setu-meet-room [data-meet-hand]{position:absolute;top:10px;left:10px;z-index:4;display:flex;align-items:center;gap:4px;padding:5px 8px;max-width:calc(100% - 20px);background:#ffe8a8;color:#33240a;font-weight:750;font-size:11px;border-radius:7px;white-space:nowrap;box-shadow:0 2px 8px #0004;line-height:1.2}
.setu-meet-room [data-meet-hand]>span:first-child{font-size:14px}
.setu-meet-room [data-meet-tile="camera"][data-meet-hand-raised=true]:not([data-meet-speaking=true]){border-color:#ffd365}
.setu-meet-room .meet-roster-hand{display:inline-flex;align-items:center;gap:4px;width:max-content;max-width:100%;font-size:10px;font-weight:750;margin-top:3px;padding:3px 6px;background:#ffe8a8;color:#33240a;border-radius:5px;line-height:1.2}
.setu-meet-room [data-meet-mic]{right:10px;max-width:38%;font-size:10px;color:var(--sf-navy-100);font-weight:500}
.setu-meet-room [data-meet-source="presentation"]{width:100%;height:100%;min-height:0;min-width:0;object-fit:contain;order:-1;grid-column:1/-1;background:var(--sf-navy-900);border-radius:var(--sf-radius-ctl)}
.setu-meet-room .meet-local-presentation{order:-1;grid-column:1/-1;align-content:center;gap:8px;padding:12px;text-align:center}
.setu-meet-room .meet-local-presentation svg{width:34px;height:34px;color:var(--sf-teal-200)}
.setu-meet-room .meet-local-presentation p,.setu-meet-room .meet-gallery-hidden p{color:var(--sf-navy-100);font-size:12px}
.setu-meet-room .meet-gallery[data-presenting="true"]{grid-template-columns:repeat(var(--meet-count),minmax(0,1fr));grid-template-rows:repeat(var(--meet-share-count),minmax(0,1fr)) minmax(58px,20%);grid-auto-rows:minmax(0,1fr)}
.setu-meet-room .meet-gallery[data-presenting="true"] [data-meet-hand]>span:last-child{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.setu-meet-room .meet-gallery[data-presenting="true"] .meet-avatar{width:clamp(30px,7vw,66px);font-size:18px}
.setu-meet-room .meet-gallery[data-hide-tiles="true"]{grid-template-columns:1fr;grid-template-rows:repeat(var(--meet-share-count),minmax(0,1fr))}
.setu-meet-room .meet-gallery[data-hide-tiles="true"] [data-meet-tile="camera"]{display:none!important}
.setu-meet-room .meet-gallery-hidden{grid-column:1/-1;align-content:center;gap:8px;text-align:center;padding:12px}
.setu-meet-room .meet-gallery-hidden svg{width:34px;height:34px;color:var(--sf-teal-200)}
@media(min-width:800px){
 .setu-meet-room .meet-gallery[data-presenting="true"][data-presentation-count="1"][data-hide-tiles="false"]{grid-template-columns:minmax(0,1fr) minmax(135px,21%);grid-template-rows:repeat(var(--meet-count),minmax(0,1fr))}
 .setu-meet-room .meet-gallery[data-presenting="true"][data-presentation-count="1"][data-hide-tiles="false"] [data-meet-source="presentation"],
 .setu-meet-room .meet-gallery[data-presenting="true"][data-presentation-count="1"][data-hide-tiles="false"] .meet-local-presentation{grid-column:1;grid-row:1/-1}
 .setu-meet-room .meet-gallery[data-presenting="true"][data-presentation-count="1"][data-hide-tiles="false"] [data-meet-tile="camera"]{grid-column:2}
}
.setu-meet-room .meet-stage-foot{min-height:24px;color:var(--sf-navy-100);font-size:12px}
.setu-meet-room .meet-speaker-status{max-width:65%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.setu-meet-room .meet-reaction-status{display:flex;gap:7px;max-width:50%;overflow:hidden;color:white}
.setu-meet-room .meet-reaction-status span{white-space:nowrap;padding:2px 5px;background:var(--sf-navy-800);border-radius:5px;font-size:12px}
.setu-meet-room .meet-sidebar{flex:none;width:300px;min-height:0;display:flex;flex-direction:column;overflow:hidden;background:var(--sf-surface-1);color:var(--sf-text-primary);border-radius:var(--sf-radius-ctl);border:1px solid var(--sf-border)}
.setu-meet-room .meet-sidebar-head{flex:none;display:flex;align-items:center;justify-content:space-between;padding:5px 12px 5px 15px;border-bottom:1px solid var(--sf-border)}
.setu-meet-room .meet-sidebar-head h2{font-size:14px;font-weight:650}
.setu-meet-room .meet-sidebar-body{flex:1;min-height:0;overflow:auto;padding:14px}
.setu-meet-room .meet-roster li{display:flex;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid var(--sf-border)}
.setu-meet-room .meet-roster-avatar{display:grid;place-items:center;background:var(--sf-surface-2);color:var(--sf-text-primary);font-size:13px;font-weight:650;border-radius:50%;width:36px;height:36px;flex:none}
.setu-meet-room .meet-roster li>div{min-width:0;flex:1}
.setu-meet-room .meet-roster strong{display:block;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.setu-meet-room .meet-roster small{color:var(--sf-text-secondary);font-size:11px}
.setu-meet-room .meet-roster svg{flex:none;width:18px}
.setu-meet-room .meet-guest-controls{display:grid;gap:8px;margin-top:14px}
.setu-meet-room .meet-guest-controls h3{font-size:13px;font-weight:650}
.setu-meet-room .meet-guest-controls>div{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px}
.setu-meet-room .meet-guest-controls>div span{overflow-wrap:anywhere}
.setu-meet-room .meet-chat-feed li{padding:10px 12px;background:var(--sf-surface-2);border-radius:var(--sf-radius-ctl);font-size:12px;margin-top:9px;overflow-wrap:anywhere}
.setu-meet-room .meet-chat-feed li p{margin-top:4px}
.setu-meet-room .meet-chat-compose{display:flex;gap:8px;border-top:1px solid var(--sf-border);padding:10px}
.setu-meet-room .meet-chat-compose input{flex:1}
.setu-meet-room .meet-invite-form{display:grid;gap:12px;font-size:13px}
.setu-meet-room .meet-share-heading{display:flex;align-items:center;gap:10px}
.setu-meet-room .meet-share-heading h2{font-size:15px;font-weight:650;letter-spacing:-.01em}
.setu-meet-room .meet-share-heading p{font-size:12px;color:var(--sf-text-secondary)}
.setu-meet-room .meet-invite-form>p{color:var(--sf-text-secondary)}
.setu-meet-room .meet-invite-form form{display:grid;gap:8px}
.setu-meet-room .meet-invite-form label{font-size:12px;font-weight:600}
.setu-meet-room .meet-invite-private{display:grid;gap:8px;min-width:0}
.setu-meet-room .meet-invite-private input{font-size:12px}
.setu-meet-room .meet-panel-note{padding:10px;background:var(--sf-info-bg);color:var(--sf-info-fg)!important;border:1px solid var(--sf-info-border);border-radius:var(--sf-radius-ctl);overflow-wrap:anywhere}
.setu-meet-room .meet-sound{flex:none;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 18px;background:var(--sf-surface-1);border-top:1px solid var(--sf-border)}
.setu-meet-room .meet-footer{flex:none;display:flex;align-items:center;justify-content:center;gap:7px 14px;flex-wrap:wrap;padding:10px 18px max(10px,env(safe-area-inset-bottom));background:var(--sf-navy-950);color:white;border-top:1px solid var(--sf-navy-800)}
.setu-meet-room .meet-tools-main,.setu-meet-room .meet-tools-secondary,.setu-meet-room .meet-tools-extra{display:flex;align-items:stretch;gap:7px}
.setu-meet-room .meet-tools-extra{align-items:center}
.setu-meet-room .meet-transcribe-slot{display:flex;min-width:0}
.setu-meet-room .meet-transcribe-slot .meet-control{flex:1;min-width:124px;white-space:normal;gap:2px;text-align:center}
.setu-meet-room .meet-state-compact{display:none}
.setu-meet-room .meet-control-state,.setu-meet-room .meet-control-input{font-size:10px;font-weight:500;color:var(--sf-navy-100);line-height:1.2}
.setu-meet-room .meet-control.meet-transcribe-action[data-live=true]{border-color:var(--sf-teal-300);background:var(--sf-teal-700);color:white}
.setu-meet-room .meet-transcribe-action[data-live=true] .meet-control-state,.setu-meet-room .meet-transcribe-action[data-live=true] .meet-control-input{color:white}
.setu-meet-room .meet-control.meet-transcribe-action[data-live=true]:hover{background:var(--sf-teal-800)}
.setu-meet-room .meet-control,.setu-meet-room .meet-emoji{border:1px solid var(--sf-navy-700);background:var(--sf-navy-900);color:white;border-radius:var(--sf-radius-ctl);min-height:54px;padding:6px 10px;display:grid;place-items:center;align-content:center;gap:4px;font-size:11px;font-weight:600;white-space:nowrap}
.setu-meet-room .meet-control:hover,.setu-meet-room .meet-emoji:hover{background:var(--sf-navy-700)}
.setu-meet-room .meet-control[data-active=true]{background:var(--sf-navy-800);border-color:var(--sf-teal-400)}
.setu-meet-room .meet-control[aria-pressed=true]{color:var(--sf-teal-100)}
.setu-meet-room .meet-control.meet-hand-action[data-raised=true]{background:#ffe8a8;border-color:#ffd365;color:#33240a;box-shadow:inset 0 0 0 1px #ffd365}
.setu-meet-room .meet-control.meet-hand-action[data-raised=true]:hover{background:#ffda80}
.setu-meet-room .meet-control.meet-danger{background:var(--sf-danger-solid);border-color:var(--sf-danger-solid);color:white}
.setu-meet-room .meet-danger:hover{filter:brightness(.9)}
.setu-meet-room .meet-emojis{display:flex;gap:4px}
.setu-meet-room .meet-emoji{min-width:34px;min-height:40px;padding:5px;font-size:18px}
.setu-meet-room .meet-more-button{display:none}
.setu-meet-room .meet-present-note{font-size:10px;color:var(--sf-navy-100);width:100%;text-align:center}
.setu-meet-room .meet-ended{flex:1;display:grid;place-content:center;justify-items:center;text-align:center;gap:14px;min-height:0;overflow:auto;padding:22px}
.setu-meet-room .meet-ended>p,.setu-meet-room .meet-ended div p{color:var(--sf-text-secondary)}
.setu-meet-room .meet-ended a:not(.meet-button){color:var(--sf-text-accent);text-decoration:underline}
@media(max-width:799px){
 .setu-meet-room .meet-header{padding:8px 10px;gap:5px;flex-wrap:wrap}
 .setu-meet-room .meet-heading{gap:8px;flex:1 1 170px}
 .setu-meet-room .meet-header-actions{gap:8px;flex-wrap:wrap}
 .setu-meet-room .meet-emblem{width:34px;height:34px}
 .setu-meet-room .meet-title h1{font-size:15px;max-width:100%}
 .setu-meet-room .meet-brand,.setu-meet-room .meet-subtitle{font-size:10px}
 .setu-meet-room .meet-status-chip{font-size:11px}
 .setu-meet-room .meet-count-word{display:none}
 .setu-meet-room[data-joined=true] .meet-header-actions{gap:7px;justify-content:flex-end}
 .setu-meet-room .meet-elapsed{gap:4px;font-size:11px}
 .setu-meet-room .meet-elapsed-label{font-size:10px}
 .setu-meet-room .meet-elapsed svg{width:14px;height:14px}
 .setu-meet-room .meet-share-button{min-height:42px;font-size:12px;padding:5px 8px;font-weight:650}
 .setu-meet-room .meet-share-button svg{width:17px;height:17px}
 .setu-meet-room .meet-header-actions{row-gap:5px}
 .setu-meet-room .meet-settings-button{min-height:44px;font-size:12px;padding:5px 8px;gap:5px}
 .setu-meet-room .meet-settings-button svg{width:17px;height:17px}
 .setu-meet-room .meet-room-layout[data-panel-kind=settings] .meet-sidebar{max-height:76%;flex-basis:68%}
 .setu-meet-room .meet-device-block{padding:8px}
 .setu-meet-room .meet-device-field select{font-size:14px}
 .setu-meet-room .meet-banner,.setu-meet-room .meet-notice,.setu-meet-room .meet-waiting{padding:7px 10px;gap:8px}
 .setu-meet-room .meet-waiting{align-items:flex-start;flex-direction:column;gap:4px}
 .setu-meet-room .meet-waiting-list{max-width:100%;width:100%}
 .setu-meet-room .meet-prejoin{padding:12px;place-items:start center}
 .setu-meet-room .meet-prejoin-card{grid-template-columns:1fr;gap:15px;padding:12px;border-radius:var(--sf-radius-card)}
 .setu-meet-room .meet-preview{aspect-ratio:16/11}
 .setu-meet-room .meet-prejoin-details{text-align:center;gap:9px}
 .setu-meet-room .meet-field-label,.setu-meet-room .meet-invite-form{text-align:left}
 .setu-meet-room .meet-prejoin-details h2{font-size:25px}
 .setu-meet-room .meet-room-layout{flex-direction:column;padding:8px;gap:7px}
 .setu-meet-room .meet-stage{gap:5px}
 .setu-meet-room .meet-stage-head{gap:5px}
 .setu-meet-room .meet-hands-summary{min-height:25px;padding:3px 6px;font-size:11px;gap:5px}
 .setu-meet-room .meet-hands-summary svg{width:15px;height:15px}
 .setu-meet-room .meet-hand-toast{font-size:12px;padding:6px 9px;top:68px}
 .setu-meet-room [data-meet-hand]{top:5px;left:5px;padding:4px 6px;max-width:calc(100% - 10px);font-size:10px}
 .setu-meet-room [data-meet-hand]>span:first-child{font-size:12px}
 .setu-meet-room .meet-gallery[data-presenting=true] [data-meet-hand]>span:last-child{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
 .setu-meet-room .meet-stage-label{font-size:11px;margin-right:5px}
 .setu-meet-room .meet-stage-subtitle{font-size:10px}
 .setu-meet-room .meet-stage-toggle{padding:4px 7px;min-height:38px}
 .setu-meet-room .meet-gallery[data-count="2"][data-presenting="false"]:not([data-hide-tiles="true"]){grid-template-columns:1fr}
 .setu-meet-room .meet-gallery[data-count="5"][data-presenting="false"]:not([data-hide-tiles="true"]){grid-template-columns:repeat(2,minmax(0,1fr))}
 .setu-meet-room [data-meet-name],.setu-meet-room [data-meet-mic]{padding:4px 5px;bottom:5px;font-size:10px;max-width:calc(100% - 10px)}
 .setu-meet-room [data-meet-name]{left:5px}
 .setu-meet-room [data-meet-mic]{right:5px;bottom:auto;top:5px;font-size:9px}
 .setu-meet-room .meet-gallery[data-presenting="true"] [data-meet-mic]{display:none}
 .setu-meet-room .meet-sidebar{width:100%;max-height:50%;min-height:130px;flex:0 1 42%}
 .setu-meet-room .meet-sidebar-head{padding:3px 8px}
 .setu-meet-room .meet-sidebar-body{padding:9px}
 .setu-meet-room .meet-stage-foot{font-size:11px;min-height:18px}
 .setu-meet-room .meet-footer{padding:6px 8px max(7px,env(safe-area-inset-bottom));flex-direction:column;gap:4px}
 .setu-meet-room .meet-tools-main{order:3;width:100%;justify-content:space-between}
 .setu-meet-room .meet-tools-main .meet-control{flex:1;min-width:0;font-size:11px;padding:5px 3px;min-height:52px;white-space:normal;text-align:center}
 .setu-meet-room .meet-transcribe-slot{flex:1.38;min-width:0}
 .setu-meet-room .meet-transcribe-slot .meet-control{min-width:0;font-size:10px;padding:4px 3px;gap:2px}
 .setu-meet-room .meet-control-state,.setu-meet-room .meet-control-input{font-size:9px}
 .setu-meet-room .meet-state-compact{display:inline}
 .setu-meet-room .meet-state-full{display:none}
 .setu-meet-room .meet-tools-secondary{order:2;width:100%;justify-content:center;gap:4px}
 .setu-meet-room .meet-tools-secondary .meet-control{display:grid;flex:1;min-width:0;gap:2px;min-height:44px;padding:4px 3px;font-size:10px;white-space:normal;text-align:center;line-height:1.15}
 .setu-meet-room .meet-more-button{display:grid!important}
 .setu-meet-room .meet-tools-secondary svg{width:17px;height:17px}
 .setu-meet-room .meet-tools-extra{display:none}
 .setu-meet-room .meet-tools-extra[data-open="true"]{display:flex;width:100%;justify-content:center;flex-wrap:wrap;order:1}
 .setu-meet-room .meet-tools-extra .meet-control{display:flex;align-items:center;gap:5px;min-height:44px;font-size:11px}
 .setu-meet-room .meet-tools-extra .meet-emoji{min-width:44px;min-height:44px}
 .setu-meet-room .meet-present-note{order:4;line-height:1.25}
 .setu-meet-room .meet-sound{padding:5px 9px}
 .setu-meet-room .meet-sound>span{font-size:11px}
}
@media(max-height:500px) and (max-width:799px){
 .setu-meet-room .meet-header{padding:5px 8px}
 .setu-meet-room .meet-heading .meet-subtitle{display:none}
 .setu-meet-room .meet-room-layout{flex-direction:row}
 .setu-meet-room .meet-sidebar{max-height:none;min-height:0;flex:none;width:43%}
 .setu-meet-room .meet-tools-main .meet-control{min-height:45px}
}
`;
