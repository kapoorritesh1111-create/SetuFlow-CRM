import { notFound, redirect } from 'next/navigation';
import { getWorkspaceAccess } from '@/lib/workspace/auth';
import { canAccessStarkSetuChat, isSetuChatCoreEnabled, isSetuChatPricingHelpPreview, setuChatEntryLinks } from '@/features/setu-chat/pilot';
import { isSetuChatDiscountApprovalsPreview } from '@/features/setu-chat/discount-approval-contract';
import { SetuChatInbox } from '@/features/setu-chat/inbox';

export const dynamic = 'force-dynamic';

export default async function SetuChatInboxPage({ searchParams }: { searchParams?: { conversation?: string; approval?: string } }) {
  if (!isSetuChatCoreEnabled()) notFound();
  const workspace = await getWorkspaceAccess();
  const approvalsEnabled = isSetuChatDiscountApprovalsPreview();
  const entry = setuChatEntryLinks(searchParams, approvalsEnabled);
  if (!workspace.user) redirect(entry.signIn);
  if (!canAccessStarkSetuChat(workspace.organization?.id, workspace.user.id, workspace.membership)) notFound();

  return <SetuChatInbox key={workspace.user.id} userId={workspace.user.id}
    userName={workspace.profile?.full_name || 'Team member'} pricingHelpEnabled={isSetuChatPricingHelpPreview()}
    approvalsEnabled={approvalsEnabled} initialApproval={entry.approval} initialConversation={entry.conversation} />;
}
