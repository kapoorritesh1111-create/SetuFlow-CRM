import {createHash,randomBytes,randomUUID} from 'node:crypto';

// Server-side, intentionally not imported by hosted routes. Extends the local
// waiting-room contract with durable compare-and-set commands and media grants.
export type ExternalGuestRoom={
  organizationId:string;eventId:string;ownerId:string;revision:number;
  opensAt:number;endsAt:number;open:boolean;providerOrigin:string;
  allowScreenShare:boolean;externalGuestLimit:number;
};
type Host={organizationId:string;userId:string;activeMember:boolean};
export type ExternalGuestStatus='waiting'|'admitted'|'declined'|'revoked';
export type ExternalGuestRow={id:string;name:string;status:ExternalGuestStatus;expiresAt:number};
export type ExternalGuestRemoval={id:string;removed:boolean};

export interface ExternalGuestStore{
  // Store the digest, not the bearer value. Reserve (max) slots atomically per scope.
  issue(scope:string,id:string,ticketHash:string,expiresAt:number,max:number):Promise<boolean>;
  // A single transaction consumes the unexpired ticket and assigns the new proof digest.
  redeem(scope:string,ticketHash:string,proofHash:string,name:string,now:number,expiresAt:number):Promise<boolean>;
  guest(scope:string,proofHash:string,now:number):Promise<ExternalGuestRow|null>;
  list(scope:string,now:number):Promise<ExternalGuestRow[]>;
  transition(scope:string,id:string,now:number,next:'admitted'|'declined'):Promise<boolean>;
  // Revocation is durable before provider/connection removal; transitions never reopen grants.
  revoke(scope:string,id:string,now:number):Promise<ExternalGuestRemoval|null>;
  confirmRemoved(scope:string,id:string):Promise<boolean>;
}

export type ExternalGuestMediaGrant={
  identity:string;room:string;name:string;ttlSeconds:number;allowScreenShare:boolean;
};
export type ExternalGuestProvider={
  sign:(grant:ExternalGuestMediaGrant)=>Promise<string>;
  remove:(room:string,identity:string)=>Promise<void>;
};

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const secret=/^[A-Za-z0-9_-]{43}$/;
const jwt=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const origin=/^wss:\/\/[a-z0-9][a-z0-9-]*\.livekit\.cloud$/;
const hash=(raw:string)=>createHash('sha256').update(raw).digest('hex');
const makeSecret=()=>randomBytes(32).toString('base64url');
const ID_PREFIX='guest-';
const minute=60_000;

function limitedRoom(room:ExternalGuestRoom|null,now:number){
  if(!room||!room.open||!room.organizationId||!room.eventId||
    ![room.organizationId,room.eventId,room.ownerId].every(id=>uuid.test(id))||
    ![room.revision,now,room.opensAt,room.endsAt,room.externalGuestLimit].every(Number.isSafeInteger)||
    room.revision<1||room.revision>2147483647||room.externalGuestLimit<1||room.externalGuestLimit>9||
    now<room.opensAt||now>=room.endsAt||room.endsAt-room.opensAt>120*minute||
    typeof room.allowScreenShare!=='boolean'||!origin.test(room.providerOrigin))return null;
  // The authenticated host must use this exact same room. Revision changes
  // rotate the media room as well as isolating existing bearer sessions.
  const mediaRoom='setu-ext-'+room.organizationId+'-'+room.eventId+'-'+room.revision;
  const scope=hash(JSON.stringify([mediaRoom,room.ownerId,room.opensAt,room.endsAt,room.providerOrigin,
    room.allowScreenShare,room.externalGuestLimit]));
  return {scope,mediaRoom,room};
}
// Identifier for scoped cleanup even if the room has stopped admitting callers.
export function externalGuestCleanupRoom(room:ExternalGuestRoom){
  return limitedRoom({...room,open:true},room.opensAt)?.mediaRoom??null;
}
export function externalGuestMediaRoom(room:ExternalGuestRoom,now:number){
  return limitedRoom(room,now)?.mediaRoom??null;
}
function guestName(input:unknown){
  if(typeof input!=='string'||input.length>240||/[\p{C}\p{Zl}\p{Zp}@]/u.test(input))return null;
  const name=input.trim().normalize('NFC');
  return name&&Array.from(name).length<=60?name:null;
}
function hostFor(room:ExternalGuestRoom,actor:Host|null){
  return Boolean(actor?.activeMember===true&&actor.organizationId===room.organizationId&&actor.userId===room.ownerId);
}

export function externalGuestAdmission({store,provider,loadRoom,now}:{
  store:ExternalGuestStore;provider:ExternalGuestProvider;loadRoom:()=>Promise<ExternalGuestRoom|null>;now:()=>number;
}){
  // loadRoom must bind to a validated route/event and canonical tenant context.
  // Do not pass a browser-supplied tenant id, owner id, provider, or permission.
  async function current(){const room=await loadRoom();return limitedRoom(room,now());}
  async function issue(actor:Host|null){
    const limit=await current();
    if(!limit||!hostFor(limit.room,actor))return null;
    const ticket=makeSecret(),expiresAt=Math.min(now()+5*minute,limit.room.endsAt);
    if(expiresAt<=now()||!await store.issue(limit.scope,randomUUID(),hash(ticket),expiresAt,limit.room.externalGuestLimit))return null;
    return {ticket,expiresAt};
  }
  async function redeem(ticket:unknown,nameInput:unknown){
    const name=guestName(nameInput);
    if(typeof ticket!=='string'||!secret.test(ticket)||!name)return null;
    const limit=await current();
    if(!limit)return null;
    const proof=makeSecret(),issuedAt=now(),expiresAt=limit.room.endsAt;
    if(expiresAt<=issuedAt||
      !await store.redeem(limit.scope,hash(ticket),hash(proof),name,issuedAt,expiresAt))return null;
    // Transport must set this as an HTTP-only secure cookie, never in the JSON response.
    return {proof,expiresAt,status:'waiting' as const};
  }
  async function status(proof:unknown){
    if(typeof proof!=='string'||!secret.test(proof))return null;
    const limit=await current();
    if(!limit)return null;
    const row=await store.guest(limit.scope,hash(proof),now());
    return row?{status:row.status}:null;
  }
  async function list(actor:Host|null){
    const limit=await current();
    if(!limit||!hostFor(limit.room,actor))return null;
    return (await store.list(limit.scope,now())).map(({id,name,status})=>({id,name,status}));
  }
  async function transition(actor:Host|null,id:unknown,action:'admitted'|'declined'){
    if(typeof id!=='string'||!uuid.test(id)||!['admitted','declined'].includes(action))return null;
    const limit=await current();
    if(!limit||!hostFor(limit.room,actor)||!await store.transition(limit.scope,id,now(),action))return null;
    return {status:action};
  }
  async function revoke(actor:Host|null,id:unknown){
    if(typeof id!=='string'||!uuid.test(id))return null;
    const limit=await current();
    if(!limit||!hostFor(limit.room,actor))return null;
    const record=await store.revoke(limit.scope,id,now());
    if(!record)return null;
    if(record.removed)return {status:'revoked' as const,disconnectPending:false};
    try{
      await provider.remove(limit.mediaRoom,ID_PREFIX+record.id);
      if(await store.confirmRemoved(limit.scope,record.id))return {status:'revoked' as const,disconnectPending:false};
    }catch { /* Do not restore authorization. The host can retry removal. */ }
    return {status:'revoked' as const,disconnectPending:true};
  }
  async function token(proof:unknown){
    if(typeof proof!=='string'||!secret.test(proof))return null;
    try{
      const limit=await current();if(!limit)return null;
      const proofHash=hash(proof);
      const row=await store.guest(limit.scope,proofHash,now());
      if(!row||row.status!=='admitted'||!uuid.test(row.id))return null;
      const issuedAt=now(),ttlSeconds=Math.min(119,Math.floor((Math.min(row.expiresAt,limit.room.endsAt)-issuedAt)/1000)-1);
      if(ttlSeconds<1)return null;
      const grant={identity:ID_PREFIX+row.id,room:limit.mediaRoom,name:row.name,ttlSeconds,
        allowScreenShare:limit.room.allowScreenShare};
      const signed=await provider.sign(grant);
      const after=await current();
      if(!after||after.scope!==limit.scope||typeof signed!=='string'||signed.length>16384||!jwt.test(signed))return null;
      const fresh=await store.guest(after.scope,proofHash,now());
      const checkedAt=now();
      if(!fresh||fresh.status!=='admitted'||fresh.id!==row.id||fresh.name!==row.name||fresh.expiresAt!==row.expiresAt||
         checkedAt<issuedAt||checkedAt>=issuedAt+ttlSeconds*1000)return null;
      return {url:after.room.providerOrigin,token:signed};
    }catch{return null;}
  }
  return {issue,redeem,status,list,transition,revoke,token};
}
