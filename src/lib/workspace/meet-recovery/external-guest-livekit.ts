import {AccessToken,RoomServiceClient,TrackSource} from 'livekit-server-sdk';
import type {ExternalGuestMediaGrant,ExternalGuestProvider} from './external-guest-admission';

const uid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const roomPattern=new RegExp('^setu-ext-'+uid+'-'+uid+'-[1-9][0-9]{0,9}$');
const guestPattern=new RegExp('^guest-'+uid+'$');
const origin=/^wss:\/\/[a-z0-9][a-z0-9-]*\.livekit\.cloud$/;
type RemoveParticipant=Pick<RoomServiceClient,'removeParticipant'>;

export function externalGuestLiveKit({
  providerOrigin,key,secret,now=Date.now,rooms,
}:{
  providerOrigin:string;key:string;secret:string;now?:()=>number;rooms?:RemoveParticipant;
}):ExternalGuestProvider{
  if(!key||secret.length<20||!origin.test(providerOrigin))throw Error('Invalid external guest media configuration');
  const client=rooms??new RoomServiceClient(providerOrigin.replace(/^wss:/,'https:'),key,secret);
  return {
    async sign(grant:ExternalGuestMediaGrant){
      if(!roomPattern.test(grant.room)||!guestPattern.test(grant.identity)||
        !Number.isSafeInteger(grant.ttlSeconds)||grant.ttlSeconds<1||grant.ttlSeconds>119)
        throw Error('Invalid scoped guest grant');
      const token=new AccessToken(key,secret,{identity:grant.identity,name:grant.name,ttl:grant.ttlSeconds});
      token.addGrant({
        room:grant.room,roomJoin:true,canPublish:true,canSubscribe:true,canPublishData:false,
        roomAdmin:false,roomRecord:false,roomCreate:false,ingressAdmin:false,canUpdateOwnMetadata:false,
        canPublishSources:[TrackSource.MICROPHONE,TrackSource.CAMERA,...(grant.allowScreenShare===true?[TrackSource.SCREEN_SHARE]:[])],
      });
      return token.toJwt();
    },
    async remove(room,identity){
      if(!roomPattern.test(room)||!guestPattern.test(identity))throw Error('Invalid scoped guest removal');
      // Use an explicit cutoff plus 30s skew; the revoked proof cannot receive any
      // later app grant. This also avoids a “participant not present” race on LiveKit Cloud.
      await client.removeParticipant(room,identity,{revokeTokenTs:BigInt(Math.floor(now()/1000)+30)});
    },
  };
}

// Only the protected host app can request this wrapper. Its inputs must come
// from the verified organizer and fixed pilot room, never a client request body.
export function externalGuestOrganizerLiveKit({
  providerOrigin,key,secret,rooms,
}:{
  providerOrigin:string;key:string;secret:string;rooms?:Pick<RoomServiceClient,'deleteRoom'>;
}){
  if(!key||secret.length<20||!origin.test(providerOrigin))throw Error('Invalid organizer media configuration');
  const client=rooms??new RoomServiceClient(providerOrigin.replace(/^wss:/,'https:'),key,secret);
  const memberId=new RegExp('^'+uid+'$');
  return {
    async sign(room:string,ownerId:string,displayName:string,ttlSeconds:number){
      if(!roomPattern.test(room)||!memberId.test(ownerId)||!Number.isSafeInteger(ttlSeconds)||ttlSeconds<1||ttlSeconds>119)
        throw Error('Invalid scoped organizer grant');
      const token=new AccessToken(key,secret,{identity:ownerId,name:displayName,ttl:ttlSeconds});
      token.addGrant({room,roomJoin:true,canPublish:true,canSubscribe:true,canPublishData:false,
        roomAdmin:false,roomRecord:false,roomCreate:false,ingressAdmin:false,canUpdateOwnMetadata:false,
        canPublishSources:[TrackSource.MICROPHONE,TrackSource.CAMERA,TrackSource.SCREEN_SHARE]});
      return token.toJwt();
    },
    async close(room:string){
      if(!roomPattern.test(room))throw Error('Invalid scoped room closure');
      await client.deleteRoom(room);
    },
  };
}
