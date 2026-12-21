import { notFound, redirect } from 'next/navigation';
import { getWorkspaceAccess } from '@/lib/workspace/auth';
import { isSetuChatPricingHelpPreview, isSetuChatPreview, setuChatApprovalInboxPath, setuChatInboxPath, STARK_CHAT_ORG } from '@/features/setu-chat/pilot';
import { isSetuChatDiscountApprovalsPreview } from '@/features/setu-chat/discount-approval-contract';
import { SetuChatInbox } from '@/features/setu-chat/inbox';

export const dynamic = 'force-dynamic';

export default async function SetuChatInboxPage({ searchParams }: { searchParams?: { conversation?: string; approval?: string } }) {
  if (!isSetuChatPreview()) notFound();
  const workspace = await getWorkspaceAccess();
  const approvalsEnabled = isSetuChatDiscountApprovalsPreview();
  const approvalPath = approvalsEnabled ? setuChatApprovalInboxPath(searchParams?.approval) : '/setu-chat/inbox';
  const initialApproval = approvalPath.includes('?') ? searchParams?.approval : undefined;
  const next = initialApproval ? approvalPath : setuChatInboxPath(searchParams?.conversation);
  if (!workspace.user) redirect(next.replace('/inbox', '/sign-in'));
  if (
    workspace.organization?.id !== STARK_CHAT_ORG ||
    workspace.membership?.organization_id !== STARK_CHAT_ORG ||
    workspace.membership.user_id !== workspace.user.id ||
    workspace.membership.is_active !== true
  ) notFound();

  return <SetuChatInbox key={workspace.user.id} userId={workspace.user.id}
    userName={workspace.profile?.full_name || 'Team member'} pricingHelpEnabled={isSetuChatPricingHelpPreview()} approvalsEnabled={approvalsEnabled} initialApproval={initialApproval}
    initialConversation={!initialApproval && next.includes('?') ? searchParams?.conversation : undefined} />;
}
