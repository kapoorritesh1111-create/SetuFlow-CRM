import { headers } from 'next/headers';
import { getMailOnlyHost } from '@/lib/mail/mail-only-host';
import { ContactsWorkspace } from '@/features/contacts/components/contacts-workspace';
import { MobilePeopleWorkspace } from '@/features/contacts/components/mobile-people-workspace';
import { WorkspaceState } from '@/components/ui/workspace-state';
import { requireWorkspace } from '@/lib/workspace/auth';

export const dynamic = 'force-dynamic';

export default async function ContactsPage() {
  const workspace = await requireWorkspace();
  if (!workspace.user || !workspace.organization || !workspace.membership) {
    return <WorkspaceState eyebrow="Contacts" title="Workspace membership needed" description="Your account is signed in, but no active organization workspace could be loaded." primaryActionHref="/dashboard" primaryActionLabel="Go to dashboard" />;
  }
  const mailOnly = Boolean(getMailOnlyHost(headers().get('host')));
  return <>
    <div className="md:hidden"><MobilePeopleWorkspace mailOnly={mailOnly} /></div>
    <div className="hidden h-full md:block"><ContactsWorkspace mailOnly={mailOnly} /></div>
  </>;
}
