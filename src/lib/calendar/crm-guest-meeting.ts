import { verifiedCrmGuestBinding } from '@/lib/workspace/meet-recovery/crm-guest-binding';
import { randomUUID } from 'node:crypto';
import { verifyPreview } from '@/lib/workspace/transcript/owner-route-runtime.mjs';
import { guestPreviewShare } from './calendar-guest-email-link';
import { deliverCalendarInvitations, preflightScopedCalendarSender } from './invite-delivery';
import { isValidTimeZone, localDateTimeToUtc } from './recurrence';
import { scheduledGuestInvitations } from './scheduled-guest-invitation';

const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff' };
const reply = (status: number, body?: object) => body ? Response.json(body, { status, headers }) : new Response(null, { status, headers });
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const eventUuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const address = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,189}\.[A-Za-z]{2,24}$/;
const oidc = /^[A-Za-z0-9_-]{1,1200}\.[A-Za-z0-9_-]{1,3200}\.[A-Za-z0-9_-]{1,1300}$/;
const guestHost = /^https:\/\/setu-meet-guest-[a-z0-9-]{4,80}\.vercel\.app$/;
const lk = /^wss:\/\/[a-z0-9][a-z0-9-]*\.livekit\.cloud$/;
const domain = 'setuflowcrm.com';
const gateway = 'https://sjzfzloggabsmcuxktnl.supabase.co/functions/v1/setu-workspace-guest-pilot-state';
const mins = 60_000;
const permittedKeys = ['title', 'timezone', 'localStartsAt', 'localEndsAt', 'guestEmail'];
const eventProjection = 'id,owner_user_id,organization_id,title,timezone,starts_at,ends_at,status,visibility,meeting_provider,meeting_url,meeting_metadata,ics_sequence,calendar_attendees(*)';
type Workspace = { user: { id: string } | null; membership: { user_id: string; organization_id: string; is_active: boolean } | null;
  organization: { id: string } | null; profile?: { full_name?: string | null } | null };
type Ports = { env: NodeJS.ProcessEnv; loadWorkspace: () => Promise<Workspace>; verifySession: (id: string) => Promise<boolean>;
  loadCalendarDb: () => Promise<any>; clock?: () => number };

async function ownedBody(req: Request) {
  if (!req.body || req.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return null;
  const reader = req.body.getReader();
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > 2048) { await reader.cancel(); return null; }
      chunks.push(next.value);
    }
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
  } catch { return null; } finally { reader.releaseLock(); }
}

export function createCrmScheduledGuestMeeting({env,loadWorkspace,verifySession,loadCalendarDb,clock=Date.now}:Ports) {
  return async (req: Request) => {
    try {
      const url = new URL(req.url);
      const active = () => verifyPreview(env,url,clock());
      const actor = env.SETU_WORKSPACE_PREVIEW_OWNER_ID ?? '';
      const org = env.SETU_WORKSPACE_PREVIEW_ORGANIZATION_ID ?? '';
      const id = env.SETU_WORKSPACE_EXTERNAL_GUEST_EVENT_ID ?? '';
      const origin = env.SETU_WORKSPACE_EXTERNAL_GUEST_ORIGIN ?? '';
      const recipient = env.SETU_WORKSPACE_EXTERNAL_GUEST_MAIL_RECIPIENT?.trim().toLowerCase() ?? '';
      const providerOrigin = env.LIVEKIT_URL?.replace(/\/$/,'') ?? '';
      const domainId = env.SETU_WORKSPACE_EXTERNAL_GUEST_MAIL_RESEND_DOMAIN_ID ?? '';
      const token = req.headers.get('x-vercel-oidc-token') ?? '';
      if (req.method!=='POST'||url.search||req.headers.get('origin')!==url.origin||
          req.headers.get('sec-fetch-site')!=='same-origin'||!active()||
          env.SETU_WORKSPACE_EXTERNAL_GUEST_PILOT!=='true'||env.SETU_WORKSPACE_EXTERNAL_GUEST_MAIL_ENABLED!=='true'||!uuid.test(actor)||!uuid.test(org)||
          !eventUuid.test(id)||!guestHost.test(origin)||!address.test(recipient)||
          /@(?:[^@]+\.)?(?:setuflowcrm\.com|setugroups\.com)$/i.test(recipient)||
          !lk.test(providerOrigin)||!uuid.test(domainId)||!oidc.test(token)) return reply(404);
      const w = await loadWorkspace();
      if(w.user?.id!==actor||w.organization?.id!==org||w.membership?.is_active!==true||
         w.membership.user_id!==actor||w.membership.organization_id!==org||!await verifySession(actor)||!active())return reply(404);
      const body = await ownedBody(req);
      if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==permittedKeys.length||
         !permittedKeys.every(key=>Object.hasOwn(body,key)&&typeof body[key]==='string')||
         body.guestEmail.trim().toLowerCase()!==recipient||!isValidTimeZone(body.timezone))
        return reply(400,{error:'Enter the approved outside recipient and a timed meeting.'});
      const title=body.title.trim();
      const starts=localDateTimeToUtc(body.localStartsAt,body.timezone), ends=localDateTimeToUtc(body.localEndsAt,body.timezone);
      const now=clock();
      if(!title||title.length>128||/[\p{C}\p{Zl}\p{Zp}]/u.test(title)||!starts||!ends||+starts%mins||+ends%mins||
         +starts<now||+ends<=+starts||+ends-+starts>90*mins||+ends>Date.parse(env.SETU_WORKSPACE_PREVIEW_END??''))
        return reply(400,{error:'Choose a time inside the protected meeting window.'});
      const share = guestPreviewShare(env.SETU_WORKSPACE_GUEST_PREVIEW_ACCESS_URL,origin,id,+ends,
        Date.parse(env.SETU_WORKSPACE_GUEST_PREVIEW_ACCESS_ENDS_AT??''));
      if(!share)return reply(404);

      async function gatewayCall(operation: 'room'|'calendar_mail_reserve', input: object={}) {
        if(!active()) return null;
        const response=await fetch(gateway,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
          body:JSON.stringify({eventId:id,operation,input}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)});
        return response.ok?await response.json():null;
      }
      // The existing gateway independently validates the signed workload and exact deployment.
      // Never create an event if that deployment cannot get its matching live room.
      const room=await gatewayCall('room');
      if(!verifiedCrmGuestBinding(room,{workspaceOrigin:url.origin,guestOrigin:origin},env)||room?.organizationId!==org||room.eventId!==id||room.ownerId!==actor||room.providerOrigin!==providerOrigin||
         room.open!==true||room.mediaClosed!==false||room.externalGuestLimit!==1||!Number.isSafeInteger(room.revision)||
         room.revision<1||room.opensAt!==+starts-15*mins||room.endsAt!==+ends||now<room.opensAt||now>=room.endsAt||!active())
        return reply(409,{error:'This protected guest room is not ready. No event or email was created.'});

      const db=await loadCalendarDb();
      const grant=await db.from('org_module_grants').select('enabled').eq('organization_id',org).eq('module_key','setu_mail').maybeSingle();
      if(grant.error||grant.data?.enabled!==true||!active())return reply(404);
      const organizerName=w.profile?.full_name??'SETU Calendar';
      const verifySender = async (from:string) => {
        if(!active()||!address.test(from)||from.split('@').at(-1)!==domain||!env.RESEND_API_KEY?.trim())return false;
        try {
          const r=await fetch('https://api.resend.com/domains/'+domainId,{method:'GET',
            headers:{Authorization:'Bearer '+env.RESEND_API_KEY},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(4500)});
          const d=r.ok?await r.json():null;
          return active()&&d?.id===domainId&&d.name===domain&&d.status==='verified'&&d.capabilities?.sending==='enabled'&&d.click_tracking===false;
        }catch{return false;}
      };
      const sender=await preflightScopedCalendarSender({organization_id:org,owner_user_id:actor},organizerName,verifySender);
      if(!sender||!active())return reply(409,{error:'This protected meeting has no verified sending mailbox. No event or email was created.'});
      const joinPath='/meet-pilot/event/'+id;
      const eventFields={id,owner_user_id:actor,created_by:actor,organization_id:org,title,timezone:body.timezone,
        starts_at:starts.toISOString(),ends_at:ends.toISOString(),is_all_day:false,visibility:'private',show_as:'busy',
        meeting_provider:'custom',meeting_url:joinPath,ics_sequence:0,
        meeting_metadata:{protected_calendar_preview:true,support_allowed:false,preview_origin:url.origin,external_guest_email_pilot:true,crm_guest_meeting_preview:true}};
      const readEvent=async()=>db.from('calendar_events').select(eventProjection).eq('id',id).eq('organization_id',org).eq('owner_user_id',actor).maybeSingle();
      const eventMatches=(e:any)=>e?.id===id&&e.organization_id===org&&e.owner_user_id===actor&&e.status==='confirmed'&&
        e.visibility==='private'&&e.title===title&&e.timezone===body.timezone&&
        Date.parse(e.starts_at)===+starts&&Date.parse(e.ends_at)===+ends&&e.meeting_url===joinPath&&
        e.meeting_provider==='custom'&&e.ics_sequence===0&&e.meeting_metadata?.protected_calendar_preview===true&&
        e.meeting_metadata?.external_guest_email_pilot===true&&e.meeting_metadata?.crm_guest_meeting_preview===true&&e.meeting_metadata?.preview_origin===url.origin;
      const result=(code:number,status:'not_sent'|'not_confirmed'|'accepted')=>reply(code,
        {event:{id,meeting_url:joinPath,starts_at:eventFields.starts_at,ends_at:eventFields.ends_at},invitation:{status}});
      const stored=await db.from('calendar_events').insert(eventFields).select('id').single();
      if(stored.error?.code==='23505'){
        const previous=await readEvent(), prior=previous.data?.calendar_attendees;
        if(!previous.error&&eventMatches(previous.data)&&Array.isArray(prior)&&prior.length<=1&&
           (!prior.length||prior[0].email===recipient))
          return result(200,prior.length&&prior[0].last_invited_sequence===0&&prior[0].last_invitation_method==='REQUEST'?'accepted':'not_confirmed');
        return reply(409,{error:'This meeting slot is already in use. No invitation was sent.'});
      }
      if(stored.error||stored.data?.id!==id)return reply(500,{error:'The Calendar event could not be confirmed. No invitation was sent.'});

      try {
        if(!active())return result(201,'not_sent');
        const attendee=await db.from('calendar_attendees').insert({event_id:id,organization_id:org,email:recipient,attendee_type:'required'});
        if(attendee.error)return result(201,'not_sent');
        const {data:event,error}=await readEvent();
        if(error||!eventMatches(event)||!Array.isArray(event.calendar_attendees)||event.calendar_attendees.length!==1||
           !eventUuid.test(event.calendar_attendees[0].id)||event.calendar_attendees[0].email!==recipient||!active())return result(201,'not_sent');
        const nativeInvite=scheduledGuestInvitations({
          event:async(eventId)=>eventId===id?{eventId:id,organizationId:org,ownerId:actor,title,startsAtMs:+starts,endsAtMs:+ends,
            status:'scheduled',attendees:[recipient],timeZone:body.timezone,revision:1}:null,
          reserve:async(x)=>x.eventId===id&&x.recipient===recipient&&
            await gatewayCall('calendar_mail_reserve',{reservationId:randomUUID(),recipient,ticketHash:x.proofHash})===true,
          redeemCurrent:async()=>false,
        },origin,clock);
        const delivery=await deliverCalendarInvitations({
          db,event,organizerName,organizerEmail:'',origin:url.origin,action:'request',
          outsideMeet:{
            approvedGuestOrigin:origin,verifiedGuestPreviewShare:share,outsideAttendeeIds:new Set([event.calendar_attendees[0].id]),
            clickTrackingDisabled:async(from)=>from===sender&&await verifySender(from),
            perRecipientLink:async(eventId,email)=>{
              if(eventId!==id||email!==recipient||!active())return null;
              return (await nativeInvite.draft(id,{organizationId:org,userId:actor,activeMember:true,canSendMail:true},recipient))?.link??null;
            },
          },
        });
        return result(201,delivery.ok&&delivery.sent===1?'accepted':delivery.outsideSubmissionAttempted?'not_confirmed':'not_sent');
      }catch{return result(201,'not_confirmed');}
    }catch{return reply(503,{error:'Protected Calendar service unavailable.'});}
  };
}
