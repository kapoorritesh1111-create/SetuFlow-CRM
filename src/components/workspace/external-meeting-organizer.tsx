'use client';

import {useEffect,useRef,useState,type ReactNode,type ComponentProps} from 'react';

import {OrganizerTranscriptActions} from './organizer-transcript-actions';
import {prepareOrganizerMeetingEnd} from './organizer-transcript-finish';

type Guest={id:string;name:string;status:'waiting'|'admitted'|'declined'|'revoked'};
type Media={join:(url:string,token:string)=>Promise<()=>void>};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const secret=/^#invite=[A-Za-z0-9_-]{43}$/;
const jwt=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const button='min-h-11 rounded-ctl border border-line bg-surface-1 px-3 py-2 text-sm font-semibold text-content-primary hover:bg-surface-2 disabled:opacity-50';

export function validExternalInvite(value:unknown,guestOrigin:string,eventId:string){
  if(typeof value!=='string'||!uuid.test(eventId))return null;
  try{
    const target=new URL(value);
    if(target.protocol!=='https:'||target.origin!==guestOrigin||target.username||target.password||
      target.pathname!=='/join/'+eventId||target.search||!secret.test(target.hash))return null;
    return target.href;
  }catch{return null;}
}
function validGuest(value:unknown):value is Guest{
  if(!value||typeof value!=='object')return false;
  const g=value as Partial<Guest>;
  return typeof g.id==='string'&&uuid.test(g.id)&&typeof g.name==='string'&&g.name.length<=120&&
    (g.status==='waiting'||g.status==='admitted'||g.status==='declined'||g.status==='revoked');
}

// Mount only after the protected server render independently verifies this
// exact active organizer and room. The internal meeting link stays separate.
export function ExternalMeetingOrganizer({
  eventId,guestOrigin,providerOrigin,media,preview,stage,controls,people=[],transcription,allowManualInvite=false,
}:{
  eventId:string;guestOrigin:string;providerOrigin:string;media:Media;allowManualInvite?:boolean;preview?:ReactNode;stage?:ReactNode;controls?:ReactNode;people?:readonly {id:string;name:string;local:boolean}[];transcription?:ComponentProps<typeof OrganizerTranscriptActions>['port'];
}){
  const [queue,setQueue]=useState<Guest[]>([]);
  const [pending,setPending]=useState(false),[enabled,setEnabled]=useState(false);
  const [joined,setJoined]=useState(false),[closed,setClosed]=useState(false),[closingPending,setClosingPending]=useState(false);
  const [status,setStatus]=useState(''),[manualLink,setManualLink]=useState(''),[sheet,setSheet]=useState(false),[leaveMenu,setLeaveMenu]=useState(false),[left,setLeft]=useState(false),[retryAccess,setRetryAccess]=useState<string|null>(null);
  const connected=useRef<(()=>void)|null>(null),mounted=useRef(false),busy=useRef(false);
  const endpoint='/api/workspace/meet-guest/'+eventId;

  async function request(action:string,guestId?:string,signal?:AbortSignal){
    if(!uuid.test(eventId))return null;
    const response=await fetch(endpoint,{method:'POST',credentials:'same-origin',cache:'no-store',signal,
      headers:{'Content-Type':'application/json'},body:JSON.stringify(guestId?{action,guestId}:{action})});
    if(!response.ok)return null;
    return response.json().catch(()=>null);
  }
  useEffect(()=>{mounted.current=true;return ()=>{
    mounted.current=false;connected.current?.();connected.current=null;busy.current=false;
  };},[]);
  useEffect(()=>{
    if(!enabled||closed)return;
    let active=true;
    let next:ReturnType<typeof setTimeout>;
    const signal=new AbortController();
    async function refresh(){
      try{
        const result=await request('list',undefined,signal.signal);
        if(active&&Array.isArray(result?.guests))setQueue(result.guests.filter(validGuest).slice(0,1));
      }catch { /* The next poll can recover without disturbing the room. */ }
      if(active)next=setTimeout(refresh,2500);
    }
    void refresh();
    return ()=>{active=false;signal.abort();clearTimeout(next);};
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[enabled,closed,eventId]);

  async function action(task:()=>Promise<void>,failure='Couldn’t complete that action. Try again.'){
    if(busy.current)return;
    busy.current=true;setPending(true);setStatus('');
    try{await task();}
    catch {if(mounted.current)setStatus(failure);}
    finally{busy.current=false;if(mounted.current)setPending(false);}
  }
  function copy(){
    void action(async()=>{
      setManualLink('');
      const result=await request('issue'),link=validExternalInvite(result?.link,guestOrigin,eventId);
      if(!link){setStatus('No external invite is available for this test. You may already have a link for this meeting.');return;}
      setEnabled(true);
      try{await navigator.clipboard.writeText(link);setStatus('Guest link copied. It expires in five minutes or when the meeting ends.');}
      catch{setManualLink(link);setStatus('Copy the guest link below. It can be used once.');}
    });
  }
  function join(){
    void action(async()=>{
      const result=await request('host-token');
      if(!/^wss:\/\/[a-z0-9][a-z0-9-]*\.livekit\.cloud$/.test(providerOrigin)||result?.url!==providerOrigin||
        typeof result.token!=='string'||result.token.length>16384||!jwt.test(result.token)){
        setStatus('The meeting isn’t available. Try opening a fresh meeting.');return;
      }
      const disconnect=await media.join(providerOrigin,result.token);
      if(!mounted.current){disconnect();return;}
      connected.current?.();
      connected.current=disconnect;setJoined(true);setLeft(false);setEnabled(true);setStatus('You’re in the meeting.');
    },'Couldn’t connect to the call. Check your connection and try again.');
  }
  function moderate(actionName:'admit'|'decline'|'revoke',guest:Guest){
    void action(async()=>{
      const result=await request(actionName,guest.id);
      if(!result||!['admitted','declined','revoked'].includes(result.status)){
        setStatus('That request is no longer available.');return;
      }
      setQueue(items=>items.map(row=>row.id===guest.id?{...row,status:result.status}:row));
      setRetryAccess(actionName==='admit'&&result.accessReady===false?guest.id:null);
      setStatus(result.disconnectPending?'Re-entry is blocked. Try removing again to finish disconnecting the guest.':
        actionName==='admit'?(result.accessReady===false?'Guest admitted, but their join pass is not ready. Select Retry guest access.':'Guest admitted.'):actionName==='decline'?'Guest declined.':'Guest removed.');
    });
  }
  function refreshAccess(guest:Guest){
    void action(async()=>{
      const result=await request('refresh-access',guest.id);
      if(result?.accessReady)setRetryAccess(null);
      setStatus(result?.accessReady?'Guest access restored.':'No new pass was issued. Try again when the guest asks to rejoin.');
    });
  }
  function leaveSelf(){
    connected.current?.();connected.current=null;
    setJoined(false);setLeft(true);setEnabled(false);setSheet(false);setLeaveMenu(false);setManualLink('');
    setStatus('You left. The meeting stays open for the other participants.');
  }
  function finish(){
    if(!closed&&!window.confirm('Leave and end this meeting for everyone?'))return;
    void action(async()=>{
      let transcriptEnd:Awaited<ReturnType<typeof prepareOrganizerMeetingEnd>>='not-requested';
      if(!closed&&transcription){
        transcriptEnd=await prepareOrganizerMeetingEnd(transcription,()=>mounted.current,()=>setStatus('Saving the private transcript before ending the call…'));
        if(transcriptEnd==='cancelled'||!mounted.current)return;
        if(transcriptEnd==='pending'||transcriptEnd==='unavailable'){
          setStatus(transcriptEnd==='pending'?'The transcript isn’t ready yet. The call is still open. Try ending it again in a moment.':
            'Couldn’t verify the transcript status. Your call is still open.');
          return;
        }
      }
      const result=await request('finish');
      if(!mounted.current)return;
      if(result?.closed!==true){setStatus('Couldn’t verify that this room closed.');return;}
      connected.current?.();connected.current=null;setJoined(false);
      setLeaveMenu(false);setClosed(true);setClosingPending(result.disconnectPending===true);setQueue([]);setManualLink('');
      setStatus(result.disconnectPending?'New joins are blocked. Retry ending the call to finish disconnecting media.':transcriptEnd==='saved'?'Meeting ended. Transcript saved privately in Drive.':
        transcriptEnd==='not-saved'?'Meeting ended. No transcript was saved.':'Meeting ended.');
    });
  }
  const waiting=queue.filter(g=>g.status==='waiting');
  const connectedGuests=people.filter(p=>!p.local);
  const inCall=joined&&!closed;
  function guestActions(guest:Guest){
    return <>
      {guest.status==='waiting'&&<>
        <button type="button" className={button} disabled={pending} onClick={()=>moderate('admit',guest)}>Admit</button>
        <button type="button" className={button} disabled={pending} onClick={()=>moderate('decline',guest)}>Decline</button>
      </>}
      {guest.status==='admitted'&&retryAccess===guest.id&&
        <button type="button" className={button} disabled={pending} onClick={()=>refreshAccess(guest)}>Retry guest access</button>}
      {(guest.status==='admitted'||guest.status==='revoked')&&
        <button type="button" className={button} disabled={pending} onClick={()=>moderate('revoke',guest)}>
          {guest.status==='revoked'?'Retry remove':'Remove guest'}
        </button>}
    </>;
  }
  return <section aria-label="SETU Meet" className="mx-auto flex w-full max-w-6xl flex-col gap-3 px-3 pb-4 pt-3 text-content-primary sm:px-6">
    <header className="flex items-center justify-between gap-3">
      <div><h1 className="text-xl font-semibold">SETU Meet</h1>{inCall&&<p className="text-sm text-content-secondary">In meeting</p>}</div>
      {joined&&!closed&&<button type="button" className={button} aria-expanded={sheet}
        aria-controls="meet-people" onClick={()=>setSheet(v=>!v)}>People ({1+connectedGuests.length}){waiting.length>0&&<span className="ml-2 rounded-ctl bg-warning-bg px-2 py-1 text-xs text-warning-fg">{waiting.length} waiting</span>}</button>}
    </header>
    {!closed&&!joined&&<div className="grid gap-5 rounded-card bg-surface-1 p-4 sm:grid-cols-2 sm:p-6">
      {preview}
      <div className="space-y-3 self-center">
        <h2 className="text-lg font-semibold">Ready to join?</h2>
        <p className="text-sm text-content-secondary">Check your camera. Your microphone starts muted.</p>
        <button type="button" className={button} disabled={pending} onClick={join}>{pending?'Connecting…':left?'Rejoin meeting':'Start meeting'}</button>
      </div>
    </div>}
    {joined&&!closed&&waiting.length>0&&<div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-warning-border bg-warning-bg p-3 text-warning-fg" aria-live="polite">
      <span className="break-words font-semibold">{waiting[0]!.name} is waiting to join</span>
      <div className="flex flex-wrap gap-2">{guestActions(waiting[0]!)}</div>
    </div>}
    <div hidden={!inCall}>{stage}</div>
    {joined&&!closed&&sheet&&<aside id="meet-people" aria-label="People" className="fixed inset-x-0 bottom-0 z-20 max-h-[55vh] overflow-y-auto rounded-t-card border border-line bg-surface-1 p-4 shadow-xl sm:static sm:max-h-none sm:rounded-card">
      <div className="flex items-center justify-between"><h2 className="font-semibold">People</h2><button type="button" className={button} onClick={()=>setSheet(false)}>Close people</button></div>
      <ul className="py-2 text-sm" aria-label="Connected participants">
        <li>You (host)</li>
        {connectedGuests.map(person=><li key={person.id}>{person.name}</li>)}
      </ul>
      {queue.length>0&&<ul className="space-y-2">{queue.map(guest=><li key={guest.id} className="flex flex-wrap items-center gap-2 text-sm">
        <span className="break-all font-semibold">{guest.name}</span><span className="text-content-secondary">{guest.status}</span>
        {guest.status!=='waiting'&&guestActions(guest)}
      </li>)}</ul>}
    </aside>}
    <footer className={inCall?'sticky bottom-0 z-10 rounded-card border border-line bg-surface-1 p-2 shadow-lg sm:p-3':undefined}>
      {inCall&&<div role="group" aria-label="Call controls" className="flex flex-wrap items-center gap-2">
        {controls}
        {allowManualInvite&&<button type="button" className={button} disabled={pending} onClick={copy}>Copy guest link</button>}
        <button type="button" className={button} disabled={pending} aria-expanded={leaveMenu}
          aria-controls="meet-host-actions" onClick={()=>setLeaveMenu(v=>!v)}>Host actions</button>
        <button type="button" className={button+' border-danger-border bg-danger-bg text-danger-fg sm:ml-auto'} disabled={pending} onClick={leaveSelf}>Leave call</button>
      </div>}
      <OrganizerTranscriptActions port={transcription} joined={inCall} ended={closed&&!closingPending} closing={pending}/>
      {inCall&&leaveMenu&&<div id="meet-host-actions" role="group" aria-label="Host actions" className="mt-2 border-t border-line pt-2">
        <button type="button" className={button+' border-danger-border text-danger-fg'} disabled={pending} onClick={finish}>End for everyone</button>
      </div>}
      {manualLink&&inCall&&<label className="mt-2 block text-sm">Guest link
        <input readOnly value={manualLink} onFocus={event=>event.currentTarget.select()} className="min-h-11 w-full rounded-ctl border border-line bg-surface-1 px-3"/>
      </label>}
    </footer>
    {closed&&closingPending&&<button type="button" className={button} disabled={pending} onClick={finish}>Retry ending call</button>}
    <p role="status" className="text-sm text-content-secondary">{status}</p>
  </section>;
}
