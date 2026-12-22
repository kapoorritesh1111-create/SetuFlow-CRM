import { notFound, redirect } from 'next/navigation';
import { LoginForm } from '@/features/auth/components/login-form';
import { getWorkspaceAccess } from '@/lib/workspace/auth';
import { isSetuChatCoreEnabled, setuChatEntryLinks } from '@/features/setu-chat/pilot';
import { isSetuChatDiscountApprovalsPreview } from '@/features/setu-chat/discount-approval-contract';

export const dynamic = 'force-dynamic';

export default async function ChatSignIn({ searchParams }: { searchParams?: { conversation?: string; approval?: string } }) {
  if (!isSetuChatCoreEnabled()) notFound();
  const { inbox: next } = setuChatEntryLinks(searchParams, isSetuChatDiscountApprovalsPreview());
  const workspace = await getWorkspaceAccess();
  if (workspace.user) redirect(next);
  return <main className="mx-auto grid min-h-dvh max-w-md content-center p-5 text-content-primary">
    <div className="rounded-panel border border-line bg-surface-1 p-5">
      <h1 className="text-2xl font-bold">Sign in to SETU Chat</h1>
      <p className="mb-6 mt-2 text-sm text-content-secondary">Use your Stark Packmate SETU account.</p>
      <LoginForm next={next} />
    </div>
  </main>;
}
