'use server';

import { notFound, redirect } from 'next/navigation';
import { getCurrentWorkspace, persistActiveOrganization } from '@/lib/workspace/auth';
import { hasOwnStarkChatMembership, isSetuChatCoreEnabled, setuChatEntryLinks, STARK_CHAT_ORG } from '@/features/setu-chat/pilot';
import { isSetuChatDiscountApprovalsEnabled } from '@/features/setu-chat/discount-approval-contract';

export async function enterStarkChatWorkspace(formData: FormData): Promise<void> {
  if (!isSetuChatCoreEnabled()) notFound();

  const safeString = (key: string) => {
    const value = formData.get(key);
    return typeof value === 'string' ? value : undefined;
  };
  const entry = setuChatEntryLinks({
    conversation: safeString('conversation'),
    approval: safeString('approval'),
  }, isSetuChatDiscountApprovalsEnabled());
  const workspace = await getCurrentWorkspace();
  if (!workspace.user) redirect(entry.signIn);
  if (!hasOwnStarkChatMembership(workspace.user.id, workspace.memberships)) notFound();

  persistActiveOrganization(STARK_CHAT_ORG, workspace.user.id);
  redirect(entry.inbox);
}
