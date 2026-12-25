import {createHmac,createHash,timingSafeEqual,randomUUID} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {finalizeWorkerTranscript} from '../../../src/lib/workspace/transcript/worker-finalize.mjs';
const uid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const note='transcription-notice-v1';
const sid=x=>typeof x==='string'&&/^PA_[A-Za-z0-9]{3,96}$/.test(x);
const track=x=>typeof x==='string'&&/^TR_[A-Za-z0-9]{3,96}$/.test(x);
const shape=(x,keys)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const progressKeys=['frames','nonzeroFrames','authorityFresh','authorityStale','hidden','transport','skew','denied','elapsedMs'];
const validProgress=x=>shape(x,progressKeys)&&progressKeys.every(k=>Number.isSafeInteger(x[k])&&x[k]>=0&&x[k]<=(k==='elapsedMs'?2_100_000:1_000_000))&&x.nonzeroFrames<=x.frames;
const quietProgress=x=>console.info(JSON.stringify(x));
const hash=x=>createHash('sha256').update(x).digest('hex');
const epoch=(sid,attempt)=>{const a=hash(attempt+':'+sid);return a.slice(0,8)+'-'+a.slice(8,12)+'-4'+a.slice(13,16)+'-8'+a.slice(17,20)+'-'+a.slice(20,32);};
const cleanName=(x,fallback)=>typeof x==='string'&&x.length<=64&&x.trim()&&!/[\p{C}\p{Zl}\p{Zp}@]/u.test(x)?x.trim():fallback;
export function multiTranscriptControl({rpc,provider,callProvider,secret,submit,driveFor,enabled=()=>false,now=Date.now,diagnostic=quietProgress}){
 if(!secret||secret.length<20)return null;
 const seal=x=>createHmac('sha256',secret).update('setu-meet-v3-worker\0'+x).digest();
 function sign(x){const a=Buffer.from(JSON.stringify(x)).toString('base64url');return a+'.'+seal(a).toString('base64url');}
 function verify(s,finish=false){
  try{if(typeof s!=='string'||!s.match(/^[A-Za-z0-9_-]{1,1500}\.[A-Za-z0-9_-]{43}$/))return null;
   const [a,b]=s.split('.'),sig=Buffer.from(b,'base64url');if(sig.length!==32||!timingSafeEqual(sig,seal(a)))return null;
   const x=JSON.parse(Buffer.from(a,'base64url').toString());
   if(!shape(x,['eventId','organizationId','ownerId','attemptId','roomRevision','roomName','roomSid','captureEndsAt','endsAt'])||
     ![x.eventId,x.organizationId,x.ownerId,x.attemptId].every(v=>uid.test(v))||!Number.isSafeInteger(x.roomRevision)||
     !/^setu-xcv-[a-f0-9]{40}$/.test(x.roomName)||!/^RM_[A-Za-z0-9]{3,96}$/.test(x.roomSid)||!Number.isSafeInteger(x.captureEndsAt)||
     x.captureEndsAt+(finish?120000:0)<=now()||x.captureEndsAt-now()>30*60_000||!Number.isSafeInteger(x.endsAt))return null;
   return x;
  }catch{return null;}
 }
 const worker=(s,op,data={})=>rpc('setu_workspace_meet_worker_v3',{ev:s.eventId,org:s.organizationId,actor:s.ownerId,att:s.attemptId,op,data});
 const host=(s,op,data={})=>rpc('setu_workspace_meet_host_v3',{ev:s.eventId,org:s.organizationId,actor:s.ownerId,op,data});
 const input=(s,participant,op,data={})=>rpc('setu_workspace_meet_input_v3',{ev:s.eventId,org:s.organizationId,actor:s.ownerId,att:s.attemptId,participant,op,data});
 const normal=s=>({...s,revision:s.roomRevision});
 const privateScope=s=>({mode:'multi-meet-v3',organizationId:s.organizationId,meetingId:s.eventId,rehearsalId:s.eventId,attemptId:s.attemptId,workerId:'transcribe-'+s.attemptId,normalRoomName:callProvider.derive(normal(s)).name,endsAt:s.captureEndsAt});
 const room=s=>({name:s.roomName,sid:s.roomSid});
 const common=(s,row)=>({roomName:s.roomName,roomSid:s.roomSid,runId:row.workerRun});
 async function pinned(s){const row=await worker(s,'lookup');return row?.eventId===s.eventId&&row?.organizationId===s.organizationId&&row?.ownerId===s.ownerId&&row?.roomRevision===s.roomRevision&&row?.roomName===s.roomName&&row?.roomSid===s.roomSid&&row?.captureEndsAt===s.captureEndsAt?row:null;}
 return {
 async start(s){
  if(!enabled()||!await callProvider.observe(s,s.ownerId))return null;
  const attemptId=randomUUID(),reservation=await host(s,'start',{attemptId});
  if(!reservation||reservation.attemptId!==attemptId)return null;
  if(reservation.captureEndsAt-now()<15000){await worker({...s,attemptId},'fail_reservation');return null;}
  const q={...s,attemptId,roomRevision:s.revision,captureEndsAt:reservation.captureEndsAt};
  const created=await provider.startAuthorized(privateScope(q)).catch(()=>null);
  if(!created){await worker(q,'fail_reservation');return null;}
  const c={eventId:q.eventId,organizationId:q.organizationId,ownerId:q.ownerId,attemptId,roomRevision:q.roomRevision,roomName:created.name,roomSid:created.sid,captureEndsAt:q.captureEndsAt,endsAt:s.endsAt};
  if(await worker(c,'submit',{roomName:c.roomName,roomSid:c.roomSid})!==true)return null;
  // Dispatch only after a durable reservation and room attachment. Ambiguous dispatch
  // response is not retried blindly; exact worker capability can still claim.
  try{const dispatch=await submit(c.roomName,'setu-transcribe-v3',JSON.stringify({capability:sign(c)}));if(dispatch?.id)await worker(c,'confirm',{roomName:c.roomName,roomSid:c.roomSid,dispatchId:dispatch.id});}catch{}
  return {attemptId,phase:'awaiting',expiresAt:c.captureEndsAt};
 },
 // Owner-only result, including after the call closes or expires. The
 async status(s,attemptId){if(!enabled()||!uid.test(attemptId))return null;
   return rpc('setu_workspace_meet_transcript_result_v3',{ev:s.eventId,org:s.organizationId,actor:s.ownerId,att:attemptId});},
 async stop(s,attemptId){
  if(!enabled()||!uid.test(attemptId))return null;
  const stopped=await host(s,'stop',{attemptId});
  if(stopped?.phase==='failed'){
   const row=await worker({...s,attemptId},'lookup');
   if(row?.roomName&&row.roomSid){const q={...s,attemptId,roomRevision:row.roomRevision,roomName:row.roomName,roomSid:row.roomSid,captureEndsAt:row.captureEndsAt};await provider.closeAuthorized(privateScope(q),room(q)).catch(()=>false);}
  }
  return stopped;
 },
 // Receipt of informational UI is connection-scoped. Do not accept a browser
 // SID, a roster, or a stale delivery report for a reconnected guest.
 async noticeDelivered(s,participant,attemptId,noticeEpoch,record){
  if(!enabled()||!uid.test(participant)||participant===s.ownerId||!uid.test(attemptId)||!uid.test(noticeEpoch))return null;
  const row=await worker({...s,attemptId},'lookup');
  if(!row||row.phase!=='capturing'||!row.workerReady)return null;
  const observed=await callProvider.observe({...s,revision:row.roomRevision},'guest-'+participant);
  if(!sid(observed?.callSid)||epoch(observed.callSid,attemptId)!==noticeEpoch)return null;
  return record({callSid:observed.callSid});
 },
 async input(s,participant,attemptId,op,data){
  if(!enabled()||!uid.test(participant)||!uid.test(attemptId))return null;
  const row=await worker({...s,attemptId},'lookup');
  if(!row||row.phase!=='capturing'||!row.workerReady)return null;
  const q={...s,attemptId,roomRevision:row.roomRevision,roomName:row.roomName,roomSid:row.roomSid,captureEndsAt:row.captureEndsAt};
  const identity=participant===q.ownerId?participant:'guest-'+participant;
  const obs=await callProvider.observe(normal(q),identity);if(!obs||!sid(obs.callSid))return null;
  const connectionEpoch=epoch(obs.callSid,attemptId),auth={callSid:obs.callSid,connectionEpoch};
  const state=await input(q,participant,'status',auth);
  if(!state)return null;
  if(op==='status')return {attemptId,connectionEpoch,noticeVersion:note,acknowledged:state.acknowledged===true};
  if(!state.acknowledged||data.connectionEpoch!==connectionEpoch||data.noticeVersion!==note)return null;
  if(op==='mute')return input(q,participant,'mute',auth);
  if(!obs.unmuted)return null;
  const binding=privateScope(q),session={rehearsalId:q.eventId,attemptId,callIdentity:identity,callParticipantSid:obs.callSid,connectionEpoch,acknowledged:true,current:true};
  if(op==='lease'){
   const publicationName='setu-capture-'+randomUUID().replaceAll('-','');const lease=await input(q,participant,'lease',{...auth,publicationName});if(!lease)return null;
   const grant=await provider.issuePublisher(binding,room(q),session);const expiresAt=Math.min(lease.expiresAt,q.captureEndsAt,now()+19000);
   return grant&&expiresAt>now()?{attemptId,connectionEpoch,noticeVersion:note,publicationName,expiresAt,publisher:{...grant,roomName:q.roomName,roomSid:q.roomSid,expiresAt}}:null;
  }
  if(['bind','renew'].includes(op)&&track(data.trackSid)&&/^setu-capture-[a-f0-9]{32}$/.test(data.publicationName)){
   const observed=await provider.observePublisher(binding,room(q),session);
   if(!observed||!sid(observed.participantSid)||observed.roomSid!==q.roomSid||!observed.tracks.some(x=>x.sid===data.trackSid&&x.name===data.publicationName))return null;
   return input(q,participant,op,{...auth,publicationName:data.publicationName,trackSid:data.trackSid,privateSid:observed.participantSid,roomSid:q.roomSid});
  }
  return null;
 },
 async worker(token,op,data){
  if(!enabled()||!['claim','ready','state','stopped','finalize','abandon'].includes(op))return null;
  const s=verify(token,['stopped','finalize','abandon'].includes(op));if(!s)return null;
  let row=await pinned(s);if(!row)return null;
  const binding=privateScope(s),ref=room(s);
  const scope={organizationId:s.organizationId,meetingId:s.eventId,roomId:s.roomSid};
  if(op==='claim'&&(shape(data,[])||shape(data,['runId'])&&uid.test(data.runId))){
   // New workers generate one nonce per dispatch job and reuse it only for
   // a lost claim response. A different worker or a stopped/ready run is denied.
   const runId=data.runId??randomUUID();
   if(row.phase!=='submitting'&&!(row.phase==='capturing'&&!row.workerReady&&row.workerRun===runId))return null;
   // Actual provider verifies HMAC room metadata and server-observed room ID
   // before minting narrow subscribe-only token.
   const grant=await provider.issueSubscriber({workerId:binding.workerId,rehearsalId:s.eventId,providerOrigin:provider.providerOrigin},{providerBinding:binding,providerRoom:ref,attemptId:s.attemptId,roomSid:s.roomSid,providerRun:runId});
   if(!grant)return null;
   if(row.phase==='submitting'){
    const acquired=await worker(s,'claim',{roomName:s.roomName,roomSid:s.roomSid,runId});
    if(acquired!==true){const x=await pinned(s);if(!x||x.phase!=='capturing'||x.workerReady||x.workerRun!==runId)return null;}
   }
   const latest=await pinned(s);
   if(!latest||latest.phase!=='capturing'||latest.workerReady||latest.workerRun!==runId)return null;
   return {...grant,scope,roomSid:s.roomSid,attemptId:s.attemptId,epoch:s.roomRevision,providerRun:runId,inputPolicy:'fresh-publication-v1',language:'en',expiresAt:s.captureEndsAt};
  }
  if(!uid.test(data?.runId)||data.runId!==row.workerRun)return null;
  let base=common(s,row);
  // Only an authenticated exact worker run may submit bounded counters. No
  // audio, text, token, name, identifiers, arbitrary strings or DB writes.
  const workerProgress=((op==='state'||op==='abandon')&&shape(data,['runId','progress'])||op==='stopped'&&shape(data,['runId','stopRevision','progress']))&&validProgress(data.progress);
  if(workerProgress){
    try{diagnostic({event:'setu-v3-worker-progress',...Object.fromEntries(progressKeys.map(k=>[k,data.progress[k]]))});}catch{/* diagnostic cannot grant access */}
  }
  if(op==='abandon'&&(shape(data,['runId'])||workerProgress)){
   const abandoned=await rpc('setu_workspace_meet_transcript_abandon_v3',{ev:s.eventId,org:s.organizationId,actor:s.ownerId,att:s.attemptId,run:row.workerRun,roomname:s.roomName,roomsid:s.roomSid});
   if(abandoned===true)await provider.closeAuthorized(binding,ref).catch(()=>false);
   return abandoned===true;
  }
  // Explicit readiness is idempotent and only accepted after the narrow
  // subscriber has connected; the worker cannot resume after a host stop.
  if(op==='ready'&&shape(data,['runId']))return row.phase==='capturing'&&(row.workerReady||await worker(s,'ready',base)===true)?true:null;
  if(op==='state'&&(shape(data,['runId'])||workerProgress)){
   if(!row.workerReady&&await worker(s,'ready',base)!==true)return null;
   const state=await worker(s,'state',base);
   if(!state)return null;
   // One provider-observed normal-call roster per authority snapshot.
   // The sidecar by itself cannot prove the speaker is still in the call
   // or unmuted. A missing/failed observation allows no live input.
   const active=state.phase==='capturing'&&state.grants.length?
     callProvider.observeActive(normal(s)).catch(()=>null):Promise.resolve(null);
   const grants=await Promise.all(state.grants.map(async x=>{
     const role=x.participantId===s.ownerId?'organizer':'guest',callIdentity=role==='organizer'?s.ownerId:'guest-'+x.participantId;
     const session={rehearsalId:s.eventId,attemptId:s.attemptId,callIdentity,callParticipantSid:x.callSid,connectionEpoch:x.epoch,acknowledged:true,current:true};
     const identity='setu-caption-'+hash(JSON.stringify([s.eventId,s.attemptId,callIdentity,x.callSid,x.epoch])).slice(0,35);
     // Fetch both observations in parallel under the existing worker deadline.
     const [ordinaryRoster,observed]=await Promise.all([active,state.phase==='capturing'?
       provider.observePublisher(binding,ref,session).catch(()=>null):null]);
     const ordinary=ordinaryRoster?.get(callIdentity);
     const stillSpeaking=ordinary?.callSid===x.callSid&&ordinary.unmuted===true;
     const retainedOnly=state.phase==='capturing'&&(!stillSpeaking||x.leaseExpiresAt<=now()||!observed||observed.identity!==identity||observed.participantSid!==x.privateSid||!observed.tracks.some(t=>t.sid===x.trackSid&&t.name===x.publicationName));
     return {roomSid:s.roomSid,attemptId:s.attemptId,epoch:s.roomRevision,identity,admission:x.participantId,participantSid:x.privateSid,trackSid:x.trackSid,connectionEpoch:x.epoch,role,name:cleanName(x.name,role==='organizer'?'Organizer':'Guest'),allowedSinceMs:x.ackedMs,...(role==='guest'?{noticeVersion:note,acknowledgedAtMs:x.ackedMs}:{}),publicationName:x.publicationName,boundAtMs:x.boundMs,...(retainedOnly?{retainedOnly:true}:{})};
   }));
   const fresh=await worker(s,'state',base),issuedMs=now();
   if(!fresh||fresh.revision!==state.revision||fresh.phase!==state.phase||issuedMs>=s.captureEndsAt)return null;
   return {scope,roomSid:s.roomSid,attemptId:s.attemptId,epoch:s.roomRevision,providerRun:row.workerRun,inputPolicy:'fresh-publication-v1',language:'en',phase:state.phase,revision:state.revision,startedMs:row.startedMs,issuedMs,expiresMs:Math.min(issuedMs+450,s.captureEndsAt),...(state.phase==='stopping'?{stopRevision:state.stopRevision}:{}),grants};
  }
  if(!Number.isSafeInteger(data.stopRevision)||data.stopRevision!==row.stopRevision)return null;
  base={...base,stopRevision:data.stopRevision};
  if(op==='stopped'&&(shape(data,['runId','stopRevision'])||workerProgress))return worker(s,'stopped',base);
  if(op!=='finalize'||!shape(data,['runId','stopRevision','document']))return null;
  const drive=await driveFor(s.organizationId,s.ownerId);if(!drive)return null;
  const read=async()=>{const a=await pinned(s);return a?{...scope,organizerId:s.ownerId,attemptId:s.attemptId,providerRun:a.workerRun,stopRevision:a.stopRevision,phase:a.phase==='stopped'&&a.sha256?'reserved':a.phase,sha256:a.sha256,objectId:a.objectId,finishUntil:a.finishUntil}:null;};
  const finish=finalizeWorkerTranscript({now,drive,maxEndMs:30*60_000,readStopped:read,reserve:async(_,digest)=>await worker(s,'reserve_save',{...base,digest})===true?read():null,commit:(_,receipt)=>worker(s,'saved',{...base,digest:receipt.sha256,driveId:receipt.objectId})});
  const receipt=await finish({attemptId:s.attemptId,providerRun:row.workerRun,stopRevision:data.stopRevision},data.document);
  if(receipt){await provider.closeAuthorized(binding,ref).catch(()=>false);return {saved:true};}
  return null;
 }
 };
}
