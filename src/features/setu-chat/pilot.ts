export const STARK_CHAT_ORG = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
export const CHAT_CONVERSATION_ID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function isSetuChatPreview(environment = process.env.VERCEL_ENV, enabled = process.env.SETU_CHAT_PILOT_ENABLED) {
  return environment === 'preview' && enabled === '1';
}

export function isSetuChatPricingHelpPreview(
  environment = process.env.VERCEL_ENV,
  chatEnabled = process.env.SETU_CHAT_PILOT_ENABLED,
  pricingHelpEnabled = process.env.SETU_CHAT_PRICING_HELP_ENABLED,
) {
  return isSetuChatPreview(environment, chatEnabled) && pricingHelpEnabled === '1';
}

export function setuChatInboxPath(conversation?: string) {
  return conversation && CHAT_CONVERSATION_ID.test(conversation)
    ? `/setu-chat/inbox?conversation=${encodeURIComponent(conversation)}` : '/setu-chat/inbox';
}

export function setuChatApprovalInboxPath(approval?: string) {
  return approval && CHAT_CONVERSATION_ID.test(approval)
    ? `/setu-chat/inbox?approval=${encodeURIComponent(approval)}` : '/setu-chat/inbox';
}

const CHAT_ENTRY_PATHS = new Set([
  '/setu-chat', '/setu-chat/inbox', '/setu-chat/sign-in',
  '/setu-chat/manifest.webmanifest', '/setu-chat/sw.js',
  '/setu-chat/icon-180.png', '/setu-chat/icon-192.png', '/setu-chat/icon-512.png',
]);

/** Sign-in and Inbox pages perform their own preview and membership checks. */
export function isSetuChatEntryPath(pathname: string, enabled = isSetuChatPreview()) {
  return enabled && CHAT_ENTRY_PATHS.has(pathname);
}
