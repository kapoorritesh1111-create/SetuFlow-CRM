import { notFound, redirect } from 'next/navigation';
import { getWorkspaceAccess } from '@/lib/workspace/auth';
import { canAccessStarkSetuChat, hasOwnStarkChatMembership, isSetuChatCoreEnabled, isSetuChatPricingHelpEnabled, setuChatEntryLinks, canUseStarkChatProductionPilot } from '@/features/setu-chat/pilot';
import { isSetuChatDiscountApprovalsEnabled } from '@/features/setu-chat/discount-approval-contract';
import { isSetuChatMessagePushEnabled, isSetuChatPushEnabled } from '@/features/setu-chat/push-policy';
import { enterStarkChatWorkspace } from './workspace-action';
import { SetuChatInbox } from '@/features/setu-chat/inbox';

export const dynamic = 'force-dynamic';

export default async function SetuChatInboxPage({ searchParams }: { searchParams?: { conversation?: string; approval?: string } }) {
  if (!isSetuChatCoreEnabled()) notFound();
  const workspace = await getWorkspaceAccess();
  const pilotAccess = canUseStarkChatProductionPilot(workspace.user?.id);
  const member = workspace.membership as typeof workspace.membership & { is_internal_support?: boolean };
  const approvalRouteEnabled = isSetuChatDiscountApprovalsEnabled();
  const approvalsEnabled = pilotAccess && member?.is_internal_support === false && approvalRouteEnabled;
  const entry = setuChatEntryLinks(searchParams, approvalRouteEnabled && (!workspace.user || pilotAccess));
  if (!workspace.user) redirect(entry.signIn);
  if (!canAccessStarkSetuChat(workspace.organization?.id, workspace.user.id, workspace.membership)) {
    if (!hasOwnStarkChatMembership(workspace.user.id, workspace.memberships)) notFound();
    return <main className="mx-auto grid min-h-dvh max-w-md content-center p-5 text-content-primary">
      <div className="rounded-panel border border-line bg-surface-1 p-5">
        <h1 className="text-2xl font-bold">Open Stark Packmate Chat</h1>
        <p className="mb-6 mt-2 text-sm text-content-secondary">You’re signed in to a different workspace. Switch to Stark Packmate to open your chats.</p>
        <form action={enterStarkChatWorkspace}>
          {entry.conversation ? <input type="hidden" name="conversation" value={entry.conversation} /> : null}
          {entry.approval ? <input type="hidden" name="approval" value={entry.approval} /> : null}
          <button type="submit" className="min-h-11 w-full rounded-ctl bg-brand-700 px-4 py-2 font-semibold text-white">Switch to Stark Packmate</button>
        </form>
      </div>
    </main>;
  }

  return <SetuChatInbox key={workspace.user.id} userId={workspace.user.id}
    userName={workspace.profile?.full_name || 'Team member'} pricingHelpEnabled={pilotAccess && isSetuChatPricingHelpEnabled()}
    approvalsEnabled={approvalsEnabled} messageAlertsEnabled={pilotAccess && isSetuChatMessagePushEnabled()} pushEnabled={pilotAccess && isSetuChatPushEnabled()} initialApproval={entry.approval} initialConversation={entry.conversation} />;
}
