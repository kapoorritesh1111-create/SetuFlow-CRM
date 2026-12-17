'use client';

type Pending='off'|'awaiting'|'capturing'|'stopping'|'stopped'|'reserved'|'discarded'|'expired';
export type OrganizerTranscriptState={phase:Pending;expiresAt?:number}|{
  phase:'saved';driveId:string;
};
export type OrganizerTranscriptPort={
  read:()=>Promise<OrganizerTranscriptState|null>;
  start:()=>Promise<OrganizerTranscriptState|null>;
  stop:()=>Promise<OrganizerTranscriptState|null>;
  reopen?:(driveId:string)=>Promise<{speaker:string;text:string}[]|null>;
};
const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export function createOrganizerTranscriptPort(eventId:string,send=fetch):OrganizerTranscriptPort|null{
  if(!id.test(eventId))return null;
  async function post(path:string,body:object){
    try{
      const r=await send(path,{method:'POST',credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',
        signal:AbortSignal.timeout(4500)});
      return r.ok&&r.headers.get('content-type')?.includes('application/json')?await r.json():null;
    }catch{return null;}
  }
  const action=async (verb:'status'|'start'|'stop'):Promise<OrganizerTranscriptState|null>=>{
    const state=await post('/api/workspace/meet-guest/'+eventId,{action:'transcript-'+verb});
    if(state?.phase==='saved'&&typeof state.driveId==='string'&&id.test(state.driveId))
      return {phase:'saved',driveId:state.driveId};
    if(!['off','awaiting','capturing','stopping','stopped','reserved','discarded','expired'].includes(state?.phase))return null;
    const expiresAt=typeof state.expiresAt==='number'&&Number.isSafeInteger(state.expiresAt)?state.expiresAt:undefined;
    return {phase:state.phase,expiresAt};
  };
  return {read:()=>action('status'),start:()=>action('start'),stop:()=>action('stop'),async reopen(driveId){
    if(!id.test(driveId))return null;
    const doc=await post('/api/workspace/drive/meeting-transcripts',{action:'reopen',objectId:driveId});
    if(doc?.id!==driveId||!Array.isArray(doc.lines)||doc.lines.length>1000)return null;
    const lines=[];
    for(const line of doc.lines){
      if(typeof line?.speaker!=='string'||typeof line?.text!=='string'||line.speaker.length>100||line.text.length>4000)return null;
      lines.push({speaker:line.speaker,text:line.text});
    }
    return lines;
  }};
}
