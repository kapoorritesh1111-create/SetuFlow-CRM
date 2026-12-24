import themeStyles from '@/components/layout/communication-theme.module.css';
import { getMailOnlyHost } from '@/lib/mail/mail-only-host';
import { headers } from 'next/headers';
import { canShowOwnerMeetings } from '@/lib/workspace/transcript/owner-session';
import { MultiMeetScheduler } from '@/features/calendar/components/multi-meet-scheduler';
import { productionMultiMeetEnabled } from '@/lib/workspace/meet-recovery/multi-meet-route.mjs';
import {verifyPilotSession} from '@/lib/workspace/transcript/owner-session';
import {mailOrganizerContext} from '@/lib/mail/organizer-context';
import { CrmMeetScheduler } from '@/features/calendar/components/crm-meet-scheduler';
import { redirect } from 'next/navigation';
import { WorkspaceState } from '@/components/ui/workspace-state';
import { CalendarBatchOneWorkspace } from '@/features/calendar/components/calendar-batch1-workspace';
import { MobileCalendarWorkspace } from '@/features/calendar/components/mobile-calendar-workspace';
import { requireWorkspace } from '@/lib/workspace/auth';

export const dynamic = 'force-dynamic';

export default async function CalendarPage({ searchParams }: { searchParams?: Record<string, string | string[] | undefined> }) {
  const workspace = await requireWorkspace();
  if (!workspace.user || !workspace.organization || !workspace.membership) {
    return <WorkspaceState eyebrow="Calendar" title="Workspace membership needed" description="Your account is signed in, but no active organization workspace could be loaded." primaryActionHref="/dashboard" primaryActionLabel="Go to dashboard" />;
  }
  const mailOnly = Boolean(getMailOnlyHost(headers().get('host')));
  const contactId = typeof searchParams?.contact === 'string' ? searchParams.contact.trim() : '';
  if (contactId && !mailOnly) {
    const next = new URLSearchParams();
    for (const [key, raw] of Object.entries(searchParams ?? {})) {
      if (key === 'contact' || raw == null) continue;
      if (Array.isArray(raw)) raw.forEach((value) => next.append(key, value));
      else next.set(key, raw);
    }
    next.set('lead', contactId);
    redirect(`/calendar?${next.toString()}`);
  }
  const userName = workspace.profile?.full_name ?? workspace.profile?.username ?? workspace.user.email ?? 'Setu Flow user';
  let multiMeetEnabled=false;
  try{
    const host=headers().get('host');
    if(host && productionMultiMeetEnabled(process.env,new URL('https://'+host)) &&
      workspace.membership.is_active===true && workspace.membership.user_id===workspace.user.id &&
      workspace.membership.organization_id===workspace.organization.id && await verifyPilotSession(workspace.user.id)){
      const organizer=await mailOrganizerContext(new Request('https://'+host+'/calendar'));
      const {data,error}=await organizer.db.from('organization_member_product_access').select('mail_enabled')
        .eq('organization_id',organizer.organizationId).eq('user_id',organizer.userId).maybeSingle();
      multiMeetEnabled=!error && data?.mail_enabled===true && organizer.userId===workspace.user.id &&
        organizer.organizationId===workspace.organization.id;
    }
  }catch{}
  const scheduleEnabled = !mailOnly && process.env.SETU_WORKSPACE_EXTERNAL_GUEST_PILOT==='true' &&
    process.env.SETU_WORKSPACE_EXTERNAL_GUEST_MAIL_ENABLED==='true' &&
    await canShowOwnerMeetings(headers().get('host'),workspace);
  return <>
    {multiMeetEnabled ? <div className={themeStyles.calendarScheduler}><MultiMeetScheduler /></div> : scheduleEnabled && <div className={themeStyles.calendarScheduler}><CrmMeetScheduler /></div>}
    <div className="md:hidden"><MobileCalendarWorkspace mailOnly={mailOnly} nativeMeetAvailable={multiMeetEnabled} /></div>
    <div className={`${themeStyles.calendarDesktop} hidden h-full md:block`}><CalendarBatchOneWorkspace userName={userName} mailOnly={mailOnly} nativeMeetAvailable={multiMeetEnabled} /></div>
  </>;
}
