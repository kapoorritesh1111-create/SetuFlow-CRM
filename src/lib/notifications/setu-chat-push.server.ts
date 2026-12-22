import 'server-only';
import webpush from 'web-push';
import { canUseStarkChatProductionPilot, CHAT_CONVERSATION_ID, STARK_CHAT_ORG } from '@/features/setu-chat/pilot';
import {
  CHAT_PUSH_TABLE, isSetuChatPushEnabled, setuChatApprovalPayload, setuChatPushOrigins, setuChatPushEndpoint, setuChatPushKeyPair,
} from '@/features/setu-chat/push-policy';

export function chatPushOrigins() {
  return setuChatPushOrigins(process.env.VERCEL_ENV, process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL);
}

// The browser uses the build-time public value. A contradictory override
// would register devices for a different key; refuse rather than accepting it.
export function getSetuChatPushCredentials() {
  const publicKey = process.env.NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY || '';
  const serverPublicKey = process.env.WEB_PUSH_PUBLIC_KEY || publicKey;
  const privateKey = process.env.WEB_PUSH_PRIVATE_KEY || '';
  if (!publicKey || serverPublicKey !== publicKey || !privateKey) return null;
  return { subject: process.env.WEB_PUSH_SUBJECT || 'mailto:ops@setuflowcrm.com', publicKey, privateKey };
}

export async function sendSetuChatApprovalPush(
  db: { from: (table: string) => any },
  { organizationId, approverUserId, approvalId }: {
    organizationId: string; approverUserId: string; approvalId: string;
  },
) {
  const origins = chatPushOrigins();
  const vapid = getSetuChatPushCredentials();
  if (!isSetuChatPushEnabled() || !canUseStarkChatProductionPilot(approverUserId) || organizationId !== STARK_CHAT_ORG || !origins.length ||
      !CHAT_CONVERSATION_ID.test(approverUserId) || !CHAT_CONVERSATION_ID.test(approvalId) || !vapid) return { sent: 0 };

  try {
    // Recheck the saved card, pending decision, named approver and actual
    // membership before retrieving any endpoint. A stale registration or a
    // reviewer who has changed since the card was saved must not get an alert.
    const reviewers = await Promise.all([
      db.from('organization_members').select('id').eq('organization_id', organizationId)
        .eq('user_id', approverUserId).eq('is_active', true).eq('is_internal_support', false).maybeSingle(),
      db.from('stark_chat_discount_cards').select('id').eq('organization_id', organizationId)
        .eq('id', approvalId).eq('reviewer_id', approverUserId).maybeSingle(),
      db.from('stark_quote_discount_approvers').select('user_id').eq('organization_id', organizationId)
        .eq('user_id', approverUserId).maybeSingle(),
      db.from('stark_quote_discount_decisions').select('id').eq('organization_id', organizationId)
        .eq('id', approvalId).eq('status', 'pending').maybeSingle(),
    ]);
    if (reviewers.some(check => check.error || !check.data)) return { sent: 0 };

    const { data, error } = await db.from(CHAT_PUSH_TABLE).select('id,endpoint,auth_key,p256dh,origin,last_seen_at')
      .eq('organization_id', organizationId).eq('user_id', approverUserId)
      .in('origin', origins).order('last_seen_at', { ascending: false }).limit(10);
    if (error || !data?.length) return { sent: 0 };

    const results = await Promise.all(data.map(async (row: {
      id: string; endpoint: string; auth_key: string; p256dh: string; origin: string; last_seen_at: string;
    }) => {
      if (!origins.includes(row.origin) || !setuChatPushEndpoint(row.endpoint) ||
          !setuChatPushKeyPair(row.auth_key, row.p256dh)) return false;
      const payload = setuChatApprovalPayload(row.origin, approvalId);
      if (!payload) return false;
      try {
        await webpush.sendNotification({
          endpoint: row.endpoint, keys: { auth: row.auth_key, p256dh: row.p256dh },
        }, JSON.stringify(payload), {
          TTL: 900, timeout: 5000, vapidDetails: vapid,
        });
        return true;
      } catch (failure) {
        const status = (failure as { statusCode?: number })?.statusCode;
        if (status === 404 || status === 410) {
          await db.from(CHAT_PUSH_TABLE).delete().eq('id', row.id)
            .eq('organization_id', organizationId).eq('user_id', approverUserId).eq('origin', row.origin)
            .eq('last_seen_at', row.last_seen_at);
        }
        return false;
      }
    }));
    return { sent: results.filter(Boolean).length };
  } catch {
    // Approval has already been saved. Push is best effort and must not roll it back.
    return { sent: 0 };
  }
}
