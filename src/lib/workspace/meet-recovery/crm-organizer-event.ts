import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { getCurrentWorkspace } from '@/lib/workspace/auth';
import { canShowOwnerMeetings } from '@/lib/workspace/transcript/owner-session';
import { verifyPreview } from '@/lib/workspace/transcript/owner-route-runtime.mjs';

const guestHost=/^https:\/\/setu-meet-guest-[a-z0-9]{4,32}(?:-ritesh-kapoors-projects-96baac81)?\.vercel\.app$/;
const provider=/^wss:\/\/[a-z0-9][a-z0-9-]*\.livekit\.cloud$/;
const eventId=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export async function loadCrmOrganizerEvent(host:string|null,id:string) {
  try{
    const env=process.env;
    if(!host||host!==env.VERCEL_URL||!eventId.test(id)||id!==env.SETU_WORKSPACE_EXTERNAL_GUEST_EVENT_ID||
        env.SETU_WORKSPACE_EXTERNAL_GUEST_PILOT!=='true')return null;
    const url=new URL('https://'+host), guestOrigin=env.SETU_WORKSPACE_EXTERNAL_GUEST_ORIGIN??'';
    const providerOrigin=env.LIVEKIT_URL?.replace(/\/$/,'')??'';
    if(!verifyPreview(env,url,Date.now())||!guestHost.test(guestOrigin)||!provider.test(providerOrigin))return null;
    const workspace=await getCurrentWorkspace();
    const ownerId=workspace.user?.id, organizationId=workspace.organization?.id;
    if(!ownerId||!organizationId||!await canShowOwnerMeetings(host,workspace))return null;
    const db=(await createClient()) as any;
    const {data:row,error}=await db.from('calendar_events')
      .select('id,owner_user_id,organization_id,title,status,visibility,meeting_provider,meeting_url,meeting_metadata,starts_at,ends_at')
      .eq('id',id).eq('organization_id',organizationId).eq('owner_user_id',ownerId).maybeSingle();
    const now=Date.now(),startsAt=Date.parse(row?.starts_at),expiresAt=Date.parse(row?.ends_at);
    const metadata=row?.meeting_metadata;
    if(error||row?.id!==id||row.owner_user_id!==ownerId||row.organization_id!==organizationId||
       row.status!=='confirmed'||row.visibility!=='private'||row.meeting_provider!=='custom'||
       row.meeting_url!=='/meet-pilot/event/'+id||metadata?.preview_origin!==url.origin||
       metadata?.protected_calendar_preview!==true||metadata?.crm_guest_meeting_preview!==true||
       metadata?.external_guest_email_pilot!==true||
       !Number.isFinite(startsAt)||!Number.isFinite(expiresAt)||startsAt>=expiresAt||
       expiresAt-startsAt>90*60_000||expiresAt>Date.parse(env.SETU_WORKSPACE_PREVIEW_END??'')||now>=expiresAt||
       !verifyPreview(env,url,now))return null;
    return {eventId:id,guestOrigin,ownerId,organizationId,workspaceOrigin:url.origin,providerOrigin,startsAt,expiresAt,
      title:typeof row.title==='string'?row.title:'SETU meeting',displayName:workspace.profile?.full_name??'Organizer'};
  }catch{return null;}
}
