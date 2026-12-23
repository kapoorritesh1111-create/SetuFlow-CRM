'use client';

type Pending='off'|'awaiting'|'capturing'|'stopping'|'stopped'|'reserved'|'discarded'|'expired';
export type OrganizerTranscriptState={phase:Pending;expiresAt?:number}|{
  phase:'saved';driveId:string;
};
export type TranscriptLine={speaker:string;text:string;startMs:number;endMs:number};
export type TranscriptDraft={summary:string;highlights:string[];evidence:number[]};
export type OrganizerTranscriptPort={
  read:()=>Promise<OrganizerTranscriptState|null>;
  start:()=>Promise<OrganizerTranscriptState|null>;
  stop:()=>Promise<OrganizerTranscriptState|null>;
  reopen?:(driveId:string)=>Promise<TranscriptLine[]|null>;
  summarize?:(driveId:string,mode:'summary'|'analysis')=>Promise<TranscriptDraft|null>;
};
const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export function createOrganizerTranscriptPort(eventId:string,send=fetch):OrganizerTranscriptPort|null{
  if(!id.test(eventId))return null;
  async function post(path:string,body:object,timeout=4500){
    try{
      const r=await send(path,{method:'POST',credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',
        signal:AbortSignal.timeout(timeout)});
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
    if(doc?.id!==driveId||doc.timing!=='estimated'||!Array.isArray(doc.lines)||doc.lines.length>1000)return null;
    const lines=[];
    for(const line of doc.lines){
      if(typeof line?.speaker!=='string'||typeof line?.text!=='string'||line.speaker.length>100||line.text.length>4000||
        !Number.isSafeInteger(line.startMs)||!Number.isSafeInteger(line.endMs)||line.startMs<0||line.endMs<=line.startMs||line.endMs>85_000)return null;
      lines.push({speaker:line.speaker,text:line.text,startMs:line.startMs,endMs:line.endMs});
    }
    return lines;
  },async summarize(driveId,mode){
    if(!id.test(driveId)||!['summary','analysis'].includes(mode))return null;
    const d=await post('/api/workspace/drive/meeting-transcripts',{action:'guru-draft',objectId:driveId,mode},18000);
    const v=d?.draft;
    if(d?.requiresReview!==true||d.sent!==false||typeof v?.summary!=='string'||!v.summary||v.summary.length>2000||
      !Array.isArray(v.highlights)||v.highlights.length>12||v.highlights.some((x:unknown)=>typeof x!=='string'||!x||x.length>500)||
      !Array.isArray(v.evidence)||v.evidence.length===0||v.evidence.length>20||
      !v.evidence.every((n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0&&n<=1000))return null;
    return {summary:v.summary,highlights:v.highlights,evidence:v.evidence};
  }};
}
