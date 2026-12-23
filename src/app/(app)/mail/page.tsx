import Link from 'next/link';
import { headers } from 'next/headers';
import { getDriveAccess } from '@/lib/workspace/drive/access.server';
import { canShowOwnerMeetings } from '@/lib/workspace/transcript/owner-session';
import { requireOrganizationModule } from '@/lib/modules/require-organization-module';
import { WorkspaceState } from '@/components/ui/workspace-state';
import { SetuMailWorkspace } from '@/features/mail/components/setu-mail-workspace';
import { MobileSetuMailWorkspace } from '@/features/mail/components/mobile-setu-mail-workspace';
import { requireWorkspace } from '@/lib/workspace/auth';
import styles from './mail-premium.module.css';

export const dynamic = 'force-dynamic';

export default async function MailPage() {
  const workspace = await requireWorkspace();

  if (!workspace.user || !workspace.organization || !workspace.membership) {
    return (
      <WorkspaceState
        eyebrow="Setu Mail"
        title="Workspace membership needed"
        description="Your account is signed in, but no active organization workspace could be loaded."
        primaryActionHref="/dashboard"
        primaryActionLabel="Go to dashboard"
      />
    );
  }

  await requireOrganizationModule(workspace.organization.id, 'setu_mail');
  const userName = workspace.profile?.full_name ?? workspace.profile?.username ?? workspace.user.email ?? 'Setu Flow user';
  const userEmail = workspace.profile?.email ?? workspace.user.email ?? '';
  const organizationName = workspace.organization.name ?? 'Setu Flow';

  const host = headers().get('host');
  const [showMeetings, drive] = await Promise.all([canShowOwnerMeetings(host, workspace), getDriveAccess(host)]);

  return (
    <>
      {(showMeetings || drive) && <div className="border-b border-line px-4 py-2"><Link href="/mail/workspace/drive" className="text-sm font-medium text-brand-600">{showMeetings ? "Drive · Meetings" : "Drive"}</Link></div>}
      <div className="md:hidden">
        <MobileSetuMailWorkspace userName={userName} userEmail={userEmail} organizationName={organizationName} driveCanSaveAttachment={drive?.canOwn === true} />
      </div>
      <div className={`hidden md:block ${styles.setuMailPremium}`}>
        <SetuMailWorkspace userName={userName} userEmail={userEmail} organizationName={organizationName} driveCanSaveAttachment={drive?.canOwn === true} />
      </div>
    </>
  );
}
