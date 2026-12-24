import {createHmac,timingSafeEqual} from 'node:crypto';
import {Buffer} from 'node:buffer';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const validScope=s=>s&&uuid.test(s.eventId)&&uuid.test(s.organizationId)&&uuid.test(s.ownerId)&&Number.isSafeInteger(s.revision)&&s.revision>0&&Number.isSafeInteger(s.endsAt);
const safeEqual=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const display=(x,y)=>typeof x==='string'&&x.trim().length>0&&x.length<=64&&!/[\p{C}\p{Zl}\p{Zp}]/u.test(x)?x.trim():y;
// Normal call uses a separate room from transcript. Existing project keys stay
// server-side; all participants get only narrow ordinary room JWTs.
export function multiMeetCallProvider({env,sdk,rooms,now=Date.now}){
 const origin=env.LIVEKIT_URL?.replace(/\/$/,'');
 const key=env.LIVEKIT_API_KEY,secret=env.LIVEKIT_API_SECRET;
 if(!/^wss:\/\/[a-z0-9][a-z0-9-]*\.livekit\.cloud$/.test(origin??'')||!key||!secret||secret.length<20||!sdk?.AccessToken)return null;
 rooms=rooms??new sdk.RoomServiceClient(origin.replace('wss:','https:'),key,secret,{requestTimeout:4});
 const derive=s=>validScope(s)?{name:'setu-ext-'+s.organizationId+'-'+s.eventId+'-'+s.revision,
  tag:'setu-meet-v3:'+createHmac('sha256',secret).update(JSON.stringify([s.organizationId,s.eventId,s.ownerId,s.revision,s.endsAt])).digest('hex')}:null;
 async function existing(s){
  const d=derive(s);if(!d)return null;const list=await rooms.listRooms([d.name]);
  return list.length===1&&list[0].name===d.name&&/^RM_[A-Za-z0-9]{3,96}$/.test(list[0].sid)&&safeEqual(list[0].metadata,d.tag)&&list[0].maxParticipants===5?list[0]:null;
 }
 async function ensure(s){
  const d=derive(s);if(!d||s.endsAt-now()<5000)return null;
  let room=await existing(s);if(room)return room;
  // Do not overwrite an existing room with mismatched metadata.
  if((await rooms.listRooms([d.name])).length)return null;
  const created=await rooms.createRoom({name:d.name,metadata:d.tag,maxParticipants:5,emptyTimeout:30,departureTimeout:10});
  room=await existing(s);return room?.sid===created.sid?room:null;
 }
 async function token(s,participant,name,host){
  const ttl=Math.min(90,Math.floor((s.endsAt-now())/1000));
  if(ttl<5||host&&participant!==s.ownerId||!host&&!/^guest-[0-9a-f-]{36}$/.test(participant))return null;
  const room=host?await ensure(s):await existing(s);if(!room)return null;
  const access=new sdk.AccessToken(key,secret,{identity:participant,name:display(name,host?'Organizer':'Guest'),ttl});
  access.addGrant({room:room.name,roomJoin:true,canPublish:true,canSubscribe:true,canPublishData:true,
   roomAdmin:false,roomRecord:false,roomCreate:false,ingressAdmin:false,canUpdateOwnMetadata:false,
   canPublishSources:[sdk.TrackSource.MICROPHONE,sdk.TrackSource.CAMERA,sdk.TrackSource.SCREEN_SHARE]});
  return {providerOrigin:origin,roomName:room.name,roomSid:room.sid,token:await access.toJwt(),expiresAt:now()+ttl*1000};
 }
 function active(x){
  if(sdk.ParticipantInfo_State?.ACTIVE===undefined||x?.state!==sdk.ParticipantInfo_State.ACTIVE||!/^PA_[A-Za-z0-9]{3,96}$/.test(x.sid??''))return null;
  return {callSid:x.sid,unmuted:x.tracks?.some(t=>t.source===sdk.TrackSource.MICROPHONE&&t.type===sdk.TrackType.AUDIO&&t.muted===false)===true};
 }
 return {derive,existing,ensure,
  hostToken:(s,name)=>token(s,s.ownerId,name,true),
  guestToken:(s,guest,name)=>uuid.test(guest)?token(s,'guest-'+guest,name,false):null,
  async remove(s,guest){const room=await existing(s);if(!room||!uuid.test(guest))return false;await rooms.removeParticipant(room.name,'guest-'+guest,{revokeTokenTs:BigInt(Math.floor(now()/1000)+30)});return true;},
  async close(s){const room=await existing(s);if(!room)return false;await rooms.deleteRoom(room.name);return true;},
  async observe(s,participant){const room=await existing(s);if(!room)return null;
   try{const x=await rooms.getParticipant(room.name,participant);return x?.identity===participant?active(x):null;}catch{return null;}
  },
  async observeActive(s){const room=await existing(s);if(!room)return null;
   try{const people=await rooms.listParticipants(room.name);return new Map(people.flatMap(p=>{const a=active(p);return a?[[p.identity,a]]:[];}));}catch{return null;}
  }
 };
}
