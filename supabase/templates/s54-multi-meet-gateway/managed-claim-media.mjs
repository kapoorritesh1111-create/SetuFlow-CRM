// Connect the SDK-assigned agent only after the authenticated gateway awarded
// the exact private capture claim. A logical worker run is not an RTC identity.
const roomName=/^setu-xcv-[a-f0-9]{40}$/;
const roomSid=/^RM_[A-Za-z0-9]{3,96}$/;
const opaque=/^[A-Za-z0-9_-]{1,180}$/;
const tokenBody=token=>{
 try{
   if(typeof token!=='string'||token.length>8192||token.split('.').length!==3)return null;
   return JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8'));
 }catch{return null;}
};
const narrow=(token,name)=>{
 const p=tokenBody(token),v=p?.video;
 // LiveKit defaults canPublish to true, canPublishData to canPublish,
 // canSubscribe to true and administrative / metadata permissions to false.
 if(!opaque.test(p?.sub??'')||!v||v.room!==name||v.roomJoin!==true||
    v.canPublish!==false||v.canPublishData===true||v.canSubscribe===false||
    ['roomAdmin','roomRecord','roomCreate','roomList','ingressAdmin','canUpdateOwnMetadata'].some(k=>v[k]===true)||
    v.destinationRoom||p.sip?.admin===true||p.sip?.call===true)return null;
 return p;
};
const fixedOrigin=value=>{try{const u=new URL(value);return ['wss:','ws:'].includes(u.protocol)&&!u.username&&!u.password&&!u.search&&!u.hash&&(u.pathname==='/'||u.pathname==='')?u.origin:null;}catch{return null;}};
export function verifyClaimContext(ctx,claim,expectedOrigin){
 const j=ctx?.job?.room,origin=fixedOrigin(expectedOrigin);
 if(!origin||ctx?.isFakeJob===true||!roomName.test(j?.name??'')||!roomSid.test(j?.sid??'')||
    j.sid!==claim?.roomSid||claim.scope?.roomId!==j.sid||claim.providerOrigin!==expectedOrigin||
    fixedOrigin(ctx.info?.url)!==origin)return null;
 const granted=narrow(claim.token,j.name),assigned=narrow(ctx.info?.token,j.name);
 if(!granted||granted.sub!==claim.providerRun||!assigned||
    assigned.sub!==ctx.info?.acceptArguments?.identity||assigned.sub!==ctx.localParticipantIdentity)return null;
 return {name:j.name,sid:j.sid,identity:assigned.sub};
}
export async function openManagedClaimMedia({ctx,claim,expectedOrigin,subscribeNone,makeInput,agentKind}){
 const verified=verifyClaimContext(ctx,claim,expectedOrigin);
 if(!verified||subscribeNone!==1||!ctx.room||typeof makeInput!=='function')throw Error('Managed transcript context mismatch');
 const room=ctx.room;
 try{
   // SDK 1.12.1 connect(e2ee, autoSubscribe, rtcConfig). Never SUBSCRIBE_ALL
   // or AUDIO_ONLY: publisher-specific subscription is done by the gate.
   await ctx.connect(undefined,subscribeNone);
   if(ctx.connected!==true||await room.getSid()!==verified.sid||room.name!==verified.name||
      room.localParticipant?.identity!==verified.identity||room.localParticipant?.kind!==agentKind)
     throw Error('Managed transcript room mismatch');
   const permission=room.localParticipant?.info?.permission;
   if(!permission||permission.canPublish!==false||permission.canPublishData!==false||
      permission.canSubscribe!==true||permission.canUpdateMetadata===true)
     throw Error('Managed transcript permissions mismatch');
   // Publication metadata is okay; pre-subscribed packets are not. No
   // recognition can open before exact authorization is reconciled.
   for(const peer of room.remoteParticipants.values())for(const pub of peer.trackPublications.values()){
     if(pub.subscribed===true||pub.track)throw Error('Managed transcript auto subscription denied');
   }
   const input=await makeInput(room,verified.sid);
   if(!input||input.roomSid!==verified.sid||input.verifiedPublicationIdentity!==true)
     throw Error('Managed transcript media adapter mismatch');
   return {...input,async close(){try{await input.close();}finally{await room.disconnect();}}};
 }catch(error){await room.disconnect().catch(()=>{});throw error;}
}
