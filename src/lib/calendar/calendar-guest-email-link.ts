const id=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const token=/^#invite=[A-Za-z0-9_-]{43}$/;
function exactGuestShare(u:URL,guestOrigin:string,eventId:string){
  if(u.protocol!=='https:'||u.origin!==guestOrigin||u.username||u.password||u.hash||
    u.pathname!=='/join/'+eventId)return false;
  const params=Array.from(u.searchParams.entries());
  return params.length===1&&params[0][0]==='_vercel_share'&&/^[A-Za-z0-9_-]{16,256}$/.test(params[0][1]);
}
export function calendarGuestEmailLink(input:unknown,approvedGuestOrigin:string,eventId:string){
  if(typeof input!=='string'||input.length>450||!id.test(eventId))return null;
  try{
    const u=new URL(input);
    return u.protocol==='https:'&&u.origin===approvedGuestOrigin&&!u.port&&!u.username&&!u.password&&
      u.pathname==='/join/'+eventId&&!u.search&&token.test(u.hash)?u.href:null;
  }catch{return null;}
}

// Only a bounded, deployment-scoped guest share is supported for this preview.
// Do not accept automation bypass tokens, Workspace URLs, or browser input.
export function guestPreviewShare(input:unknown,guestOrigin:string,eventId:string,endsAt:number,shareEndsAt:number){
  if(typeof input!=='string'||input.length>500||!id.test(eventId)||!Number.isSafeInteger(shareEndsAt)||
    shareEndsAt<endsAt||shareEndsAt>endsAt+5*60_000||shareEndsAt<=Date.now())return null;
  try{
    const u=new URL(input);
    return exactGuestShare(u,guestOrigin,eventId)?u:null;
  }catch{return null;}
}

export function calendarGuestEmailLinkWithShare(input:unknown,approvedGuestOrigin:string,eventId:string,share:URL){
  const invite=calendarGuestEmailLink(input,approvedGuestOrigin,eventId);
  if(!invite||!exactGuestShare(share,approvedGuestOrigin,eventId))return null;
  const u=new URL(share.href);
  u.hash=new URL(invite).hash;
  return u.href;
}

const nativeGuestOrigins = [
  'https://meet.setuflowcrm.com',
  'https://setu-meet-guest.vercel.app',
] as const;

/** Keep the email's guest pass visible when the reader promotes the ICS
 * attachment into an invitation card. Match the event and actual mailbox;
 * never copy this URL into the parsed invitation (which is imported to DB). */
export function nativeGuestEmailJoinLink(invite: {
  method: string; uid: string; attendees: Array<{ email: string }>;
}, mailboxAddress: string, html: string | null | undefined) {
  const suffix='@setuflowcrm.com';
  if(invite.method!=='REQUEST'||!invite.uid.endsWith(suffix)||
     !invite.attendees.some(a=>a.email.toLowerCase()===mailboxAddress.trim().toLowerCase()))return null;
  const eventId=invite.uid.slice(0,-suffix.length);
  if(!id.test(eventId)||typeof html!=='string'||html.length>1_000_000)return null;
  const links=new Set<string>();
  for(const match of html.matchAll(/\bhref\s*=\s*["']([^"'<>]{1,450})["']/gi)){
    for(const origin of nativeGuestOrigins){
      const link=calendarGuestEmailLink(match[1],origin,eventId);
      if(link)links.add(link);
    }
  }
  return links.size===1?[...links][0]:null;
}
