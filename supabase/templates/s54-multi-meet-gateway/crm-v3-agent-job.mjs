import {randomUUID} from 'node:crypto';
import {runSelectivePreview} from './selective-entry-v3.mjs';

const callback='https://sjzfzloggabsmcuxktnl.supabase.co/functions/v1/setu-workspace-meet-v3/crm-transcript-worker';
const operations={'claim-selective-input':'claim','selective-input-started':'ready','read-selective-input':'state',
  'selective-input-stopped':'stopped','finish-selective-input':'finalize','discard-selective-input':'abandon'};
const safeStages=new Set(['claim','private-room-connect','ready','initial-authority','capture-authority','authority-unavailable','authority-transport','authority-expired','authority-denied','finalize','no-speech','complete']);
const safeResults=new Set(['start','retry','ok','failed']);
const defaultDiagnostic=event=>{process.stderr.write(JSON.stringify({event:'setu-v3-transcript-stage',...event})+'\n');};
/** Called by the named managed agent. No provider secret is exposed in logs
 * or used as a URL. A retry uses the same nonce, never another worker claim. */
export async function handleCrmV3TranscriptJob({job,stage,slotPurpose,providerOrigin,openMedia,openRecognition,fetcher=fetch,wait=ms=>new Promise(r=>setTimeout(r,ms)),diagnostic=defaultDiagnostic}){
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
 const report=(stage,result)=>{if(safeStages.has(stage)&&safeResults.has(result)){try{diagnostic({stage,result});}catch{}}};
 let claim=null,attempted=false;
 const claimRunId=randomUUID();
 async function request(op,data,ms){
  let r;try{r=await fetcher(callback,{method:'POST',redirect:'error',cache:'no-store',
    signal:AbortSignal.timeout(ms),
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,'X-Setu-Worker-Operation':op,'x-region':'us-west-2'},
    body:JSON.stringify(data)});}catch(error){if(op==='state')report('authority-transport','retry');throw error;}
  if(!r.ok){
    if(op==='state'){
      // This gateway intentionally uses 404 for hidden/changed state, so do
      // not infer permission from it. Pause and retry exact capability only.
      if(r.status===404||r.status===429||r.status>=500){report('authority-unavailable','retry');return null;}
      report('authority-denied','failed');return {invalid:true};
    }
    return null;
  }
  return r.json();
 }
 async function call(payload){
  const op=operations[payload.action];
  if(!op)return null;
  if(op==='claim'){
   if(attempted)throw Error('One worker claim per job');
   attempted=true;
   // A response can be lost after the database committed the claim. Both
   // attempts carry one stable nonce, and the gateway rejects a rival worker.
   for(let i=0;i<2;i++){
    try{
     const result=await request(op,{runId:claimRunId},5500);
     if(result){
      if(result.roomSid!==job.roomSid||result.providerOrigin!==providerOrigin||result.providerRun!==claimRunId)return null;
      claim=result;return result;
     }
    }catch{}
    if(i===0){report('claim','retry');await new Promise(r=>setTimeout(r,200));}
   }
   return null;
  }
  if(!claim||payload.attemptId!==claim.attemptId||payload.run!==claim.providerRun)return null;
  const data=op==='finalize'?{runId:claim.providerRun,stopRevision:payload.stopRevision,document:payload.document}:
    op==='stopped'?{runId:claim.providerRun,stopRevision:payload.stopRevision}:{runId:claim.providerRun};
  if(op==='ready'){
   for(let i=0;i<2;i++){
    try{if(await request(op,data,3500)===true)return true;}catch{}
    if(i===0){report('ready','retry');await new Promise(r=>setTimeout(r,150));}
   }
   return false;
  }
  const result=await request(op,data,op==='finalize'?16000:op==='state'?3800:2200);
  return op==='finalize'?result?.saved===true:result;
 }
 return runSelectivePreview({providerOrigin,call,openMedia,openRecognition,wait,inputPolicy:'fresh-publication-v1',report});
}
