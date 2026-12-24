import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getCurrentWorkspace } from '@/lib/workspace/auth';
import { canShowOwnerMeetings } from '@/lib/workspace/transcript/owner-session';
import {productionTranscriptRoutesEnabled} from '@/lib/mail/mail-only-host';
import { PrivateMeetings } from '@/features/mail/components/private-meetings';
import { WorkspaceDriveLibrary } from '@/features/mail/components/workspace-drive-library';
import { getDriveAccess } from '@/lib/workspace/drive/access.server';

export const dynamic = 'force-dynamic';

export default async function WorkspaceDrivePage() {
  const host = headers().get('host');
  const workspace = await getCurrentWorkspace();
  const drive = await getDriveAccess(host);
  const productionMeetings=Boolean(drive?.canOwn && productionTranscriptRoutesEnabled());
  const meetings = productionMeetings || await canShowOwnerMeetings(host, workspace);
  if (!drive && !meetings) notFound();

  return (
    <div className="bg-surface-1 text-content-primary md:h-full md:overflow-y-auto"><main className="mx-auto max-w-5xl space-y-6 p-4 pb-24 sm:p-8">
      <header className="space-y-2">
        <Link href="/mail" className="text-sm font-medium text-info-fg">Back to Mail</Link>
        <p className="text-sm font-medium text-content-secondary">SETU Drive</p>
        <h1 className="text-2xl font-semibold text-content-primary">{drive ? "My workspace" : "Meetings"}</h1>
        <p className="text-sm text-content-secondary">{drive ? "Organize your files and control who can access them." : "Private transcripts from meetings you organized."}</p>
      </header>
      {drive ? <WorkspaceDriveLibrary key={drive.userId+drive.organizationId} canOwn={drive.canOwn} sharingEnabled={process.env.SETU_WORKSPACE_DRIVE_MEMBER_SHARES_ENABLED==='true'} meetings={meetings ? <PrivateMeetings production={productionMeetings} key={workspace.organization?.id} /> : undefined} /> : <PrivateMeetings production={productionMeetings} key={workspace.organization?.id} />}
    </main></div>
  );
}
