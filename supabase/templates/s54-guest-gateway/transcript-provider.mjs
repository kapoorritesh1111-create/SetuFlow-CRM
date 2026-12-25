import {Buffer} from 'node:buffer';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
const originPattern=/^wss:\/\/[a-z0-9][a-z0-9-]*\.livekit\.cloud$/;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{3,128}$/.test(x);
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const noAdmin={roomAdmin:false,roomRecord:false,roomCreate:false,roomList:false,ingressAdmin:false,
  canPublishData:false,canUpdateOwnMetadata:false};
// Use an independent, short-lived, audio-only room on the existing project.
// Ordinary call participants never receive its identifier or a subscriber JWT.
export function createPrivateTranscriptLiveKit({env,sdk,now=Date.now,authorizedMode='protected-preview'}){
 const origin=env?.LIVEKIT_URL?.replace(/\/$/,'');
 const key=env?.LIVEKIT_API_KEY,secret=env?.LIVEKIT_API_SECRET;
 if(!originPattern.test(origin??'')||!key||!secret||!sdk?.RoomServiceClient||!sdk?.AccessToken||
  !Number.isInteger(sdk?.TrackSource?.MICROPHONE)||!Number.isInteger(sdk?.TrackType?.AUDIO))return null;
 const provider=new sdk.RoomServiceClient('https://'+new URL(origin).hostname,key,secret,{requestTimeout:4});
 const hmac=(value)=>createHmac('sha256',secret).update(value).digest('hex');
 function scopeOf(p){
  const at=now();
  if(p?.mode!==authorizedMode||!id(p.rehearsalId)||!id(p.meetingId)||!id(p.attemptId)||
   !id(p.organizationId)||!id(p.workerId)||!id(p.normalRoomName)||!Number.isSafeInteger(p.endsAt)||
   p.endsAt-at<5000||p.endsAt-at>(authorizedMode==='multi-meet-v3'?30*60_000:120_000))return null;
  const scope=JSON.stringify([p.rehearsalId,p.organizationId,p.meetingId,p.attemptId,p.workerId,p.normalRoomName,p.endsAt]);
  const name='setu-xcv-'+hmac('room:'+scope).slice(0,40);
  return {name,tag:'setu-transcribe:'+hmac('metadata:'+scope)};
 }
 async function current(binding,ref){
  const scope=scopeOf(binding);
  if(!scope||!ref||scope.name!==ref.name||typeof ref.sid!=='string'||!/^RM_[A-Za-z0-9]+$/.test(ref.sid))return null;
  const rows=await provider.listRooms([scope.name]);
  return rows.length===1&&rows[0]?.name===scope.name&&rows[0]?.sid===ref.sid&&equal(rows[0].metadata,scope.tag)?rows[0]:null;
 }
 async function mint(binding,room,identity,video){
  const ttl=Math.min(25,Math.floor((binding.endsAt-now())/1000));
  if(ttl<5)return null;
  const token=new sdk.AccessToken(key,secret,{identity,ttl});
  token.addGrant({...noAdmin,room:room.name,roomJoin:true,...video});
  return {providerOrigin:origin,token:await token.toJwt()};
 }
 function publisherIdentity(p,session){
  return 'setu-caption-'+createHash('sha256').update(JSON.stringify([p.rehearsalId,p.attemptId,session.callIdentity,
    session.callParticipantSid,session.connectionEpoch])).digest('hex').slice(0,35);
 }
 async function isUnmuted(binding,session){
   const row=await provider.getParticipant(binding.normalRoomName,session.callIdentity);
   return row?.identity===session.callIdentity&&row.sid===session.callParticipantSid&&
     row.tracks?.some(t=>t?.source===sdk.TrackSource.MICROPHONE&&t.type===sdk.TrackType.AUDIO&&t.muted===false);
 }
 function validSession(binding,s){
  return s?.rehearsalId===binding.rehearsalId&&s.attemptId===binding.attemptId&&id(s.connectionEpoch)&&
    id(s.callIdentity)&&/^PA_[A-Za-z0-9]+$/.test(s.callParticipantSid??'')&&
    s.acknowledged===true&&s.current===true;
 }
 return {
  providerOrigin:origin,
  async observeCallMicrophone(binding,identity){
   if(!id(binding?.normalRoomName)||!id(identity))return null;
   try{
    const row=await provider.getParticipant(binding.normalRoomName,identity);
    if(row?.identity!==identity||!/^PA_[A-Za-z0-9]+$/.test(row.sid??''))return null;
    return {callSid:row.sid,unmuted:row.tracks?.some(t=>t.source===sdk.TrackSource.MICROPHONE&&t.type===sdk.TrackType.AUDIO&&t.muted===false)===true};
   }catch{return null;}
  },
  // Call only inside a successful atomic or idempotent start reservation.
  async startAuthorized(binding){
    const scope=scopeOf(binding);if(!scope)return null;
    const row=await provider.createRoom({name:scope.name,metadata:scope.tag,emptyTimeout:authorizedMode==='multi-meet-v3'?45:20,departureTimeout:5,maxParticipants:6});
    const ref={name:scope.name,sid:row?.sid};
    return await current(binding,ref)?ref:null;
  },
  async issueSubscriber(a,claim){
    const binding=claim?.providerBinding;
    if(!binding||a.workerId!==binding.workerId||a.rehearsalId!==binding.rehearsalId||a.providerOrigin!==origin||
      claim.attemptId!==binding.attemptId||claim.roomSid!==claim.providerRoom?.sid||!id(claim.providerRun))return null;
    const room=await current(binding,claim.providerRoom);if(!room)return null;
    return mint(binding,room,claim.providerRun,{canSubscribe:true,canPublish:false});
  },
  async issuePublisher(binding,ref,session){
    if(!validSession(binding,session)||!await isUnmuted(binding,session))return null;
    const room=await current(binding,ref);if(!room)return null;
    return mint(binding,room,publisherIdentity(binding,session),{canSubscribe:false,canPublish:true,canPublishSources:[sdk.TrackSource.MICROPHONE]});
  },
  async observePublisher(binding,ref,session){
    if(!validSession(binding,session)||!await current(binding,ref)||!await isUnmuted(binding,session))return null;
    const identity=publisherIdentity(binding,session);
    const row=await provider.getParticipant(ref.name,identity);
    if(row?.identity!==identity||!/^PA_[A-Za-z0-9]+$/.test(row.sid??''))return null;
    return {identity,participantSid:row.sid,roomSid:ref.sid,tracks:(row.tracks??[]).filter(x=>x.type===sdk.TrackType.AUDIO&&
      x.source===sdk.TrackSource.MICROPHONE&&x.muted===false&&/^TR_[A-Za-z0-9]+$/.test(x.sid??'')&&
      /^setu-capture-[A-Za-z0-9_-]{32,64}$/.test(x.name??'')).map(({sid,name})=>({sid,name}))};
  },
  async closeAuthorized(binding,ref){
   if(!await current(binding,ref))return false;
   await provider.deleteRoom(ref.name);
   return true;
  },
 };
}
