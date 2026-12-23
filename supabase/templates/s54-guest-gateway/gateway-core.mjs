import {createHash,randomUUID} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {crmGuestGatewayAdapter,crmGuestOrganizerOperations} from '../../../src/lib/workspace/meet-recovery/crm-guest-gateway-adapter.ts';
import {createManagedPreviewTranscriptStart,createManagedPreviewWorkerClaim,previewDispatchStore} from '../../../src/lib/workspace/meet-recovery/managed-transcript-start.ts';
import {previewDispatchCapabilities} from '../../../src/lib/workspace/meet-recovery/managed-transcript-capability.ts';
import {finalizeWorkerTranscript} from '../../../src/lib/workspace/transcript/worker-finalize.mjs';
import {transcriptControlGateway,guestTranscriptOps} from './legacy-guest-input.mjs';

const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const shape=(x,keys)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const sid=x=>typeof x==='string'&&/^PA_[A-Za-z0-9]{3,96}$/.test(x);
const track=x=>typeof x==='string'&&/^TR_[A-Za-z0-9]{3,96}$/.test(x);
const pub=x=>typeof x==='string'&&/^setu-capture-[a-f0-9]{32}$/.test(x);
const hostOps=['issue','calendar_mail_reserve','list','decide','revoke','confirm_removed','close','confirm_closed','publish_join',
 'transcript_host_status','transcript_host_start','transcript_host_stop','transcript_host_input_status','transcript_host_input_lease','transcript_host_input_bind','transcript_host_input_mute',...crmGuestOrganizerOperations];
const guestOps=['room','redeem','status','take_join',...guestTranscriptOps];
const headers={'Content-Type':'application/json','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex'};
const hidden=()=>new Response(null,{status:404,headers});
const reply=x=>x===null||x===undefined?hidden():Response.json(x,{headers});
const note='transcription-notice-v1';
function hash(s){return createHash('sha256').update(s).digest('hex');}
function epochFor(callSid,attempt){const a=hash(attempt+':'+callSid);return a.slice(0,8)+'-'+a.slice(8,12)+'-4'+a.slice(13,16)+'-8'+a.slice(17,20)+'-'+a.slice(20,32);}
function display(s,fallback){return typeof s==='string'&&s.trim()&&s.length<=64&&!/[\p{C}\p{Zl}\p{Zp}@]/u.test(s)?s.trim().normalize('NFC'):fallback;}
async function parse(req,limit){
 const stream=req.body?.getReader();if(!stream)return null;let count=0,chunks=[];
 try{for(;;){const {value,done}=await stream.read();if(done)break;count+=value.byteLength;if(count>limit){await stream.cancel();return null;}chunks.push(value);}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,count)));
 }catch{return null;}finally{stream.releaseLock();}
}
/** Running candidate for the exact protected gateway. All authority comes from
 * the verified workload binding/worker capability, not browser data. Provider and
 * database are injected for deterministic end-to-end tests. No raw media storage. */
export function createSprint54GuestGateway({binding:b,verifyWorkload,rpc,provider,media,submit,drive,secret,now=Date.now,newId=randomUUID}){
 if(![b.eventId,b.organizationId,b.ownerId,b.attemptId,b.rehearsalId].every(uuid)||b.epoch!==1||b.revision!==1||!Number.isSafeInteger(b.until))throw Error('Invalid exact pilot binding');
 const active=()=>now()<b.until;
 const normalRoom='setu-ext-'+b.organizationId+'-'+b.eventId+'-'+b.revision;
 const workerId='transcribe-'+b.rehearsalId;
 const guestDb=(role,event,op,input)=>rpc('setu_workspace_guest_calendar_v1',{access_scope:role,event_id:event,operation:op,input});
 const legacy=(op,data)=>rpc('setu_workspace_transcript_state_v1',{ev:b.eventId,att:b.attemptId,op,data});
 const hostDb=(op,data)=>rpc('setu_workspace_transcript_host_input_v2',{ev:b.eventId,org:b.organizationId,actor:b.ownerId,att:b.attemptId,revision:b.revision,op,data});
 const store=previewDispatchStore(data=>rpc('setu_workspace_transcript_dispatch_v2',data));
 const lookup=()=>rpc('setu_workspace_transcript_dispatch_v2',{ev:b.eventId,org:b.organizationId,actor:b.ownerId,att:b.attemptId,revision:b.revision,ep:b.epoch,expires:null,op:'lookup',roomname:null,roomsid:null,dispatchid:null,runid:null});
 const scope=expiresAt=>({eventId:b.eventId,organizationId:b.organizationId,ownerId:b.ownerId,attemptId:b.attemptId,roomRevision:b.revision,epoch:b.epoch,expiresAt});
 const providerScope=expiresAt=>({mode:'protected-preview',meetingId:b.eventId,attemptId:b.attemptId,rehearsalId:b.rehearsalId,workerId,organizationId:b.organizationId,normalRoomName:normalRoom,endsAt:expiresAt});
 const capabilities=previewDispatchCapabilities(secret,now);
 const roomRef=row=>({name:row.roomName,sid:row.roomSid});
 async function current(){
  if(!active())return null;const r=await guestDb('organizer',b.eventId,'room',{});
  return r?.organizationId===b.organizationId&&r.ownerId===b.ownerId&&r.eventId===b.eventId&&r.revision===b.revision&&r.externalGuestLimit===1&&r.allowScreenShare===false&&r.providerOrigin===b.providerOrigin&&r.endsAt<=b.until?r:null;
 }
 async function eligible(s){
  if(!b.transcriptEnabled||!active()||s.expiresAt<=now())return false;
  const r=await current();return !!r?.open&&!r.mediaClosed&&s.expiresAt<=r.endsAt;
 }
 const transport=crmGuestGatewayAdapter(b,{bound:async()=>active(),db:guestDb,hostSign:media.hostSign,guestSign:media.guestSign,remove:media.remove,close:media.close},now);
 const start=createManagedPreviewTranscriptStart({store,eligible,secret,createAuthorizedRoom:s=>provider.startAuthorized(providerScope(s.expiresAt)),
   observedRoomSid:media.roomSid,materializeAttempt:c=>legacy('start',{owner:b.ownerId,roomSid:c.roomSid,roomName:c.roomName,worker:workerId,providerEndsMs:c.expiresAt}),submit},now);
 const claimWorker=createManagedPreviewWorkerClaim({store,eligible,secret,observedRoomSid:media.roomSid,newRun:newId,
  binding:async()=>{const row=await lookup();return row?scope(row.expiresAt):null;},
  subscriber:(c,run)=>provider.issueSubscriber({workerId,rehearsalId:b.rehearsalId,providerOrigin:b.providerOrigin},{
    providerBinding:providerScope(c.expiresAt),providerRoom:{name:c.roomName,sid:c.roomSid},attemptId:b.attemptId,roomSid:c.roomSid,providerRun:run})},now);
 async function status(){
  const row=await lookup();if(!row)return {phase:'off'};
  const s=await legacy('host_status',{owner:b.ownerId});
  if(row.attemptPhase==='saved'&&uuid(row.driveId))return {phase:'saved',driveId:row.driveId};
  if(row.attemptPhase==='discarded')return {phase:'discarded'};
  if(['stopping','stopped','reserved'].includes(row.attemptPhase)&&row.stopRevision&&now()<row.expiresAt+30000)return {phase:row.attemptPhase,expiresAt:row.expiresAt+30000};
  if(s?.phase==='saved'||s?.phase==='discarded'||s?.phase==='expired')return s;
  if(row.phase==='cancelled')return {phase:'discarded'};
  if(row.expiresAt<=now())return {phase:'expired'};
  return row.phase==='ready'&&s?s:{phase:'awaiting',expiresAt:row.expiresAt};
 }
 async function hostControl(op,input){
  if(!shape(input,[])||!b.transcriptEnabled)return null;
  if(op==='transcript_host_status')return status();
  const r=await current();if(!r?.open)return null;
  if(op==='transcript_host_start'){
    if(await lookup())return status();
    if(!await provider.observeCallMicrophone(providerScope(r.endsAt),b.ownerId))return null;
    const expiresAt=Math.min(r.endsAt,now()+80_000);
    if(expiresAt-now()<20_000)return null;
    const result=await start(scope(expiresAt));
    return result==='disabled'?null:status();
  }
  if(op==='transcript_host_stop'){
    const row=await lookup();if(!row)return null;
    if(row.phase!=='ready'){
      if(await store(scope(row.expiresAt),'cancel',{room:row.roomName?roomRef(row):undefined})!==true)return status();
      // Never close the ordinary call, only a verified private capture room.
      if(row.roomName)await provider.closeAuthorized(providerScope(row.expiresAt),roomRef(row)).catch(()=>false);
      return {phase:'discarded'};
    }
    if(await legacy('request_stop',{owner:b.ownerId})===true)return {phase:'stopping'};
    return status();
  }
  return null;
 }
 async function hostInput(op,input){
  if(!b.transcriptEnabled)return null;
  const row=await lookup();if(row?.phase!=='ready'||row.expiresAt<=now())return null;
  const s=providerScope(row.expiresAt),ref=roomRef(row),obs=await provider.observeCallMicrophone(s,b.ownerId);
  if(!obs||!sid(obs.callSid))return null;
  const epoch=epochFor(obs.callSid,b.attemptId),auth={callSid:obs.callSid,epoch,notice:note};
  const operation=op.slice('transcript_host_input_'.length);
  const fields=operation==='status'?[]:['attemptId','connectionEpoch','noticeVersion',...(operation==='bind'?['publicationName','trackSid']:[])];
  if(!shape(input,fields)||operation!=='status'&&(input.attemptId!==b.attemptId||input.connectionEpoch!==epoch||input.noticeVersion!==note))return null;
  const state=await hostDb('status',auth);
  if(state?.acknowledged!==true||state.roomSid!==row.roomSid||state.roomName!==row.roomName)return null;
  if(operation==='status')return {attemptId:b.attemptId,connectionEpoch:epoch,noticeVersion:note,acknowledged:true};
  if(operation==='mute')return hostDb('mute',auth);
  if(!obs.unmuted)return null;
  const participant={rehearsalId:b.rehearsalId,attemptId:b.attemptId,callIdentity:b.ownerId,
     connectionEpoch:epoch,callParticipantSid:obs.callSid,acknowledged:true,current:true};
  if(operation==='lease'){
    const publicationName='setu-capture-'+newId().replaceAll('-','');
    const lease=await hostDb('lease',{...auth,publicationName});
    if(lease?.publicationName!==publicationName||lease.expiresAt<=now())return null;
    const grant=await provider.issuePublisher(s,ref,participant);
    const expiresAt=Math.min(lease.expiresAt,row.expiresAt,now()+19000);
    if(!grant?.token||grant.providerOrigin!==b.providerOrigin||expiresAt<=now())return null;
    return {attemptId:b.attemptId,connectionEpoch:epoch,noticeVersion:note,publicationName,expiresAt,
      publisher:{...grant,roomName:ref.name,roomSid:ref.sid,expiresAt}};
  }
  if(operation!=='bind'||!pub(input.publicationName)||!track(input.trackSid))return null;
  const observed=await provider.observePublisher(s,ref,participant);
  if(!observed||observed.roomSid!==row.roomSid||!sid(observed.participantSid)||
    !observed.tracks.some(t=>t.sid===input.trackSid&&t.name===input.publicationName))return null;
  return hostDb('bind',{...auth,roomSid:ref.sid,publicationName:input.publicationName,trackSid:input.trackSid,privateSid:observed.participantSid});
 }
 const guestInput=transcriptControlGateway({binding:{...b,workerId},readGuestState:guestDb,rpc:data=>rpc('setu_workspace_transcript_state_v1',data),provider,now});
 async function workerRead(c,row){
   // First worker state request proves the managed worker attached to the exact
   // private room. Only then do publishers become available.
   const s=scope(row.expiresAt),ref=roomRef(row);
   if(row.phase==='claimed'&&await store(s,'worker_ready',{room:ref,runId:row.providerRun})!==true)return null;
   const t=await legacy('read',{worker:workerId,run:row.providerRun});
   if(!t||t.attempt!==b.attemptId||t.roomSid!==row.roomSid||t.run!==row.providerRun||!['capturing','stopping'].includes(t.phase)||!Number.isSafeInteger(t.rev))return null;
   const host=await hostDb('worker_read',{run:row.providerRun});
   const inputs=[...(host?[{...host,admission:b.ownerId,displayName:b.ownerName??'Organizer',role:'organizer',callIdentity:b.ownerId}]:[]),
      ...(Array.isArray(t.inputs)?t.inputs.map(x=>({...x,role:'guest',callIdentity:'guest-'+x.admission})):[])];
   const grants=await Promise.all(inputs.map(async x=>{try{
      if(!uuid(x.admission)||!uuid(x.epoch)||!sid(x.callSid)||!sid(x.privateSid)||!track(x.trackSid)||!pub(x.publicationName)||
        !Number.isSafeInteger(x.ackedMs)||!Number.isSafeInteger(x.boundMs)||x.notice!==note)return null;
      const session={rehearsalId:b.rehearsalId,attemptId:b.attemptId,callIdentity:x.callIdentity,
        connectionEpoch:x.epoch,callParticipantSid:x.callSid,acknowledged:true,current:true};
      // Provider's private identity is derived from the authorized call SID.
      // On stop, frozen grant details are used only to retain pre-stop speech;
      // no new capture is authorized in a stopping snapshot.
      const expectedIdentity='setu-caption-'+hash(JSON.stringify([b.rehearsalId,b.attemptId,x.callIdentity,x.callSid,x.epoch])).slice(0,35);
      let live=null;
      if(t.phase==='capturing')try{live=await provider.observePublisher(providerScope(row.expiresAt),ref,session);}catch{}
      // Missing/ended provider input authorizes no new frame. Keep the prior
      // committed grant only for worker-side retention of pre-stop speech.
      const retainedOnly=t.phase==='capturing'&&(!live||live.identity!==expectedIdentity||live.participantSid!==x.privateSid||live.roomSid!==row.roomSid||
        !live.tracks.some(v=>v.sid===x.trackSid&&v.name===x.publicationName));
      return {roomSid:row.roomSid,attemptId:b.attemptId,epoch:b.epoch,identity:expectedIdentity,admission:x.admission,participantSid:x.privateSid,
        trackSid:x.trackSid,connectionEpoch:x.epoch,role:x.role,name:display(x.displayName,x.role==='organizer'?'Organizer':'Guest'),
        allowedSinceMs:x.ackedMs,...(x.role==='guest'?{noticeVersion:note,acknowledgedAtMs:x.ackedMs}:{}),
        publicationName:x.publicationName,boundAtMs:x.boundMs,...(retainedOnly?{retainedOnly:true}:{})};
   }catch{return null;}}));
   // A fresh read after provider checks prevents an old grant from emerging after
   // a concurrent mute/stop. A failure is denial, not a fallback.
   const latest=await legacy('read',{worker:workerId,run:row.providerRun});
   const issuedMs=now();
   if(!latest||latest.rev!==t.rev||latest.phase!==t.phase||issuedMs>=row.expiresAt)return null;
   return {scope:{organizationId:b.organizationId,meetingId:b.eventId,roomId:row.roomSid},
     roomSid:row.roomSid,attemptId:b.attemptId,epoch:b.epoch,providerRun:row.providerRun,inputPolicy:'fresh-publication-v1',language:'en',
     phase:t.phase,revision:t.rev,startedMs:t.startedMs,issuedMs,expiresMs:Math.min(issuedMs+450,row.expiresAt),
     ...(t.phase==='stopping'?{stopRevision:t.stopRev}:{}),grants:grants.filter(Boolean)};
 }
 function finalizeDb(row,rev,op,digest=null,driveid=null){
   return rpc('setu_workspace_transcript_finalize_v2',{ev:b.eventId,org:b.organizationId,actor:b.ownerId,att:b.attemptId,
      revision:b.revision,runid:row.providerRun,stoprevision:rev,op,digest,driveid});
 }
 async function worker(req){
  const op=req.headers.get('x-setu-worker-operation');
  if(!b.transcriptEnabled||!active()||!['claim','state','stopped','finalize'].includes(op))return hidden();
  const token=req.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
  const c=capabilities?.verify(token,op==='stopped'||op==='finalize');
  if(!c||c.eventId!==b.eventId||c.organizationId!==b.organizationId||c.attemptId!==b.attemptId||c.epoch!==b.epoch)return hidden();
  const data=await parse(req,op==='finalize'?132000:1024);
  if(op==='claim'&&shape(data,[]))return reply(await claimWorker(token));
  const row=await lookup();
  if(op==='state'&&!await eligible(scope(c.expiresAt)))return hidden();
  if(!row||row.roomName!==c.roomName||row.roomSid!==c.roomSid||row.expiresAt!==c.expiresAt||!uuid(row.providerRun)||!['claimed','ready'].includes(row.phase))return hidden();
  if(op==='state'&&shape(data,[]))return reply(await workerRead(c,row));
  if(row.phase!=='ready'||!Number.isSafeInteger(data?.stopRevision)||data.stopRevision<1)return hidden();
  if(op==='stopped'&&shape(data,['stopRevision']))return reply(await finalizeDb(row,data.stopRevision,'stopped'));
  if(op!=='finalize'||!shape(data,['stopRevision','document']))return hidden();
  const finish=finalizeWorkerTranscript({now,drive,
    readStopped:()=>finalizeDb(row,data.stopRevision,'read'),
    reserve:(_,digest)=>finalizeDb(row,data.stopRevision,'reserve',digest),
    commit:(_,receipt)=>finalizeDb(row,data.stopRevision,'finish',receipt.sha256,receipt.objectId)});
  const receipt=await finish({attemptId:b.attemptId,providerRun:row.providerRun,stopRevision:data.stopRevision},data.document);
  if(receipt){
    await provider.closeAuthorized(providerScope(row.expiresAt),roomRef(row)).catch(()=>false);
    return reply({saved:true});
  }
  return hidden();
 }
 return async req=>{
   try{
    if(req.method!=='POST'||new URL(req.url).search||req.headers.has('origin')||req.headers.get('content-type')?.toLowerCase()!=='application/json'||!active())return hidden();
    const path=new URL(req.url).pathname;
    if(path.endsWith('/setu-workspace-guest-pilot-state/crm-transcript-worker'))return await worker(req);
    if(!path.endsWith('/setu-workspace-guest-pilot-state'))return hidden();
    const token=req.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];if(!token)return hidden();
    const data=await parse(req,4700);
    if(!shape(data,['eventId','operation','input'])||data.eventId!==b.eventId||!data.input||typeof data.input!=='object'||Array.isArray(data.input))return hidden();
    const role=await verifyWorkload(token,data.operation);if(!active()||!['organizer','guest'].includes(role)||
      !(role==='organizer'?hostOps:guestOps).includes(data.operation))return hidden();
    const op=data.operation,input=data.input;
    if(role==='organizer'&&crmGuestOrganizerOperations.includes(op))return reply(await transport(role,b.eventId,op,input));
    if(role==='organizer'&&op.startsWith('transcript_host_input_'))return reply(await hostInput(op,input));
    if(role==='organizer'&&op.startsWith('transcript_host_'))return reply(await hostControl(op,input));
    if(role==='guest'&&guestTranscriptOps.includes(op)){
      const s=await lookup();return reply(b.transcriptEnabled&&s?.phase==='ready'?await guestInput(role,b.eventId,op,input):null);
    }
    return reply(await guestDb(role,b.eventId,op,input));
   }catch{return hidden();}
 };
}
