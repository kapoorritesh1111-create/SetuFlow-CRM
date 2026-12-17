import type {OrganizerTranscriptPort,OrganizerTranscriptState} from './organizer-transcript-port';

type Result = 'saved'|'not-requested'|'not-saved'|'pending'|'unavailable'|'cancelled';
const terminal=(state:OrganizerTranscriptState|null):Result|null=>{
  if(state?.phase==='saved')return 'saved';
  if(state?.phase==='off')return 'not-requested';
  if(state?.phase==='discarded'||state?.phase==='expired')return 'not-saved';
  return null;
};

/** Close the room only after automatic stop reaches a confirmed terminal state.
 * A timed-out stop may already have committed: reconcile by reading, never by
 * issuing an additional stop within the same action. */
export async function prepareOrganizerMeetingEnd(
  port: Pick<OrganizerTranscriptPort,'read'|'stop'>,
  active:()=>boolean,
  onWaiting:()=>void,
  wait:(ms:number)=>Promise<void> = ms=>new Promise(resolve=>setTimeout(resolve,ms)),
  now:()=>number = performance.now.bind(performance),
):Promise<Result>{
  const deadline=now()+18_000;
  if(!active())return 'cancelled';
  const initial=await port.read().catch(()=>null);
  if(!active())return 'cancelled';
  if(!initial)return 'unavailable';
  const done=terminal(initial);
  if(done)return done;
  onWaiting();
  if((initial.phase==='capturing'||initial.phase==='awaiting')){
    const stopped=await port.stop().catch(()=>null);
    if(!active())return 'cancelled';
    const result=terminal(stopped);
    if(result&&result!=='not-requested')return result;
  }
  for(let checks=0;checks<12&&now()<deadline;checks++){
    await wait(1_250);
    if(!active())return 'cancelled';
    if(now()>=deadline)break;
    const state=await port.read().catch(()=>null);
    if(!active())return 'cancelled';
    const result=terminal(state);
    if(result&&result!=='not-requested')return result;
  }
  return 'pending';
}
