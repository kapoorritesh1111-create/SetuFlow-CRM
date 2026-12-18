export const OPEN_CHAT_CONVERSATION = "setu:open-chat-conversation";

export function requestChatConversation(conversationId: string) {
  // The mounted Chat panel cancels the event when it can handle the request.
  // The panel still verifies membership through the conversations API.
  return !window.dispatchEvent(new CustomEvent(OPEN_CHAT_CONVERSATION, {
    detail: { conversationId },
    cancelable: true,
  }));
}
