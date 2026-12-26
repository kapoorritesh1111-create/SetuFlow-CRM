
import { NextRequest, NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { requireWorkspace } from '@/lib/workspace/auth';
import { dispatchCommunicationNotification } from '@/lib/notifications/communication-notification-service';
import { deliverCalendarInvitations } from '@/lib/calendar/invite-delivery';
import { isStarkMeetingTestFixture, starkMeetingFixtureLabel, starkMeetingNotice } from '@/lib/calendar/stark-preview-meeting-test';

export const dynamic='force-dynamic';
const STARK='b97913cb-3b95-4247-8ced-ffdc0d392d2a',SURBHI_ID='943af304-2c94-4709-8ac6-4e2a4875ab1a',SURBHI_EMAIL='surbhi.dawer@starkpackmate.com';
const WRITE=new Set(['owner','admin','manager','sales','field_sales']);
async function context(){const workspace=await requireWorkspace();if(!workspace.organization||!workspace.user||workspace.organization.id!==STARK)throw new Error('Stark Packmate workspace required.');if(!workspace.currentRoles.some(role=>WRITE.has(String(role))))throw new Error('Sales access required.');const db=createAdminSupabaseClient() as any;if(!db)throw new Error('Database unavailable.');const user=workspace.user;return{workspace,db,user};}
function text(v:unknown){return String(v??'').trim();}function email(v:unknown){const e=text(v).toLowerCase();return e.includes('@')?e:'';}function duration(v:unknown){const n=Number(v);return Number.isFinite(n)&&n>=15&&n<=240?n:45;}
// Before any notifications, remove only this just-created event if its required
// links/reminders could not be saved. The event's child rows cascade on delete.
async function recoverIncompleteMeeting(db:any,eventId:string,userId:string){
  try {
    const {data,error}=await db.from('calendar_events').delete().eq('organization_id',STARK).eq('id',eventId)
      .eq('created_by',userId).select('id').maybeSingle();
    if(!error&&data?.id===eventId)return NextResponse.json({
      error:'The meeting was not saved because its links or reminders could not be set up. You can retry.',
    },{status:502});
  } catch {}
  return NextResponse.json({
    error:'Meeting setup could not be confirmed. Check your calendar before retrying to avoid a duplicate.',
  },{status:409});
}
async function oversightEmail(event:any,creatorName:string){const apiKey=text(process.env.RESEND_API_KEY),from=text(process.env.RESEND_FROM_EMAIL||process.env.SETU_NOTIFICATION_FROM_EMAIL);if(!apiKey||!from)return false;const when=new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'}).format(new Date(event.starts_at));const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},body:JSON.stringify({from,to:[SURBHI_EMAIL],subject:'Customer meeting scheduled: '+(event.meeting_metadata?.company_name||event.title),html:'<div style="font-family:Arial,sans-serif;max-width:620px"><h2>Customer meeting scheduled</h2><p><strong>'+(event.meeting_metadata?.company_name||event.title)+'</strong></p><p>'+when+' IST</p><p>'+(event.location||'Location to be confirmed')+'</p><p>Purpose: '+(event.meeting_metadata?.purpose||'Customer relationship meeting')+'</p><p>Scheduled by '+creatorName+'</p></div>'}),signal:AbortSignal.timeout(15000)});return response.ok;}
const canManageMeetings = (workspace: any) => workspace.currentRoles.some(
  (role: string) => ['owner','admin','manager'].includes(role),
);
async function meetingAccess(db: any, workspace: any, user: any, kind: string, id: string) {
  const manager = canManageMeetings(workspace);
  if (kind === 'lead') {
    const {data} = await db.from('leads').select('owner_user_id,created_by,coordinator_user_id')
      .eq('organization_id', STARK).eq('id', id).maybeSingle();
    return {
      allowed: !!data && (manager || data.owner_user_id === user.id || data.created_by === user.id),
      // Creating a CRM lead does not itself grant access to newly linked inbound history.
      canReadHandoff: !!data && (manager || data.owner_user_id === user.id || data.coordinator_user_id === user.id),
    };
  }
  if (!manager && !workspace.currentRoles.some((role: string) => role === 'sales')) return {allowed: false, canReadHandoff: false};
  const {data} = await db.from('lead_intake_staging').select('setu_assigned_user_id')
    .eq('organization_id', STARK).eq('id', id).maybeSingle();
  return {allowed: !!data && (manager || data.setu_assigned_user_id === user.id), canReadHandoff: false};
}
async function authorized(db: any, workspace: any, user: any, kind: string, id: string) {
  return (await meetingAccess(db, workspace, user, kind, id)).allowed;
}

const MEETING_READ_PAGE = 100;
async function readMeetingRows<T>(makeQuery: () => any): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += MEETING_READ_PAGE) {
    const {data, error} = await makeQuery().order('id').range(offset, offset + MEETING_READ_PAGE - 1);
    if (error) throw new Error('Unable to load linked meetings.');
    const page: T[] = data ?? [];
    rows.push(...page);
    if (page.length < MEETING_READ_PAGE) return rows;
  }
}

async function linkedInboundMeetingSources(db: any, leadId: string) {
  // Calendar links use the intake staging ID, not a historical inquiry ID.
  const intakes = await readMeetingRows<{id: string}>(() => db.from('lead_intake_staging').select('id')
    .eq('organization_id', STARK).eq('qualified_lead_id', leadId));
  const sources = new Map<string, Set<string>>();
  for (let i = 0; i < intakes.length; i += MEETING_READ_PAGE) {
    const ids = intakes.slice(i, i + MEETING_READ_PAGE).map(row => row.id);
    const links = await readMeetingRows<{event_id: string; entity_id: string}>(() => db.from('calendar_event_links')
      .select('event_id,entity_id').eq('organization_id', STARK).eq('entity_type', 'inbound_lead').in('entity_id', ids));
    for (const link of links) {
      const eventSources = sources.get(link.event_id) ?? new Set<string>();
      eventSources.add(link.entity_id);
      sources.set(link.event_id, eventSources);
    }
  }
  return sources;
}

async function isLinkedInboundMeeting(db: any, leadId: string, eventId: string, intakeId: string) {
  if (!intakeId) return false;
  const {data: intake, error: intakeError} = await db.from('lead_intake_staging').select('id')
    .eq('organization_id', STARK).eq('id', intakeId).eq('qualified_lead_id', leadId).maybeSingle();
  if (intakeError) throw new Error('Unable to verify the meeting link.');
  if (!intake) return false;
  const {data: link, error: linkError} = await db.from('calendar_event_links').select('id')
    .eq('organization_id', STARK).eq('event_id', eventId).eq('entity_type', 'inbound_lead').eq('entity_id', intakeId).maybeSingle();
  if (linkError) throw new Error('Unable to verify the meeting link.');
  return !!link;
}
async function activity(db:any,entityType:string,entityId:string,userId:string,kind:string,message:string){const now=new Date().toISOString();if(entityType==='lead'){const {error}=await db.from('lead_activities').insert({organization_id:STARK,lead_id:entityId,actor_user_id:userId,kind,message,occurred_at:now});if(error)throw new Error('Meeting activity was not saved.');}else{const {data:intake}=await db.from('lead_intake_staging').select('source_provider').eq('organization_id',STARK).eq('id',entityId).maybeSingle();const {error}=await db.from('lead_intake_messages').insert({organization_id:STARK,intake_id:entityId,provider:intake?.source_provider||'interakt',external_message_id:'setu-meeting:'+crypto.randomUUID(),event_type:kind,direction:'system',actor_type:'agent',actor_name:'Setu Flow',message_type:'Meeting',message_text:message,message_payload:{actor_user_id:userId},sent_at:now,status:'logged',updated_at:now});if(error)throw new Error('Meeting activity was not saved.');}}
export async function GET(req: NextRequest) {
  try {
    const {db, workspace, user} = await context();
    const entityType = text(req.nextUrl.searchParams.get('entityType'));
    const entityId = text(req.nextUrl.searchParams.get('entityId'));
    if (!['lead','inbound_lead'].includes(entityType) || !entityId) return NextResponse.json({error:'Meeting context required.'},{status:400});
    const access = await meetingAccess(db, workspace, user, entityType, entityId);
    if (!access.allowed) return NextResponse.json({error:'Meeting not found.'},{status:404});
    const {data: links, error: linksError} = await db.from('calendar_event_links').select('event_id')
      .eq('organization_id', STARK).eq('entity_type', entityType).eq('entity_id', entityId).limit(50);
    if (linksError) throw new Error('Unable to load meetings.');
    const directIds = new Set<string>((links ?? []).map((link: {event_id: string}) => link.event_id));
    const handoffSources = entityType === 'lead' && access.canReadHandoff
      ? await linkedInboundMeetingSources(db, entityId) : new Map<string, Set<string>>();
    const ids = [...new Set([...directIds, ...handoffSources.keys()])];
    const meetings: any[] = [];
    for (let i = 0; i < ids.length; i += MEETING_READ_PAGE) {
      const {data,error} = await db.from('calendar_events').select('id,title,starts_at,ends_at,location,meeting_metadata,status')
        .eq('organization_id', STARK).in('id', ids.slice(i, i + MEETING_READ_PAGE));
      if (error) throw new Error('Unable to load meetings.');
      for (const event of data ?? []) {
        const meta = event.meeting_metadata;
        if (directIds.has(event.id) || (meta?.sales_meeting === true && meta.entity_type === 'inbound_lead'
          && handoffSources.get(event.id)?.has(text(meta.entity_id)))) meetings.push(event);
      }
    }
    meetings.sort((a,b) => String(b.starts_at).localeCompare(String(a.starts_at)) || String(a.id).localeCompare(String(b.id)));
    return NextResponse.json({meetings});
  } catch(error) {
    return NextResponse.json({error:error instanceof Error?error.message:'Unable to load meetings.'},{status:500});
  }
}
export async function POST(req:NextRequest){try{const {workspace,db,user}=await context(),body=await req.json().catch(()=>({}));const entityType=text(body.entityType),entityId=text(body.entityId);if(!['lead','inbound_lead'].includes(entityType)||!entityId)return NextResponse.json({error:'Meeting context required.'},{status:400});if(!await authorized(db,workspace,user,entityType,entityId))return NextResponse.json({error:'Lead not available.'},{status:403});
const inquiry = entityType === 'inbound_lead'
  ? await db.from('lead_intake_staging').select('external_contact_id,company_name,contact_name,person_name,email,full_phone_number').eq('organization_id',STARK).eq('id',entityId).maybeSingle()
  : { data: null, error: null };
if (inquiry.error || (entityType === 'inbound_lead' && !inquiry.data)) return NextResponse.json({error:'Unable to verify the inquiry before scheduling.'},{status:409});
const isTest = isStarkMeetingTestFixture(inquiry.data);
if (isTest && process.env.VERCEL_ENV !== 'preview') return NextResponse.json({error:'Schedule test meetings from the protected preview only.'},{status:403});
const customerName = isTest ? 'TEST inquiry' : text(body.customerName) || 'Customer';
const companyName = isTest ? starkMeetingFixtureLabel(inquiry.data)! : text(body.companyName) || customerName;
const walkIn=body.bookingType==='walk_in';const startsAt=walkIn?new Date():new Date(body.startsAt);if(Number.isNaN(startsAt.valueOf())||(!walkIn&&startsAt.getTime()<=Date.now()))return NextResponse.json({error:'Choose a future meeting time.'},{status:400});const minutes=duration(body.durationMinutes),endsAt=new Date(startsAt.getTime()+minutes*60000),meetingType=text(body.meetingType)||'customer_visit',purpose=text(body.purpose);if(!purpose)return NextResponse.json({error:'Add the purpose of the meeting.'},{status:400});const isVideo=meetingType==='video_call'&&text(body.location).startsWith('http');const eventInsert={organization_id:STARK,owner_user_id:user.id,created_by:user.id,title:companyName+' — Customer Meeting',description:purpose,location:text(body.location)||null,starts_at:startsAt.toISOString(),ends_at:endsAt.toISOString(),timezone:'Asia/Kolkata',is_all_day:false,status:'confirmed',visibility:isTest?'private':'organization',show_as:isTest?'free':'busy',meeting_provider:isVideo?'custom':'in_person',meeting_url:isVideo?text(body.location):null,meeting_metadata:{sales_meeting:true,meeting_status:walkIn?'completed':'scheduled',booking_type:walkIn?'walk_in':'scheduled',completed_at:walkIn?new Date().toISOString():null,meeting_type:meetingType,purpose,entity_type:entityType,entity_id:entityId,company_name:companyName,customer_name:customerName,created_from:'stark_sales',...(isTest?{stark_test_notification:true}:{})}};const {data:event,error}=await db.from('calendar_events').insert(eventInsert).select('*').single();if(error||!event)throw new Error('Unable to create meeting.');try {
  const {error:linkError}=await db.from('calendar_event_links').insert({organization_id:STARK,event_id:event.id,entity_type:entityType,entity_id:entityId,label:'Stark customer meeting'});
  if(linkError)return recoverIncompleteMeeting(db,event.id,user.id);
  // The preview shares the live database: never schedule a later production reminder for this QA fixture.
  if(!walkIn&&!isTest){
    const {error:reminderError}=await db.from('calendar_reminders').insert([{organization_id:STARK,event_id:event.id,channel:'in_app',minutes_before:15},{organization_id:STARK,event_id:event.id,channel:'email',minutes_before:15}]);
    if(reminderError)return recoverIncompleteMeeting(db,event.id,user.id);
  }
}catch{return recoverIncompleteMeeting(db,event.id,user.id);}
const attendeeSet=new Set<string>((!isTest&&Array.isArray(body.attendeeEmails)?body.attendeeEmails:[]).map(email).filter(Boolean)),customerEmail=isTest?'':email(body.customerEmail);if(body.inviteCustomer&&customerEmail)attendeeSet.add(customerEmail);const attendees=[...attendeeSet].filter(e=>e!==SURBHI_EMAIL).map(e=>({organization_id:STARK,event_id:event.id,email:e,name:e===customerEmail?customerName:null,attendee_type:'required',rsvp_status:'needs_action'}));if(attendees.length){
  try { const {error:attendeeError}=await db.from('calendar_attendees').insert(attendees);
    if(attendeeError)return recoverIncompleteMeeting(db,event.id,user.id);
  }catch{return recoverIncompleteMeeting(db,event.id,user.id);}
}
let warning='';
try{
const creatorName=text(workspace.profile?.full_name||user.email)||'Stark Packmate',organizerEmail=email(workspace.profile?.email||user.email);const {data:hydrated}=await db.from('calendar_events').select('*,calendar_attendees(*)').eq('organization_id',STARK).eq('id',event.id).single();if(attendees.length&&organizerEmail){const result=await deliverCalendarInvitations({db,event:hydrated,organizerEmail,organizerName:creatorName,origin:req.nextUrl.origin,action:'request'});if(!result.ok)warning='Meeting saved; one or more email invitations need attention.';}const internalEmails=[...attendeeSet].filter(e=>e!==customerEmail);const {data:internalProfiles}=internalEmails.length?await db.from('profiles').select('id,email').in('email',internalEmails):{data:[]};const notifyIds=[...new Set([user.id,SURBHI_ID,...(internalProfiles??[]).map((p:any)=>p.id)])];const notified=await dispatchCommunicationNotification(db,{organizationId:STARK,userIds:notifyIds,type:'calendar_reminder',...starkMeetingNotice(walkIn?'walk_in':'scheduled',companyName,new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'}).format(startsAt)+' · '+purpose,isTest),inAppOnly:isTest,icon:'calendar',entityType:'calendar_event',entityId:event.id,entityRef:'stark-sales-meeting:'+event.id,actionUrl:entityType==='lead'?'/leads/'+entityId+'#tasks':'/leads/inbound?review='+entityId,priority:'high'});if(isTest&&notified.deliveredUserIds.length!==notifyIds.length)warning='TEST meeting saved; one or more internal alerts were not delivered.';const emailed=isTest||await oversightEmail(event,creatorName);if(!emailed)warning=warning||'Meeting saved; management email delivery was not confirmed.';
}catch{warning=warning||'Meeting saved; one or more notifications could not be confirmed.';}
try{await activity(db,entityType,entityId,user.id,walkIn?'meeting_completed':'meeting_scheduled',(walkIn?'Walk-in meeting recorded at ':'Meeting scheduled for ')+startsAt.toISOString()+' — '+purpose);}
catch{warning=warning||'Meeting saved; the activity log could not be confirmed.';}
return NextResponse.json({ok:true,eventId:event.id,warning:warning||null,...(isTest?{testNotification:true}:{})});}catch(error){return NextResponse.json({error:error instanceof Error?error.message:'Unable to schedule meeting.'},{status:500});}}

export async function PATCH(req:NextRequest){
  try{
    const {workspace,db,user}=await context(),body=await req.json().catch(()=>({}));
    const eventId=text(body.eventId),entityType=text(body.entityType),entityId=text(body.entityId);
    const action=text(body.action)|| (text(body.outcome)==='no_show'?'no_show':'completed');
    if(!eventId||!entityId||!['lead','inbound_lead'].includes(entityType))return NextResponse.json({error:'Meeting context required.'},{status:400});
    if(!['completed','no_show','cancelled','rescheduled'].includes(action))return NextResponse.json({error:'Invalid meeting action.'},{status:400});
    const access = await meetingAccess(db, workspace, user, entityType, entityId);
    if (!access.allowed) return NextResponse.json({error:'Meeting not found.'},{status:404});
    const {data:event,error:loadError}=await db.from('calendar_events').select('id,owner_user_id,starts_at,ends_at,meeting_metadata,title').eq('organization_id',STARK).eq('id',eventId).maybeSingle();
    if(loadError)throw loadError;
    if(event?.meeting_metadata?.sales_meeting!==true)return NextResponse.json({error:'Meeting not found.'},{status:404});
    const source = event.meeting_metadata;
    const direct = source.entity_id === entityId && source.entity_type === entityType;
    const inherited = !direct && entityType === 'lead' && access.canReadHandoff && source.entity_type === 'inbound_lead'
      && await isLinkedInboundMeeting(db, entityId, eventId, text(source.entity_id));
    if (!direct && !inherited) return NextResponse.json({error:'Meeting not found.'},{status:404});
    const isTest = source.stark_test_notification === true;
    if (isTest && process.env.VERCEL_ENV !== 'preview') return NextResponse.json({error:'Update test meetings from the protected preview only.'},{status:403});
    if(!canManageMeetings(workspace)&&event.owner_user_id!==user.id)return NextResponse.json({error:'You cannot change this meeting.'},{status:403});
    const previous=text(event.meeting_metadata.meeting_status)||'scheduled';
    if(previous!=='scheduled')return NextResponse.json({error:'This meeting has already been closed.'},{status:409});
    const note=text(body.note).slice(0,2000),outcome=text(body.outcome)||'neutral',now=new Date().toISOString();
    if(['cancelled','no_show'].includes(action)&&!note)return NextResponse.json({error:'Add a reason or note.'},{status:400});
    const meta:any={...event.meeting_metadata,meeting_status:action==='rescheduled'?'scheduled':action,outcome:action==='completed'?outcome:null,status_updated_at:now,status_updated_by:user.id,status_note:note,history:[...(Array.isArray(event.meeting_metadata.history)?event.meeting_metadata.history:[]),{action,from:previous,at:now,by:user.id,note,previous_starts_at:event.starts_at}]};
    const changes:any={meeting_metadata:meta,updated_at:now};
    if(action==='completed'){meta.completed_at=now;meta.completed_by=user.id;}
    if(action==='rescheduled'){
      const start=new Date(body.startsAt);
      if(Number.isNaN(start.valueOf())||start.getTime()<=Date.now())return NextResponse.json({error:'Select a future date and time.'},{status:400});
      const originalDuration=new Date(event.ends_at).getTime()-new Date(event.starts_at).getTime();
      changes.starts_at=start.toISOString();changes.ends_at=new Date(start.getTime()+Math.max(originalDuration,15*60000)).toISOString();
      meta.reschedule_count=(Number(meta.reschedule_count)||0)+1;
    }
    if(action==='cancelled')changes.status='cancelled';
    const {error}=await db.from('calendar_events').update(changes).eq('organization_id',STARK).eq('id',eventId);
    if(error)throw error;
    let warning='';
    if(action==='rescheduled'){
      try{
      if (!isTest) {
        const {error:reminderError}=await db.from('calendar_reminders').update({sent_at:null}).eq('organization_id',STARK).eq('event_id',eventId);
        if(reminderError)warning='Meeting rescheduled; reminder update could not be confirmed.';
      }
      const {data:updated}=await db.from('calendar_events').select('*,calendar_attendees(*)').eq('organization_id',STARK).eq('id',eventId).single();
      const organizerEmail=email(workspace.profile?.email||user.email);
      if(!isTest&&organizerEmail&&updated?.calendar_attendees?.length){const delivered=await deliverCalendarInvitations({db,event:updated,organizerEmail,organizerName:text(workspace.profile?.full_name||user.email),origin:req.nextUrl.origin,action:'request'});if(!delivered.ok)warning=warning||'Meeting rescheduled; email invitations need attention.';}
      const notifyIds=[...new Set<string>([user.id,event.owner_user_id,SURBHI_ID])];
      const notified=await dispatchCommunicationNotification(db,{organizationId:STARK,userIds:notifyIds,type:'calendar_reminder',...starkMeetingNotice('rescheduled',text(event.meeting_metadata?.company_name)||event.title,'New date: '+new Date(changes.starts_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'}),isTest),inAppOnly:isTest,icon:'calendar',entityType:'calendar_event',entityId:eventId,entityRef:'stark-sales-meeting:'+eventId+':rescheduled:'+meta.reschedule_count,actionUrl:entityType==='lead'?'/leads/'+entityId+'#tasks':'/leads/inbound?review='+entityId,priority:'high'});
      if(isTest&&notified.deliveredUserIds.length!==notifyIds.length)warning='TEST meeting rescheduled; one or more internal alerts were not delivered.';
      }catch{warning=warning||'Meeting rescheduled; one or more notifications could not be confirmed.';}
    }
    try{await activity(db,entityType,entityId,user.id,'meeting_'+action,'Meeting '+action.replace(/_/g,' ')+(note?' — '+note:''));}
    catch{warning=warning||'Meeting updated; the activity log could not be confirmed.';}
    return NextResponse.json({ok:true,warning:warning||null,...(isTest?{testNotification:true}:{})});
  }catch(error){return NextResponse.json({error:error instanceof Error?error.message:'Unable to update meeting.'},{status:500});}
}
