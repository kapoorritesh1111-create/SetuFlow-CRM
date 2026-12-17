import {createHash,randomBytes} from 'node:crypto';
export type CalendarMeeting={
  organizationId:string;eventId:string;ownerId:string;title:string;startsAtMs:number;endsAtMs:number;
  status:'scheduled'|'canceled';attendees:readonly string[];timeZone:string;revision:number;
};
export type OrganizerContext={organizationId:string;userId:string;activeMember:boolean;canSendMail:boolean};
type PrivateInvitation={
  organizationId:string;eventId:string;ownerId:string;recipient:string;revision:number;
  proofHash:string;opensAtMs:number;expiresAtMs:number;
};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const email=/^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,189}\.[A-Za-z]{2,24}$/;
const forbidden=/[\p{C}\p{Zl}\p{Zp}]/u;
const secret=/^[A-Za-z0-9_-]{43}$/;
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const minute=60_000;
export type ScheduledInvitePorts={
  event:(eventId:string)=>Promise<CalendarMeeting|null>;
  // Only the delivery request gets the URL fragment. The guest store keeps the
  // digest. Issue the owner-visible draft before any Mail transmission.
  reserve:(invitation:PrivateInvitation)=>Promise<boolean>;
  redeemCurrent:(x:{eventId:string;proofHash:string;revision:number;atMs:number})=>Promise<boolean>;
};

function guestSite(origin:string){
  try{
    const u=new URL(origin);
    return u.protocol==='https:'&&u.origin===origin&&!u.port&&!u.username&&!u.password;
  }catch{return false;}
}
function matchesOwner(e:CalendarMeeting|undefined|null,o:OrganizerContext,eventId:string){
  return !!e&&e.status==='scheduled'&&e.eventId===eventId&&e.organizationId===o.organizationId&&
    e.ownerId===o.userId&&o.activeMember&&o.canSendMail;
}
export function scheduledGuestInvitations(ports:ScheduledInvitePorts,approvedGuestOrigin:string,now=Date.now){
  if(!guestSite(approvedGuestOrigin))throw Error('Expected the configured isolated guest host');
  return {
    async draft(eventId:string,as:OrganizerContext,recipient:string){
      const addr=recipient.trim().toLowerCase(),event=uuid.test(eventId)?await ports.event(eventId):null,at=now();
      if(!matchesOwner(event,as,eventId)||!event||!email.test(addr)||!event.attendees.some(a=>a.trim().toLowerCase()===addr)||
        !event.title.trim()||event.title.length>128||forbidden.test(event.title)||!Number.isSafeInteger(event.revision)||event.revision<1||
        !Number.isSafeInteger(event.startsAtMs)||!Number.isSafeInteger(event.endsAtMs)||event.endsAtMs<=event.startsAtMs||event.endsAtMs<=at)return null;
      let when:string;
      try{when=new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:event.timeZone}).formatRange(
        new Date(event.startsAtMs),new Date(event.endsAtMs))+' ('+event.timeZone+')';}catch{return null;}
      const proof=randomBytes(32).toString('base64url');
      const saved=await ports.reserve({eventId,organizationId:event.organizationId,ownerId:event.ownerId,recipient:addr,
        revision:event.revision,proofHash:hash(proof),opensAtMs:event.startsAtMs-15*minute,expiresAtMs:event.endsAtMs});
      if(!saved)return null;
      const url=new URL('/join/'+eventId,approvedGuestOrigin);url.hash='invite='+proof;
      return {to:addr,link:url.href,subject:'Invitation: '+event.title,
        text:event.title+'\n'+when+'\n\nJoin in your browser: '+url.href+
        '\n\nCheck your camera and microphone, then ask to join. No SETU account is required.',sent:false as const};
    },
    // Only on explicit guest submission, never an email preview GET. The store
    // atomically checks the digest, owner/event/revision window and replay status.
    async requestLobby(eventId:string,proof:string){
      const at=now();
      if(!uuid.test(eventId)||!secret.test(proof)||!Number.isSafeInteger(at))return false;
      const event=await ports.event(eventId);
      if(!event||event.eventId!==eventId||event.status!=='scheduled'||at<event.startsAtMs-15*minute||at>=event.endsAtMs)return false;
      return ports.redeemCurrent({eventId,proofHash:hash(proof),revision:event.revision,atMs:at});
    },
  };
}
