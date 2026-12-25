import {resolveUserMailbox} from '@/lib/mail/resolve-user-mailbox';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {productionMultiMeetEnabled} from '@/lib/workspace/meet-recovery/multi-meet-route.mjs';
import {dateTimeLocalValue,isValidTimeZone,localDateTimeToUtc} from './recurrence';
import {deliverCalendarInvitations,preflightScopedCalendarSender} from './invite-delivery';
import {calendarGuestEmailLink} from './calendar-guest-email-link';
import {nativeMeetingTimeError} from './event-editor';
import {NATIVE_CALENDAR_GUEST_LIMIT, nativeCalendarGuestAddress as address} from './people-editor';
const headers={'Cache-Control':'private,no-store','X-Robots-Tag':'noindex','X-Content-Type-Options':'nosniff'};
const reply=(code:number,body?:object)=>body?Response.json(body,{status:code,headers}):new Response(null,{status:code,headers});
const uid=/^[a-f0-9-]{36}$/;
const jwt=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
// Calendar's datetime-local field has no UTC offset. Reject repeated DST
// times rather than silently moving a guest by an hour (or a half-hour).
function ambiguousWallTime(date:Date,zone:string) {
 const local=dateTimeLocalValue(date,zone);
 return [-180,-120,-90,-60,-45,-30,30,45,60,90,120,180].some(
  minutes=>dateTimeLocalValue(new Date(+date+minutes*60_000),zone)===local);
}
export function createMultiMeetScheduler({env,loadWorkspace,verifySession,loadCalendarDb,loadAdminDb,fetcher=(...args)=>fetch(...args),deliver=deliverCalendarInvitations,preflight=preflightScopedCalendarSender,now=Date.now}:{
 env:NodeJS.ProcessEnv;loadWorkspace:()=>Promise<any>;verifySession:(id:string)=>Promise<boolean>;loadCalendarDb:()=>Promise<any>;loadAdminDb?:()=>any;fetcher?:typeof fetch;deliver?:typeof deliverCalendarInvitations;preflight?:typeof preflightScopedCalendarSender;now?:()=>number;
}){
 return async(req:Request)=>{
  try{
   const url=new URL(req.url),token=req.headers.get('x-vercel-oidc-token')??'';
   if(!productionMultiMeetEnabled(env,url)||req.method!=='POST'||url.search||req.headers.get('origin')!==url.origin||req.headers.get('sec-fetch-site')!=='same-origin'||req.headers.get('content-type')!=='application/json'||!jwt.test(token))return reply(404);
   const origin=env.SETU_WORKSPACE_MEET_GUEST_ORIGIN??'';
   const guest=new URL(origin);
   if(guest.protocol!=='https:'||guest.origin!==origin||guest.port||guest.username||guest.password||guest.search||guest.hash||guest.origin===url.origin)return reply(404);
   const w=await loadWorkspace(),ownerId=w.user?.id,organizationId=w.organization?.id;
   if(!uid.test(ownerId)||!uid.test(organizationId)||w.membership?.user_id!==ownerId||w.membership.organization_id!==organizationId||w.membership.is_active!==true||!await verifySession(ownerId))return reply(404);
   const db=await loadCalendarDb();
   const [access,grant]=await Promise.all([
      db.from('organization_member_product_access').select('mail_enabled').eq('organization_id',organizationId).eq('user_id',ownerId).maybeSingle(),
      db.from('org_module_grants').select('enabled').eq('organization_id',organizationId).eq('module_key','setu_mail').maybeSingle()
   ]);
   if(access.error||grant.error||access.data?.mail_enabled!==true||grant.data?.enabled!==true||!await resolveUserMailbox(db,organizationId,ownerId))return reply(404);
   const stream=req.body?.getReader();if(!stream)return reply(400);
   let chunks:Uint8Array[]=[],size=0;try{for(;;){const {value,done}=await stream.read();if(done)break;size+=value.length;if(size>8192){await stream.cancel();return reply(400);}chunks.push(value);}}finally{stream.releaseLock();}
   const b=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(Buffer.concat(chunks)));
   const verifySender=async(sender:string)=>{
    try{const domains=JSON.parse(env.SETU_WORKSPACE_MEET_RESEND_DOMAIN_IDS??'{}'),domain=sender.split('@').at(-1)??'',id=domains[domain];
     if(!['setuflowcrm.com','setugroups.com'].includes(domain)||!uid.test(id)||!env.RESEND_API_KEY)return false;
     const r=await fetcher('https://api.resend.com/domains/'+id,{method:'GET',headers:{Authorization:'Bearer '+env.RESEND_API_KEY},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(4500)});
     const d=r.ok?await r.json():null;return d?.id===id&&d.name===domain&&d.status==='verified'&&d.capabilities?.sending==='enabled'&&d.click_tracking===false;
    }catch{return false;}
   };
   const organizerName=String(w.profile?.full_name??'SETU Calendar').replace(/[\p{C}\p{Zl}\p{Zp}]/gu,' ').trim().slice(0,120)||'SETU Calendar';
   const rescheduleEnabled=env.SETU_WORKSPACE_MEET_RESCHEDULE_ENABLED==='true';
   const scope={organization_id:organizationId,owner_user_id:ownerId};
   const textOK=(x:unknown,max:number)=>x===undefined||(typeof x==='string'&&x.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(x));
   const nativeInvitationWarning:Record<string,string>={
    partial:'Meeting saved, but only some guest updates were confirmed.',
    not_sent:'Meeting saved, but the updated invitations were not sent.',
    not_confirmed:'Meeting saved, but guest updates could not be confirmed. Do not resend by saving again.',
   };

   if(b?.operation==='edit'||b?.operation==='forward'||b?.operation==='copy_invitation'){
    const copy=b.operation==='copy_invitation';
    if(!uid.test(b.eventId)||!loadAdminDb)return reply(404);
    const eventId=b.eventId;
    const {data:event,error}=await db.from('calendar_events').select('*,calendar_attendees(*)').eq('id',eventId).eq('owner_user_id',ownerId).eq('organization_id',organizationId).single();
    if(error||event?.mail_private!==true||event?.visibility!=='private'||event?.meeting_metadata?.setu_meet_v3!==true||event?.meeting_url!=='/meet/event/'+eventId||event.status!=='confirmed')return reply(404);
    const admin=loadAdminDb();if(!admin)return reply(503);
    const attendees=Array.isArray(event.calendar_attendees)?event.calendar_attendees:[];
    if(copy){
     if(!['https://meet.setuflowcrm.com','https://setu-meet-guest.vercel.app'].includes(origin))return reply(404);
     const start=Date.parse(event.starts_at),end=Date.parse(event.ends_at),current=now();
     if(!Number.isFinite(start)||!Number.isFinite(end)||current<start-15*60_000||current>=end)
      return reply(409,{error:'Copy a guest link when the meeting joining window is open.'});
     if(Object.keys(b).length!==3||!Object.hasOwn(b,'email'))return reply(400,{error:'Enter only the intended attendee email address.'});
    }
    const withGuests=b.operation==='edit'&&attendees.length>0;
    if(withGuests&&!rescheduleEnabled)return reply(409,{error:'This meeting already has invitations. Rescheduling isn’t available for it yet.'});
    const manage=(op:string,data:object)=>admin.rpc('setu_workspace_calendar_owner_v3',{ev:eventId,org:organizationId,actor:ownerId,op,data});
    let payload:any;
    if(b.operation==='edit'){
     const start=localDateTimeToUtc(b.localStartsAt,b.timezone),end=localDateTimeToUtc(b.localEndsAt,b.timezone);
     if(!start||!end||!isValidTimeZone(b.timezone)||typeof b.title!=='string'||!b.title.trim()||b.title.length>128||/[\p{C}\p{Zl}\p{Zp}]/u.test(b.title))return reply(400,{error:'Enter valid meeting dates and title.'});
     if(withGuests&&(ambiguousWallTime(start,b.timezone)||ambiguousWallTime(end,b.timezone)))return reply(400,{error:'Choose an unambiguous meeting time outside the daylight-saving clock change.'});
     if (!textOK(b.description,2000)||!textOK(b.location,256)||!['busy','free','tentative','out_of_office','working_elsewhere'].includes(b.showAs)||
       !Number.isInteger(b.reminderMinutes)||b.reminderMinutes<0||b.reminderMinutes>10080||!Array.isArray(b.reminderChannels)||
       b.reminderChannels.length<1||b.reminderChannels.length>2||b.reminderChannels.some((c:unknown)=>c!=='in_app'&&c!=='email'))return reply(400,{error:'Check the meeting details and reminder.'});
     payload={title:b.title.trim(),startsAt:start.toISOString(),endsAt:end.toISOString(),timezone:b.timezone,description:b.description,location:b.location,showAs:b.showAs,reminderMinutes:b.reminderMinutes,reminderChannels:b.reminderChannels};
     if(withGuests){
      if(!Number.isSafeInteger(b.expectedSequence)||b.expectedSequence<0)return reply(409,{error:'Refresh Calendar before editing this meeting.'});
      const guests=Array.isArray(b.guests)?b.guests:[];
      const optional=Array.isArray(b.optionalGuests)?b.optionalGuests:[];
      if(guests.length!==attendees.length||new Set(guests).size!==guests.length||new Set(optional).size!==optional.length||
       optional.some((x:unknown)=>!guests.includes(x))||attendees.some((a:any)=>!guests.includes(a.email)||optional.includes(a.email)!==(a.attendee_type==='optional')))
       return reply(409,{error:'The guest list must stay the same. Use Forward invitation to add a guest.'});
      payload.expectedSequence=b.expectedSequence;
      payload.audience=attendees.slice().sort((a:any,j:any)=>a.id.localeCompare(j.id)).map((a:any)=>[a.email,a.attendee_type]);
     }
    }else{
     if(typeof b.email!=='string'||!address.test(b.email.trim()))return reply(400,{error:'Enter the guest email address.'});
     payload={email:b.email.trim().toLowerCase()};
    }
    const sender=b.operation==='forward'||withGuests?await preflight(scope,organizerName,verifySender):null;
    if((b.operation==='forward'||withGuests)&&!sender)return reply(409,{error:'No verified SETU invitation sender. Nothing changed.'});
    if(withGuests)payload.sender=sender;
    let boundForForward=false;
    if(b.operation==='forward'&&rescheduleEnabled){
      const {data:binding,error:bindingError}=await manage('bind_invite_sender',{sender});
      if(bindingError||(!binding?.bound&&!binding?.legacy))return reply(409,{error:'This meeting’s original invitation sender couldn’t be confirmed. No guest was added.'});
      boundForForward=binding.bound===true;
    }
    const {data:changed,error:changeError}=await manage(withGuests?'reschedule':copy?'forward':b.operation,payload);
    if(changeError)return reply(503,{error:'Meeting update could not be confirmed.'});
    if(!changed)return reply(404);
    if(changed.error){const messages:Record<string,string>={closed:'This meeting has ended.',already_invited:'This guest is already on the meeting. Ask them to use their original invitation.',capacity:'This meeting already has four guests.',invite_exists:'This meeting already has invitations. Rescheduling isn’t available for it yet.',started:'A meeting can only be edited before its joining window opens.',unverified_sender:'This meeting’s original invitation sender couldn’t be verified. Nothing changed.',stale:'The meeting has changed. Refresh Calendar and reopen it before saving.',unconfirmed_attendees:'One or more original invitations couldn’t be confirmed. Nothing changed.',delivery_in_progress:'Guest updates are still processing. Refresh Calendar in a moment.',invalid:'Check the meeting dates and details.'};return reply(409,{error:messages[changed.error]??'Meeting update not available.'});}
    if(b.operation==='edit'){
     if(!withGuests)return changed.edited===true?reply(200,{edited:true}):reply(503);
     const result=(status:string,sent:number,total:number)=>reply(200,{edited:changed.edited===true,unchanged:changed.unchanged===true,warning:nativeInvitationWarning[status],invitation:{status,sent,total}});
     if(changed.unchanged===true)return result(changed.status,changed.sent,changed.total);
     if(changed.edited!==true||!Number.isSafeInteger(changed.sequence)||changed.total!==attendees.length)return reply(503,{error:'Meeting update could not be confirmed.'});
     let status='not_sent',sent=0;
     try{
      const {data:current,error:reloadError}=await db.from('calendar_events').select('*,calendar_attendees(*)').eq('id',eventId).eq('owner_user_id',ownerId).eq('organization_id',organizationId).single();
      if(!reloadError&&current?.ics_sequence===changed.sequence&&current.mail_private===true&&current.visibility==='private'&&current.status==='confirmed'&&
       current.meeting_metadata?.setu_meet_v3===true&&current.meeting_url==='/meet/event/'+eventId&&current.calendar_attendees.length===attendees.length&&
       current.calendar_attendees.every((a:any)=>attendees.some((old:any)=>old.id===a.id&&old.email===a.email&&old.attendee_type===a.attendee_type))){
       const delivered=await deliver({db,event:current,organizerName,organizerEmail:sender??'',origin:url.origin,action:'update',outsideMeet:{
        approvedGuestOrigin:origin,productionMultiMeet:true,originalOrganizer:sender??undefined,nativeReschedule:true,outsideAttendeeIds:new Set(attendees.map((a:any)=>a.id)),
        clickTrackingDisabled:async address=>address===sender&&await verifySender(address),
        perRecipientLink:async(id,email)=>{
         const attendee=current.calendar_attendees.find((a:any)=>a.email===email);
         if(id!==eventId||!attendee)return null;
         const proof=randomBytes(32).toString('base64url');
         const digest=createHash('sha256').update(proof).digest('hex');
         const result=await admin.rpc('setu_workspace_meet_update_invite_v3',{ev:eventId,org:organizationId,actor:ownerId,attendee:attendee.id,seq:changed.sequence,digest_value:digest});
         return result.error||result.data!==true?null:calendarGuestEmailLink(origin+'/join/'+eventId+'#invite='+proof,origin,eventId);
        }
       }});
       sent=delivered.sent;
       status=sent===changed.total&&delivered.ok?'accepted':sent>0?'partial':delivered.outsideSubmissionAttempted?'not_confirmed':'not_sent';
      }
     }catch{status='not_confirmed';}
     try{
      const {data:done,error:doneError}=await manage('finish_reschedule',{sequence:changed.sequence,status,accepted:sent});
      if(doneError||done!==true)return result('not_confirmed',sent,changed.total);
     }catch{return result('not_confirmed',sent,changed.total);}
     return result(status,sent,changed.total);
    }
    if(!uid.test(changed.attendeeId))return reply(503);
    const gateway=async(operation:string,input:object={})=>{
     const r=await fetcher('https://sjzfzloggabsmcuxktnl.supabase.co/functions/v1/setu-workspace-meet-v3',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({eventId,ownerId,organizationId,operation,input}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
     return r.ok?await r.json():null;
    };
    const result=(status:string)=>copy?reply(409,{error:'Guest link could not be confirmed. Check Calendar before trying again.'}):reply(200,{invitation:{status}});
    try{
     const opened=await gateway('open',{name:organizerName});if(opened?.eventId!==eventId||opened.ownerId!==ownerId||opened.organizationId!==organizationId)return result('not_sent');
     const {data:current,error:currentError}=await db.from('calendar_events').select('*,calendar_attendees(*)').eq('id',eventId).eq('owner_user_id',ownerId).eq('organization_id',organizationId).single();
     if(currentError||current?.meeting_metadata?.setu_meet_v3!==true||current?.status!=='confirmed')return result('not_sent');
     const attendee=current.calendar_attendees?.find((a:any)=>a.id===changed.attendeeId&&a.email===payload.email);
     if(!attendee)return result('not_sent');
     if(copy){
      // New named guest only: reuse the existing atomic attendee limit and
      // single-use guest credential issuance. No provider email, RSVP, sender
      // binding or Calendar proof storage. Never recover an earlier proof.
      const start=Date.parse(current.starts_at),endsAt=Date.parse(current.ends_at),clock=now();
      if(!Number.isFinite(start)||!Number.isFinite(endsAt)||clock<start-15*60_000||clock>=endsAt||current.mail_private!==true||current.visibility!=='private'||current.meeting_url!=='/meet/event/'+eventId)
       return result('not_sent');
      const issued=await gateway('invite',{attendeeId:attendee.id});
      const joinUrl=issued?.invitation?calendarGuestEmailLink(origin+'/join/'+eventId+'#invite='+issued.invitation,origin,eventId):null;
      if(!joinUrl||now()>=endsAt)return result('not_confirmed');
      return reply(200,{invitation:{status:'ready',joinUrl,expiresAt:endsAt}});
     }
     const delivered=await deliver({db,event:{...current,calendar_attendees:[attendee]},organizerName,organizerEmail:sender??'',origin:url.origin,action:'request',outsideMeet:{
      approvedGuestOrigin:origin,productionMultiMeet:true,originalOrganizer:boundForForward?sender??undefined:undefined,outsideAttendeeIds:new Set([attendee.id]),
      clickTrackingDisabled:async address=>address===sender&&await verifySender(address),
      perRecipientLink:async(id,email)=>{if(id!==eventId||email!==payload.email)return null;const proof=await gateway('invite',{attendeeId:attendee.id});return proof?.invitation?calendarGuestEmailLink(origin+'/join/'+eventId+'#invite='+proof.invitation,origin,eventId):null;}
     }});
     return result(delivered.ok&&delivered.sent===1?'accepted':delivered.outsideSubmissionAttempted?'not_confirmed':'not_sent');
    }catch{return result('not_confirmed');}
   }
   if(!b||typeof b.title!=='string'||!b.title.trim()||b.title.length>128||/[\p{C}\p{Zl}\p{Zp}]/u.test(b.title)||!Array.isArray(b.guests)||b.guests.length>NATIVE_CALENDAR_GUEST_LIMIT||b.guests.some((x:unknown)=>typeof x!=='string'||!address.test(x.trim())))return reply(400,{error:'Enter a title and up to four attendee email addresses.'});
   if (!isValidTimeZone(b.timezone)) return reply(400,{error:'Choose a valid meeting time zone.'});
   const guests=[...new Set<string>(b.guests.map((x:string)=>x.trim().toLowerCase()))];
   const optionalGuests=b.optionalGuests??[];
   if(!Array.isArray(optionalGuests)||optionalGuests.some((x:unknown)=>typeof x!=='string'||!guests.includes(x))||!textOK(b.description,2000)||!textOK(b.location,256)||b.showAs!==undefined&&!['busy','free','tentative','out_of_office','working_elsewhere'].includes(b.showAs))return reply(400,{error:'Check the meeting details and optional attendee addresses.'});
   const reminder=b.reminderMinutes,channels=b.reminderChannels??['in_app'];
   if(reminder!==undefined&&(!Number.isInteger(reminder)||reminder<0||reminder>10080||!Array.isArray(channels)||!channels.length||channels.some((x:unknown)=>x!=='in_app'&&x!=='email')))return reply(400,{error:'Choose a valid reminder.'});

   if(guests.length!==b.guests.length)return reply(400,{error:'Attendee email addresses must be distinct.'});
   const start=localDateTimeToUtc(b.localStartsAt,b.timezone),end=localDateTimeToUtc(b.localEndsAt,b.timezone);
   if (!start || !end) return reply(400,{error:nativeMeetingTimeError(start,end)!});
   const timeError=nativeMeetingTimeError(start,end,{now:now(),timezone:b.timezone});
   if (timeError) return reply(400,{error:timeError});
   if(ambiguousWallTime(start,b.timezone)||ambiguousWallTime(end,b.timezone))return reply(400,{error:'Choose an unambiguous meeting time outside the daylight-saving clock change.'});
   const sender=guests.length?await preflight({organization_id:organizationId,owner_user_id:ownerId},organizerName,verifySender):null;
   if(guests.length&&!sender)return reply(409,{error:'No verified SETU invitation sender. No meeting created.'});
   const eventId=randomUUID(),path='/meet/event/'+eventId;
   const gateway=async(operation:string,input:object={})=>{
    const r=await fetcher('https://sjzfzloggabsmcuxktnl.supabase.co/functions/v1/setu-workspace-meet-v3',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({eventId,ownerId,organizationId,operation,input}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
    return r.ok?await r.json():null;
   };
   const payload={id:eventId,owner_user_id:ownerId,created_by:ownerId,organization_id:organizationId,title:b.title.trim(),timezone:b.timezone,starts_at:start.toISOString(),ends_at:end.toISOString(),is_all_day:false,mail_private:true,visibility:'private',status:'confirmed',show_as:b.showAs??'busy',description:b.description??null,location:b.location??null,meeting_provider:'custom',meeting_url:path,ics_sequence:0,meeting_metadata:{setu_meet_v3:true}};
   const created=await db.from('calendar_events').insert(payload).select('id').single();
   if(created.error||created.data?.id!==eventId)return reply(503,{error:'Calendar event not confirmed.'});
   let warning:string|undefined;
   if(reminder!==undefined){try{const {error}=await db.from('calendar_reminders').insert([...new Set<string>(channels)].map(channel=>({organization_id:organizationId,event_id:eventId,channel,minutes_before:reminder})));if(error)warning='Meeting saved, but the reminder was not confirmed.';}catch{warning='Meeting saved, but the reminder was not confirmed.';}}
   const result=(status:string,sent=0)=>reply(201,{warning,event:{id:eventId,meeting_url:path,starts_at:payload.starts_at,ends_at:payload.ends_at},invitation:{status,sent,total:guests.length}});
   try{
    if(guests.length&&rescheduleEnabled){
     const admin=loadAdminDb?.();
     const binding=await admin?.rpc('setu_workspace_calendar_owner_v3',{ev:eventId,org:organizationId,actor:ownerId,op:'bind_invite_sender',data:{sender}});
     if(binding?.error||binding?.data?.bound!==true)return result('not_sent');
    }
    const opened=await gateway('open',{name:organizerName});if(opened?.eventId!==eventId||opened.ownerId!==ownerId||opened.organizationId!==organizationId)return result('not_sent');
    if(!guests.length)return result('not_needed');
    const insert=await db.from('calendar_attendees').insert(guests.map(email=>({event_id:eventId,organization_id:organizationId,email,attendee_type:optionalGuests.includes(email)?'optional':'required'})));
    if(insert.error)return result('not_sent');
    const {data:event,error}=await db.from('calendar_events').select('*,calendar_attendees(*)').eq('id',eventId).eq('owner_user_id',ownerId).eq('organization_id',organizationId).single();
    if(error||event?.mail_private!==true||event?.meeting_metadata?.setu_meet_v3!==true||event.meeting_url!==path||event.calendar_attendees?.length!==guests.length||event.calendar_attendees.some((a:any)=>!guests.includes(a.email)||!uid.test(a.id)))return result('not_sent');
    const delivered=await deliver({db,event,organizerName,organizerEmail:sender??'',origin:url.origin,action:'request',outsideMeet:{
     approvedGuestOrigin:origin,productionMultiMeet:true,originalOrganizer:rescheduleEnabled?sender??undefined:undefined,outsideAttendeeIds:new Set(event.calendar_attendees.map((a:any)=>a.id)),
     clickTrackingDisabled:async address=>address===sender&&await verifySender(address),
     perRecipientLink:async(id,email)=>{
      const a=event.calendar_attendees.find((x:any)=>x.email===email);
      if(id!==eventId||!a)return null;
      const v=await gateway('invite',{attendeeId:a.id});
      if(!v?.invitation)return null;
      // One-use proof lives exclusively in direct email fragment, not Calendar
      // event metadata, attachment, server URL or logs.
      return calendarGuestEmailLink(origin+'/join/'+eventId+'#invite='+v.invitation,origin,eventId);
     }
    }});
    return result(delivered.ok&&delivered.sent===guests.length?'accepted':delivered.outsideSubmissionAttempted?'not_confirmed':'not_sent',delivered.sent);
   }catch{return result('not_confirmed');}
  }catch{return reply(503,{error:'Meeting scheduling is unavailable.'});}
 };
}
