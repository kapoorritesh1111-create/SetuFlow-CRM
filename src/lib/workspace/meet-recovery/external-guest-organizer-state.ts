import type {HostInputOperation} from './external-guest-http';
import type {ExternalGuestRoom,ExternalGuestRow,ExternalGuestRemoval,ExternalGuestStore} from './external-guest-admission';
const endpoint='https://sjzfzloggabsmcuxktnl.supabase.co/functions/v1/setu-workspace-guest-pilot-state';
export type HostTranscriptState={phase:'off'|'awaiting'|'capturing'|'stopping'|'stopped'|'reserved'|'discarded'|'expired';expiresAt?:number}|
  {phase:'saved';driveId:string};
export type HostTranscriptOperation='status'|'start'|'stop';
const objectId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export function mayEndWithTranscript(state:HostTranscriptState|null){
  return state?.phase==='off'||state?.phase==='saved'||state?.phase==='discarded'||state?.phase==='expired';
}
function safeTranscriptState(response:unknown):HostTranscriptState|null{
  if(!response||typeof response!=='object')return null;
  const row=response as {phase?:string;expiresAt?:unknown;driveId?:unknown};
  const phase=row.phase;
  if(phase==='saved')return typeof row.driveId==='string'&&objectId.test(row.driveId)?{phase,driveId:row.driveId}:null;
  if(phase!=='off'&&phase!=='awaiting'&&phase!=='capturing'&&phase!=='stopping'&&phase!=='stopped'&&phase!=='reserved'&&phase!=='discarded'&&phase!=='expired')return null;
  return typeof row.expiresAt==='number'&&Number.isSafeInteger(row.expiresAt)?{phase,expiresAt:row.expiresAt}:{phase};
}
const signed=/^[A-Za-z0-9_-]{1,1200}\.[A-Za-z0-9_-]{1,3200}\.[A-Za-z0-9_-]{1,1300}$/;
export function organizerState(oidc:string,eventId:string){
  if(!signed.test(oidc))throw Error('No signed preview workload');
  async function call(operation:string,input:Record<string,unknown>={}){
    const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+oidc},
      body:JSON.stringify({eventId,operation,input}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw Error('Private rehearsal state unavailable');
    return response.json() as Promise<unknown>;
  }
  const deny=async()=>{throw Error('Guest action unavailable to organizer');};
  const store:ExternalGuestStore={
    issue:async(scope,id,ticketHash,expiresAt,max)=>max===1&&await call('issue',{scope,id,ticketHash,expiresAt})===true,
    redeem:deny,guest:deny,
    list:async(scope)=>await call('list',{scope}) as ExternalGuestRow[],
    transition:async(scope,id,_now,next)=>await call('decide',{scope,id,next})===true,
    revoke:async(scope,id)=>await call('revoke',{scope,id}) as ExternalGuestRemoval|null,
    confirmRemoved:async(scope,id)=>await call('confirm_removed',{scope,id})===true,
  };
  return {store,
    reserveCalendarMail:async(input:{reservationId:string;recipient:string;ticketHash:string})=>
      await call('calendar_mail_reserve',input)===true,
    issueHostMedia:async(displayName:string)=>{
      const v=await call('crm_host_grant',{displayName});
      if(!v||typeof v!=='object')return null;
      const {url,token}=v as {url:unknown;token:unknown};
      return typeof url==='string'&&typeof token==='string'&&token.length<=16384&&signed.test(token)?{url,token}:null;
    },
    issueGuestMedia:async(id:string)=>await call('crm_guest_grant',{id})===true,
    disconnectGuestMedia:async(id:string)=>await call('crm_guest_disconnect',{id})===true,
    disconnectRoomMedia:async()=>await call('crm_room_disconnect')===true,
    hostTranscriptInput:(operation:HostInputOperation,input:Record<string,unknown>)=>call('transcript_host_input_'+operation,input),
    transcript:async(operation:HostTranscriptOperation)=>
      safeTranscriptState(await call('transcript_host_'+operation)),publish:async(id:string,token:string,expiresAt:number)=>await call('publish_join',{id,token,expiresAt})===true,room:async()=>await call('room') as (ExternalGuestRoom&{mediaClosed:boolean})|null,
    close:async()=>await call('close') as {closed:true;mediaClosed:boolean}|null,
    confirmClosed:async()=>await call('confirm_closed')===true};
}
