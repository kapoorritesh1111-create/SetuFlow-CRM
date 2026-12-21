import 'server-only';
import webpush from 'web-push';
import { CHAT_CONVERSATION_ID, isSetuChatPreview, STARK_CHAT_ORG } from '@/features/setu-chat/pilot';
import {
  CHAT_PUSH_TABLE, setuChatApprovalPayload, setuChatPreviewOrigins, setuChatPushEndpoint, setuChatPushKeyPair,
} from '@/features/setu-chat/push-policy';

export function chatPushOrigins() {
  return setuChatPreviewOrigins(process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL);
}

export async function sendSetuChatApprovalPush(
  db: { from: (table: string) => any },
  { organizationId, approverUserId, approvalId }: {
    organizationId: string; approverUserId: string; approvalId: string;
  },
) {
  const origins = chatPushOrigins();
  const publicKey = process.env.WEB_PUSH_PUBLIC_KEY || process.env.NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY || '';
  const privateKey = process.env.WEB_PUSH_PRIVATE_KEY || '';
  if (!isSetuChatPreview() || organizationId !== STARK_CHAT_ORG || !origins.length ||
      !CHAT_CONVERSATION_ID.test(approverUserId) || !CHAT_CONVERSATION_ID.test(approvalId) || !publicKey || !privateKey) return { sent: 0 };

  try {
    // Recheck the saved card, pending decision, named approver and actual
    // membership before retrieving any endpoint. A stale registration or a
    // reviewer who has changed since the card was saved must not get an alert.
    const reviewers = await Promise.all([
      db.from('organization_members').select('id').eq('organization_id', organizationId)
        .eq('user_id', approverUserId).eq('is_active', true).maybeSingle(),
      db.from('stark_chat_discount_cards').select('id').eq('organization_id', organizationId)
        .eq('id', approvalId).eq('reviewer_id', approverUserId).maybeSingle(),
      db.from('stark_quote_discount_approvers').select('user_id').eq('organization_id', organizationId)
        .eq('user_id', approverUserId).maybeSingle(),
      db.from('stark_quote_discount_decisions').select('id').eq('organization_id', organizationId)
        .eq('id', approvalId).eq('status', 'pending').maybeSingle(),
    ]);
    if (reviewers.some(check => check.error || !check.data)) return { sent: 0 };

    const { data, error } = await db.from(CHAT_PUSH_TABLE).select('id,endpoint,auth_key,p256dh,origin')
      .eq('organization_id', organizationId).eq('user_id', approverUserId)
      .in('origin', origins).order('last_seen_at', { ascending: false }).limit(10);
    if (error || !data?.length) return { sent: 0 };

    const results = await Promise.all(data.map(async (row: {
      id: string; endpoint: string; auth_key: string; p256dh: string; origin: string;
    }) => {
      if (!origins.includes(row.origin) || !setuChatPushEndpoint(row.endpoint) ||
          !setuChatPushKeyPair(row.auth_key, row.p256dh)) return false;
      const payload = setuChatApprovalPayload(row.origin, approvalId);
      if (!payload) return false;
      try {
        await webpush.sendNotification({
          endpoint: row.endpoint, keys: { auth: row.auth_key, p256dh: row.p256dh },
        }, JSON.stringify(payload), {
          TTL: 900,
          vapidDetails: { subject: process.env.WEB_PUSH_SUBJECT || 'mailto:ops@setuflowcrm.com', publicKey, privateKey },
        });
        return true;
      } catch (failure) {
        const status = (failure as { statusCode?: number })?.statusCode;
        if (status === 404 || status === 410) {
          await db.from(CHAT_PUSH_TABLE).delete().eq('id', row.id)
            .eq('organization_id', organizationId).eq('user_id', approverUserId).eq('origin', row.origin);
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
