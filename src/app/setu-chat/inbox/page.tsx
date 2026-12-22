import { notFound, redirect } from 'next/navigation';
import { getWorkspaceAccess } from '@/lib/workspace/auth';
import { canAccessStarkSetuChat, isSetuChatCoreEnabled, isSetuChatPricingHelpEnabled, setuChatEntryLinks } from '@/features/setu-chat/pilot';
import { isSetuChatDiscountApprovalsEnabled } from '@/features/setu-chat/discount-approval-contract';
import { isSetuChatPushEnabled } from '@/features/setu-chat/push-policy';
import { SetuChatInbox } from '@/features/setu-chat/inbox';

export const dynamic = 'force-dynamic';

export default async function SetuChatInboxPage({ searchParams }: { searchParams?: { conversation?: string; approval?: string } }) {
  if (!isSetuChatCoreEnabled()) notFound();
  const workspace = await getWorkspaceAccess();
  const approvalsEnabled = isSetuChatDiscountApprovalsEnabled();
  const entry = setuChatEntryLinks(searchParams, approvalsEnabled);
  if (!workspace.user) redirect(entry.signIn);
  if (!canAccessStarkSetuChat(workspace.organization?.id, workspace.user.id, workspace.membership)) notFound();

  return <SetuChatInbox key={workspace.user.id} userId={workspace.user.id}
    userName={workspace.profile?.full_name || 'Team member'} pricingHelpEnabled={isSetuChatPricingHelpEnabled()}
    approvalsEnabled={approvalsEnabled} pushEnabled={isSetuChatPushEnabled()} initialApproval={entry.approval} initialConversation={entry.conversation} />;
}
