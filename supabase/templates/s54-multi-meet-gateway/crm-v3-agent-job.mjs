import {runSelectivePreview} from './selective-entry-v3.mjs';

const callback='https://sjzfzloggabsmcuxktnl.supabase.co/functions/v1/setu-workspace-meet-v3/crm-transcript-worker';
const operations={'claim-selective-input':'claim','read-selective-input':'state',
  'selective-input-stopped':'stopped','finish-selective-input':'finalize'};
/** Called by the named preview agent's job entry only. No provider secret is
 * exposed to this client and metadata is never a network destination. */
export async function handleCrmV3TranscriptJob({job,stage,slotPurpose,providerOrigin,openMedia,openRecognition,fetcher=fetch,wait=ms=>new Promise(r=>setTimeout(r,ms))}){
 // LiveKit's free default slot is labeled production. Never infer permission
 // from that label: it is accepted only with the explicit preview-only marker.
 const allowed=stage==='production'&&slotPurpose==='multi-meet-v3-verified';
 if(!allowed||job?.agentName!=='setu-transcribe-v3'||!/^RM_[a-zA-Z0-9]{3,96}$/.test(job.roomSid??'')||
   typeof job.metadata!=='string'||job.metadata.length>1700)return false;
 let token;
 try{
  const parsed=JSON.parse(job.metadata);
  if(!parsed||Object.keys(parsed).length!==1||typeof parsed.capability!=='string'||
    !/^[A-Za-z0-9_-]{1,1500}\.[A-Za-z0-9_-]{43}$/.test(parsed.capability))return false;
  token=parsed.capability;
 }catch{return false;}
 let claim=null, attempted=false;
 async function call(payload){
  const op=operations[payload.action];
  if(!op)return payload.action==='selective-input-started'&&claim&&payload.attemptId===claim.attemptId&&payload.run===claim.providerRun;
  if(op==='claim'){if(attempted)throw Error('One worker claim per job');attempted=true;}
  else if(!claim||payload.attemptId!==claim.attemptId||payload.run!==claim.providerRun)return null;
  const data=op==='finalize'?{runId:claim.providerRun,stopRevision:payload.stopRevision,document:payload.document}:
    op==='stopped'?{runId:claim.providerRun,stopRevision:payload.stopRevision}:op==='state'?{runId:claim.providerRun}:{};
  const r=await fetcher(callback,{method:'POST',redirect:'error',cache:'no-store',
    signal:AbortSignal.timeout(op==='finalize'?16000:op==='state'?480:2200),
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,'X-Setu-Worker-Operation':op},
    body:JSON.stringify(data)});
  if(!r.ok){if(op==='claim')throw Error('Worker claim unavailable');return null;}
  const result=await r.json();
  if(op==='claim'){
   if(result?.roomSid!==job.roomSid||result?.providerOrigin!==providerOrigin)throw Error('Wrong capture room');
   claim=result;
  }
  return op==='finalize'?result?.saved===true:result;
 }
 return runSelectivePreview({providerOrigin,call,openMedia,openRecognition,wait,inputPolicy:'fresh-publication-v1'});
}
