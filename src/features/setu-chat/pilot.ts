export const STARK_CHAT_ORG = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
export const CHAT_CONVERSATION_ID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function isSetuChatPreview(environment = process.env.VERCEL_ENV, enabled = process.env.SETU_CHAT_PILOT_ENABLED) {
  return environment === 'preview' && enabled === '1';
}

/**
 * Core chat only. Preview approval, Pricing Help and push must keep their
 * independent Preview-only gates.
 */
export function isSetuChatCoreEnabled(
  environment = process.env.VERCEL_ENV,
  previewEnabled = process.env.SETU_CHAT_PILOT_ENABLED,
  productionEnabled = process.env.SETU_CHAT_PRODUCTION_ENABLED,
) {
  return isSetuChatPreview(environment, previewEnabled)
    || (environment === 'production' && productionEnabled === '1');
}

export function canAccessStarkSetuChat(
  organizationId: string | null | undefined,
  userId: string | null | undefined,
  membership: {
    organization_id: string;
    user_id: string;
    is_active: boolean | null;
  } | null | undefined,
) {
  return Boolean(userId && organizationId === STARK_CHAT_ORG
    && membership?.organization_id === STARK_CHAT_ORG
    && membership.user_id === userId && membership.is_active === true);
}

export function isSetuChatPricingHelpPreview(
  environment = process.env.VERCEL_ENV,
  chatEnabled = process.env.SETU_CHAT_PILOT_ENABLED,
  pricingHelpEnabled = process.env.SETU_CHAT_PRICING_HELP_ENABLED,
) {
  return isSetuChatPreview(environment, chatEnabled) && pricingHelpEnabled === '1';
}

/** Production needs a separate rollout decision; Preview variables cannot enable it. */
export function isSetuChatPricingHelpEnabled(
  environment = process.env.VERCEL_ENV,
  previewChatEnabled = process.env.SETU_CHAT_PILOT_ENABLED,
  previewPricingEnabled = process.env.SETU_CHAT_PRICING_HELP_ENABLED,
  productionChatEnabled = process.env.SETU_CHAT_PRODUCTION_ENABLED,
  productionPricingEnabled = process.env.SETU_CHAT_PRICING_HELP_PRODUCTION_ENABLED,
) {
  return isSetuChatPricingHelpPreview(environment, previewChatEnabled, previewPricingEnabled) ||
    (environment === 'production' && isSetuChatCoreEnabled(environment, previewChatEnabled, productionChatEnabled) &&
      productionPricingEnabled === '1');
}

export function setuChatInboxPath(conversation?: string) {
  return conversation && CHAT_CONVERSATION_ID.test(conversation)
    ? `/setu-chat/inbox?conversation=${encodeURIComponent(conversation)}` : '/setu-chat/inbox';
}

export function setuChatApprovalInboxPath(approval?: string) {
  return approval && CHAT_CONVERSATION_ID.test(approval)
    ? `/setu-chat/inbox?approval=${encodeURIComponent(approval)}` : '/setu-chat/inbox';
}

/** Keep sign-in and inbox returns in sync and carry only a valid chat target. */
export function setuChatEntryLinks(
  query: { conversation?: string; approval?: string } | undefined,
  approvalsEnabled: boolean,
) {
  const approval = approvalsEnabled && typeof query?.approval === 'string'
    && CHAT_CONVERSATION_ID.test(query.approval) ? query.approval : undefined;
  const conversation = !approval && typeof query?.conversation === 'string'
    && CHAT_CONVERSATION_ID.test(query.conversation) ? query.conversation : undefined;
  const inbox = approval ? setuChatApprovalInboxPath(approval) : setuChatInboxPath(conversation);
  const signIn = '/setu-chat/sign-in' + inbox.slice('/setu-chat/inbox'.length);
  return { inbox, signIn, approval, conversation };
}

const CHAT_ENTRY_PATHS = new Set([
  '/setu-chat', '/setu-chat/inbox', '/setu-chat/sign-in',
  '/setu-chat/manifest.webmanifest', '/setu-chat/sw.js',
  '/setu-chat/icon-180.png', '/setu-chat/icon-192.png', '/setu-chat/icon-512.png',
]);

/** Sign-in and Inbox pages perform their own availability and membership checks. */
export function isSetuChatEntryPath(pathname: string, enabled = isSetuChatCoreEnabled()) {
  return enabled && CHAT_ENTRY_PATHS.has(pathname);
}
