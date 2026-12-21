import { CHAT_CONVERSATION_ID } from '@/features/setu-chat/pilot';

export const OPEN_SETU_CHAT_APPROVAL = 'setu:open-chat-approval';

export function requestSetuChatApproval(cardId: string): boolean {
  if (typeof window === 'undefined' || !CHAT_CONVERSATION_ID.test(cardId)) return false;
  // The pilot dock cancels this event to keep the current CRM draft in place.
  // Card access and every action are enforced by the private approvals endpoint.
  return !window.dispatchEvent(new CustomEvent(OPEN_SETU_CHAT_APPROVAL, {
    detail: { cardId },
    cancelable: true,
  }));
}
