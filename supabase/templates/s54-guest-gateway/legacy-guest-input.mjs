import {createHash,randomUUID} from 'node:crypto';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const shape=(x,keys)=>Object.keys(x??{}).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
export const guestTranscriptOps=['transcript_status','transcript_ack','transcript_lease','transcript_bind','transcript_mute'];
const noticeVersion='transcription-notice-v1';
const hash=x=>createHash('sha256').update(x).digest('hex');
function epochFor(sid,attempt){
 const a=hash(attempt+':'+sid);
 return a.slice(0,8)+'-'+a.slice(8,12)+'-4'+a.slice(13,16)+'-8'+a.slice(17,20)+'-'+a.slice(20,32);
}
export function transcriptControlGateway({binding,readGuestState,rpc,provider,now=Date.now}){
 return async function control(role,event,operation,input){
  try{
   const {attemptId,rehearsalId,workerId,revision,organizationId,ownerId,providerOrigin}=binding;
   if(![attemptId,rehearsalId,organizationId,ownerId].every(uuid)||workerId!=='transcribe-'+rehearsalId||
      event!==binding.eventId||!Number.isSafeInteger(revision)||revision<1||
      (role!=='guest'||!guestTranscriptOps.includes(operation)))return null;
   const state=await readGuestState(role,event,'room',{});
   if(!state?.open||state.eventId!==event||state.ownerId!==ownerId||state.organizationId!==organizationId||
      state.revision!==revision||state.externalGuestLimit!==1||state.allowScreenShare!==false||
      state.providerOrigin!==providerOrigin||now()>=state.endsAt)return null;
   const normalRoomName='setu-ext-'+organizationId+'-'+event+'-'+revision;
   const command=(op,data)=>rpc({ev:event,att:attemptId,op,data});
   const scope={mode:'protected-preview',meetingId:event,attemptId,rehearsalId,workerId,organizationId,normalRoomName};
   const fields=operation==='transcript_status'?['proofHash']:['proofHash','attemptId','connectionEpoch','noticeVersion',
     ...(operation==='transcript_bind'?['publicationName','trackSid']:[])];
   if(!shape(input,fields)||!/^[a-f0-9]{64}$/.test(input.proofHash??''))return null;
   const proofHash=input.proofHash;
   const scopeHash=hash(JSON.stringify([normalRoomName,ownerId,state.opensAt,state.endsAt,providerOrigin,false,1]));
   const admission=await readGuestState(role,event,'status',{scope:scopeHash,proofHash});
   if(admission?.status!=='admitted'||!uuid(admission.id)||admission.expiresAt<=now())return null;
   const callIdentity='guest-'+admission.id;
   const observed=await provider.observeCallMicrophone(scope,callIdentity);
   if(!observed)return null;
   const callSid=observed.callSid,connectionEpoch=epochFor(callSid,attemptId);
   const auth={proofHash,epoch:connectionEpoch,notice:noticeVersion,callSid};
   const status=await command('guest_status',auth);
   if(status?.admission!==admission.id||status.phase!=='capturing'||status.expiresAt<=now())return null;
   if(operation==='transcript_status')return {attemptId,connectionEpoch,noticeVersion,acknowledged:status.acknowledged===true};
   if(input.attemptId!==attemptId||input.connectionEpoch!==connectionEpoch||input.noticeVersion!==noticeVersion)return null;
   if(operation==='transcript_ack')
    return !!(await command('ack',{...auth,live:true}))?.ackedMs;
   if(status.acknowledged!==true)return null;
   if(operation==='transcript_mute')return await command('mute',auth)===true;
   if(observed.unmuted!==true)return null;
   const participant={rehearsalId,attemptId,callIdentity,connectionEpoch,callParticipantSid:callSid,acknowledged:true,current:true};
   const scoped={...scope,endsAt:status.providerEndsAt},room={name:status.roomName,sid:status.roomSid};
   if(operation==='transcript_lease'){
    const publicationName='setu-capture-'+randomUUID().replaceAll('-','');
    const lease=await command('lease',{...auth,unmuted:true,publicationName});
    if(lease?.publicationName!==publicationName||lease.expiresAt<=now())return null;
    const providerGrant=await provider.issuePublisher(scoped,room,participant);
    if(providerGrant?.providerOrigin!==providerOrigin||!providerGrant.token)return null;
    const fresh=await command('guest_status',auth);
    const expiresAt=Math.min(lease.expiresAt,status.expiresAt,now()+22000);
    if(fresh?.acknowledged!==true||fresh.providerEndsAt!==status.providerEndsAt||expiresAt<=now())return null;
    return {attemptId,connectionEpoch,noticeVersion,publicationName,expiresAt,
      publisher:{...providerGrant,roomName:room.name,roomSid:room.sid,expiresAt}};
   }
   if(!/^setu-capture-[A-Za-z0-9_-]{32,64}$/.test(input.publicationName??'')||!/^TR_[A-Za-z0-9]+$/.test(input.trackSid??''))return null;
   const current=await provider.observePublisher(scoped,room,participant);
   if(!current?.tracks.some(t=>t.sid===input.trackSid&&t.name===input.publicationName)||current.roomSid!==room.sid)return null;
   return await command('bind',{...auth,unmuted:true,roomSid:room.sid,publicationName:input.publicationName,privateSid:current.participantSid,trackSid:input.trackSid})===true;
  }catch{return null;}
 };
}
