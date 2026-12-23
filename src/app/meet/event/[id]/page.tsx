import type {Metadata} from 'next';
import {headers} from 'next/headers';
import {notFound} from 'next/navigation';
import {getCurrentWorkspace} from '@/lib/workspace/auth';
import {verifyPilotSession} from '@/lib/workspace/transcript/owner-session';
import {resolveUserMailbox} from '@/lib/mail/resolve-user-mailbox';
import {createClient} from '@/lib/supabase/server';
import {productionMultiMeetEnabled} from '@/lib/workspace/meet-recovery/multi-meet-route.mjs';
import {MultiMeetRoom} from '@/components/workspace/multi-meet-room';
export const dynamic='force-dynamic';
export const metadata:Metadata={title:'SETU Meet',referrer:'no-referrer',robots:{index:false,follow:false}};
export default async function MeetRoom({params}:{params:{id:string}}){
 try{
  const host=headers().get('host');
  if(!host||!productionMultiMeetEnabled(process.env,new URL('https://'+host))||!(/^[a-f0-9-]{36}$/).test(params.id))notFound();
  const w=await getCurrentWorkspace(),u=w.user?.id,o=w.organization?.id;
  if(!u||!o||w.membership?.is_active!==true||w.membership.user_id!==u||w.membership.organization_id!==o||!await verifyPilotSession(u))notFound();
  const db=(await createClient()) as any;
  const [event,access,module]=await Promise.all([
   db.from('calendar_events').select('id,title,starts_at,ends_at,status,meeting_metadata,meeting_provider,mail_private').eq('id',params.id).eq('owner_user_id',u).eq('organization_id',o).maybeSingle(),
   db.from('organization_member_product_access').select('mail_enabled').eq('organization_id',o).eq('user_id',u).maybeSingle(),
   db.from('org_module_grants').select('enabled').eq('organization_id',o).eq('module_key','setu_mail').maybeSingle()
  ]);
  if(event.error||access.error||module.error||event.data?.mail_private!==true||event.data?.meeting_metadata?.setu_meet_v3!==true||event.data.meeting_provider!=='custom'||event.data.status!=='confirmed'||access.data?.mail_enabled!==true||module.data?.enabled!==true||!await resolveUserMailbox(db,o,u))notFound();
  const endsAt=Date.parse(event.data.ends_at),startsAt=Date.parse(event.data.starts_at),providerOrigin=process.env.LIVEKIT_URL?.replace(/\/$/,'')??'';
  if(!Number.isFinite(endsAt)||endsAt<=Date.now()||!/^wss:\/\/[a-z0-9-]+\.livekit\.cloud$/.test(providerOrigin))notFound();
  if(Date.now()<startsAt-15*60_000)return <main><h1>{event.data.title}</h1><p>The meeting opens 15 minutes before the scheduled start.</p></main>;
  return <MultiMeetRoom eventId={params.id} role="host" providerOrigin={providerOrigin} endsAt={endsAt} name={w.profile?.full_name??'Organizer'} title={event.data.title}
   transcriptionEnabled={process.env.SETU_WORKSPACE_TRANSCRIBE_V3_ENABLED==='true'&&process.env.SETU_WORKSPACE_TRANSCRIBE_V3_WORKER_VERIFIED==='true'}/>;
 }catch{notFound();}
}
