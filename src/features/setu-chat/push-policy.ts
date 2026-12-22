import { CHAT_CONVERSATION_ID } from './pilot';

export const CHAT_PUSH_PRODUCTION_ORIGIN = 'https://www.setuflowcrm.com';
export const CHAT_PUSH_TABLE = 'setu_chat_push_subscriptions';
export const CHAT_PUSH_KIND = 'setu_chat_approval';
export const CHAT_WORKER = '/setu-chat/sw.js';
export const CHAT_WORKER_SCOPE = '/setu-chat/';
export const CHAT_PUSH_ICON = '/setu-chat/icon-192.png';
export const CHAT_PUSH_TITLE = 'SETU Chat';
export const CHAT_PUSH_BODY = 'A request needs your review. Open SETU Chat for details.';

export function isSetuChatPushEnabled(
  environment = process.env.VERCEL_ENV,
  previewChat = process.env.SETU_CHAT_PILOT_ENABLED,
  previewApprovals = process.env.SETU_CHAT_DISCOUNT_APPROVALS_ENABLED,
  productionChat = process.env.SETU_CHAT_PRODUCTION_ENABLED,
  productionApprovals = process.env.SETU_CHAT_DISCOUNT_APPROVALS_PRODUCTION_ENABLED,
  productionPush = process.env.SETU_CHAT_PUSH_PRODUCTION_ENABLED,
) {
  // Preserve the approval pilot; enabling production chat alone never opts in a device.
  return (environment === 'preview' && previewChat === '1' && previewApprovals === '1')
    || (environment === 'production' && productionChat === '1' && productionApprovals === '1' && productionPush === '1');
}

export function setuChatPreviewOrigins(deployment?: string, branch?: string) {
  const origins = [deployment, branch].flatMap(host => {
    if (!host || !/^[a-z\d][a-z\d-]*\.vercel\.app$/i.test(host)) return [];
    return ['https://' + host.toLowerCase()];
  });
  return [...new Set(origins)];
}

export function setuChatPushOrigins(environment?: string, deployment?: string, branch?: string) {
  if (environment === 'production') return [CHAT_PUSH_PRODUCTION_ORIGIN];
  if (environment === 'preview') return setuChatPreviewOrigins(deployment, branch);
  return [];
}

export function setuChatPushRequestOrigin(request: Request, allowed: readonly string[]) {
  const origin = new URL(request.url).origin;
  const source = request.headers.get('sec-fetch-site');
  return allowed.includes(origin) && request.headers.get('origin') === origin &&
    (!source || source === 'same-origin') ? origin : null;
}

export function setuChatPushEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
      !url.pathname || url.pathname === '/') return false;
    const host = url.hostname;
    return host === 'fcm.googleapis.com' || host === 'web.push.apple.com' ||
      host.endsWith('.push.apple.com') || host === 'push.services.mozilla.com' ||
      host.endsWith('.push.services.mozilla.com') || host.endsWith('.notify.windows.com');
  } catch {
    return false;
  }
}

export function setuChatPushKeyPair(auth: unknown, p256dh: unknown) {
  return typeof auth === 'string' && /^[\w-]{22}$/.test(auth) &&
    typeof p256dh === 'string' && /^[\w-]{87}$/.test(p256dh);
}

export function setuChatApprovalPayload(origin: string, approvalId: string) {
  if (!(origin === CHAT_PUSH_PRODUCTION_ORIGIN || /^https:\/\/[a-z\d][a-z\d-]*\.vercel\.app$/i.test(origin)) ||
    !CHAT_CONVERSATION_ID.test(approvalId)) return null;
  const actionUrl = '/setu-chat/inbox?approval=' + encodeURIComponent(approvalId);
  const tag = 'setu-chat-approval-' + approvalId;
  return {
    web_push: 8030,
    type: CHAT_PUSH_KIND,
    title: CHAT_PUSH_TITLE,
    body: CHAT_PUSH_BODY,
    action_url: actionUrl,
    tag,
    notification: {
      title: CHAT_PUSH_TITLE,
      body: CHAT_PUSH_BODY,
      navigate: origin + actionUrl,
      icon: origin + CHAT_PUSH_ICON,
      tag,
      data: { type: CHAT_PUSH_KIND, action_url: actionUrl },
    },
  };
}
