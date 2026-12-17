import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getCurrentWorkspace } from '@/lib/workspace/auth';
import { canShowOwnerMeetings } from '@/lib/workspace/transcript/owner-session';
import { PrivateMeetings } from '@/features/mail/components/private-meetings';

export const dynamic = 'force-dynamic';

export default async function WorkspaceDrivePage() {
  const host = headers().get('host');
  if (!host || process.env.VERCEL_ENV !== 'preview' || host !== process.env.VERCEL_URL) notFound();
  const workspace = await getCurrentWorkspace();
  if (!await canShowOwnerMeetings(host, workspace)) notFound();

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-8">
      <header className="space-y-2">
        <Link href="/mail" className="text-sm font-medium text-brand-600">Back to Mail</Link>
        <p className="text-sm font-medium text-content-secondary">SETU Drive</p>
        <h1 className="text-2xl font-semibold text-content-primary">Meetings</h1>
        <p className="text-sm text-content-secondary">Private transcripts from meetings you organized.</p>
      </header>
      <PrivateMeetings key={workspace.organization?.id} />
    </main>
  );
}
