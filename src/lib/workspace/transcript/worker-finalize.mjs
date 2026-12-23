import {canonicalTranscript} from './drive-guru.mjs';

const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,125}$/.test(x);
const objectId=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const fields=['organizationId','organizerId','meetingId','roomId','attemptId','providerRun','stopRevision'];
const same=(a,b,keys)=>a&&b&&keys.every(k=>a[k]===b[k]);

// This is a worker-only integration port. The caller must authenticate the
// worker before constructing it. readStopped and reserve must select the
// immutable dispatcher claim and stop revision even if the live room is gone;
// browser data is never used to choose a Drive owner.
export function finalizeWorkerTranscript({readStopped,reserve,commit,drive,now=Date.now,maxEndMs=85e3}){
 return async (identity,document)=>{
  try{
   if(!id(identity?.attemptId)||!id(identity?.providerRun)||!positive(identity.stopRevision))return null;
   const key={attemptId:identity.attemptId,providerRun:identity.providerRun,stopRevision:identity.stopRevision};
   const body=canonicalTranscript(document,{maxEndMs});
   if(!body)return null;
   const stopped=await readStopped(key);
   if(!same(stopped,key,Object.keys(key))||!['stopped','reserved','saved'].includes(stopped.phase)||
       ![stopped.organizationId,stopped.organizerId,stopped.meetingId].every(objectId)||
       !/^RM_[A-Za-z0-9]{3,96}$/.test(stopped.roomId??'')||!positive(stopped.finishUntil)||now()>=stopped.finishUntil||
       stopped.sha256&&stopped.sha256!==body.sha256)return null;
   if(stopped.phase==='saved')return objectId(stopped.objectId)&&stopped.sha256===body.sha256?{objectId:stopped.objectId}:null;
   const claimed=await reserve(stopped,body.sha256);
   if(!same(claimed,stopped,fields)||claimed.phase!=='reserved'||claimed.sha256!==body.sha256||
       claimed.finishUntil!==stopped.finishUntil||now()>=claimed.finishUntil)return null;
   const receipt=await drive.saveVerified(claimed,document);
   if(!same(receipt,claimed,fields.filter(k=>k!=='attemptId'))||receipt.sha256!==claimed.sha256||
     !objectId(receipt.objectId)||receipt.permission!=='owner-only'||receipt.privateNamespace!==true||
     receipt.folder!=='Meetings'||receipt.kind!=='meeting-transcript'||now()>=claimed.finishUntil)return null;
   return await commit(claimed,receipt)===true?{objectId:receipt.objectId}:null;
  }catch{return null;}
 };
}
