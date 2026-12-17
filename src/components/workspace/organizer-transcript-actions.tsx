'use client';
import {useEffect,useRef,useState} from 'react';
import type {OrganizerTranscriptPort,OrganizerTranscriptState} from './organizer-transcript-port';

const actionClass='min-h-11 rounded-ctl border border-line bg-surface-1 px-3 py-2 text-sm font-semibold disabled:opacity-50';
export function OrganizerTranscriptActions({port,joined,ended,closing=false}:{port?:OrganizerTranscriptPort;joined:boolean;ended:boolean;closing?:boolean}){
  const [state,setState]=useState<OrganizerTranscriptState|null>(null),[busy,setBusy]=useState(false);
  const [failure,setFailure]=useState(''),[lines,setLines]=useState<{speaker:string;text:string}[]|null>(null);
  const requestVersion=useRef(0),pending=useRef(false);
  useEffect(()=>{
    if(!port||(!joined&&!ended))return;
    const activePort=port;
    let mounted=true,timer:ReturnType<typeof setTimeout>|undefined;
    async function refresh(){
      if(!pending.current){
        const serial=++requestVersion.current;
        const next=await activePort.read().catch(()=>null);
        if(mounted&&serial===requestVersion.current&&!pending.current)
          setState(previous=>next??(ended&&previous?.phase==='saved'?previous:null));
      }
      if(mounted)timer=setTimeout(refresh,1500);
    }
    void refresh();
    return ()=>{mounted=false;clearTimeout(timer);requestVersion.current++;};
  },[port,joined,ended]);

  async function control(verb:'start'|'stop'){
    if(!port||!joined||closing||pending.current||(verb==='start'?state?.phase!=='off':state?.phase!=='capturing'&&state?.phase!=='awaiting'))return;
    const serial=++requestVersion.current;
    pending.current=true;setBusy(true);setFailure('');
    try{
      const next=await port[verb]();
      if(serial!==requestVersion.current)return;
      const accepted=verb==='start'?(next?.phase==='capturing'||next?.phase==='awaiting'):
        next?.phase==='discarded'||next?.phase==='stopping'||next?.phase==='stopped'||next?.phase==='reserved'||next?.phase==='saved';
      if(accepted&&next)setState(next);
      else setFailure(verb==='start'?'Couldn’t start transcription. The call can continue.':
        'Stop was not confirmed. Your call is still available.');
    }catch{
      if(serial===requestVersion.current)setFailure('Couldn’t confirm the transcription change. Your call is unchanged.');
    }finally{pending.current=false;setBusy(false);}
  }

  async function reopen(){
    if(!port?.reopen||state?.phase!=='saved'||pending.current)return;
    const serial=++requestVersion.current;
    pending.current=true;setBusy(true);setFailure('');
    try{
      const next=await port.reopen(state.driveId);
      if(serial===requestVersion.current){setLines(next);if(!next)setFailure('Couldn’t open the private transcript.');}
    }catch{if(serial===requestVersion.current)setFailure('Couldn’t open the private transcript.');}
    finally{pending.current=false;setBusy(false);}
  }

  if(!port||(!joined&&!ended))return null;
  return <aside aria-label="Meeting transcript" className={joined?"mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-2 text-sm":"flex flex-wrap items-center gap-2 text-sm"}>
    {joined&&!state&&<p role="status">Checking transcription…</p>}
    {joined&&state?.phase==='off'&&<button className={actionClass} disabled={busy||closing} type="button" onClick={()=>void control('start')}>
      {busy?'Starting transcript…':'Start transcription'}
    </button>}
    {joined&&state?.phase==='awaiting'&&<><p role="status">Connecting transcription…</p>
      <button className={actionClass} disabled={busy||closing} type="button" onClick={()=>void control('stop')}>Cancel transcription</button></>}
    {joined&&state?.phase==='capturing'&&<>
      <p role="status">Transcription is on. No audio or video is saved.</p>
      <p>A guest’s speech is included only after they acknowledge the notice.</p>
      <button className={actionClass} disabled={busy||closing} type="button" onClick={()=>void control('stop')}>{busy?'Stopping transcript…':'Stop transcription'}</button>
    </>}
    {(state?.phase==='stopping'||state?.phase==='stopped'||state?.phase==='reserved')&&<p role="status">Finishing transcript…</p>}
    {(state?.phase==='discarded'||state?.phase==='expired')&&<p role="alert">Transcript not saved.</p>}
    {state?.phase==='saved'&&<p role="status">Transcript saved privately.{' '}
      {port.reopen&&<button className={actionClass} disabled={busy||closing} type="button" onClick={()=>void reopen()}>Open transcript</button>}{' '}
      <a href="/mail/workspace/drive">Open Drive</a></p>}
    {lines&&<ul aria-label="Private transcript" className={joined?"mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-2 text-sm":"flex flex-wrap items-center gap-2 text-sm"}>
      {lines.map((line,i)=><li key={i}><strong>{line.speaker}:</strong> {line.text}</li>)}
    </ul>}
    {failure&&<p role="alert">{failure}</p>}
  </aside>;
}
