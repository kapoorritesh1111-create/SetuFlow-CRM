import 'server-only';
import { randomUUID } from 'node:crypto';
import { STARK_SUPPORT_CHAT_ACCOUNTS } from '@/lib/chat/stark-support-mention';
import webpush from 'web-push';
import { canUseStarkChatProductionPilot, CHAT_CONVERSATION_ID, STARK_CHAT_ORG } from '@/features/setu-chat/pilot';
import {
  CHAT_PUSH_TABLE, isSetuChatMessagePushEnabled, setuChatActivityPayload, isSetuChatPushEnabled, setuChatApprovalPayload, setuChatPushOrigins, setuChatPushEndpoint, setuChatPushKeyPair,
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

    const [approval, monitoring] = await Promise.all([
      deliverChatPush(db, organizationId, approverUserId, false, origin => setuChatApprovalPayload(origin, approvalId)),
      isSetuChatMessagePushEnabled()
        ? alertSupport(db, organizationId, 'approval-monitor', approverUserId) : Promise.resolve(0),
    ]);
    return { sent: approval + monitoring };
  } catch {
    // Approval has already been saved. Push is best effort and must not roll it back.
    return { sent: 0 };
  }
}

type ChatPushDb = { from: (table: string) => any };
type Payload = NonNullable<ReturnType<typeof setuChatApprovalPayload>>;

async function deliverChatPush(db: ChatPushDb, organizationId: string, userId: string, expanded: boolean, payloadFor: (origin: string) => Payload | null) {
  const origins = chatPushOrigins();
  const vapid = getSetuChatPushCredentials();
  if (!vapid || organizationId !== STARK_CHAT_ORG || !origins.length || !canUseStarkChatProductionPilot(userId)) return 0;
  try {
    let lookup = db.from(CHAT_PUSH_TABLE).select('id,endpoint,auth_key,p256dh,origin,last_seen_at')
      .eq('organization_id', organizationId).eq('user_id', userId).in('origin', origins);
    if (expanded) lookup = lookup.eq('message_alerts', true);
    const { data, error } = await lookup.order('last_seen_at', { ascending: false }).limit(10);
    if (error || !data?.length) return 0;
    const results = await Promise.all(data.map(async (row: {
      id: string; endpoint: string; auth_key: string; p256dh: string; origin: string; last_seen_at: string;
    }) => {
      if (!origins.includes(row.origin) || !setuChatPushEndpoint(row.endpoint) || !setuChatPushKeyPair(row.auth_key, row.p256dh)) return false;
      const payload = payloadFor(row.origin);
      if (!payload) return false;
      try {
        await webpush.sendNotification({ endpoint: row.endpoint, keys: { auth: row.auth_key, p256dh: row.p256dh } },
          JSON.stringify(payload), { TTL: 900, timeout: 5000, vapidDetails: vapid });
        return true;
      } catch (failure) {
        const status = (failure as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          await db.from(CHAT_PUSH_TABLE).delete().eq('id', row.id)
            .eq('organization_id', organizationId).eq('user_id', userId).eq('origin', row.origin)
            .eq('last_seen_at', row.last_seen_at);
        }
        return false;
      }
    }));
    return results.filter(Boolean).length;
  } catch { return 0; }
}

// Monitoring is generic, never an invitation into a private thread. Only the
// named Support and Ritesh accounts are eligible, and only while each is active.
async function alertSupport(db: ChatPushDb, organizationId: string, kind: 'pricing-monitor' | 'approval-monitor', ...exclude: string[]) {
  if (process.env.SETU_CHAT_SUPPORT_MONITOR_ALERTS !== '1' || organizationId !== STARK_CHAT_ORG) return 0;
  const { data, error } = await db.from('organization_members').select('user_id')
    .eq('organization_id', organizationId).eq('is_active', true).eq('is_internal_support', true).in('user_id', STARK_SUPPORT_CHAT_ACCOUNTS);
  if (error || !Array.isArray(data)) return 0;
  const monitors = [...new Set<string>(data.map(row => row.user_id as string))]
    .filter(id => STARK_SUPPORT_CHAT_ACCOUNTS.includes(id) && !exclude.includes(id));
  const tag = randomUUID(); // No private case ID, approval ID, or participant ID on a monitoring device.
  const sent = await Promise.all(monitors.map(id => deliverChatPush(db, organizationId, id, true,
    origin => setuChatActivityPayload(origin, kind, tag))));
  return sent.reduce((sum, count) => sum + count, 0);
}

export async function sendSetuChatMessagePush(db: ChatPushDb, { organizationId, actorId, recipientIds, conversationId, messageId }: {
  organizationId: string; actorId: string; recipientIds: string[]; conversationId: string; messageId: string;
}) {
  if (!isSetuChatMessagePushEnabled() || organizationId !== STARK_CHAT_ORG || !getSetuChatPushCredentials()
    || !CHAT_CONVERSATION_ID.test(conversationId) || !CHAT_CONVERSATION_ID.test(messageId)) return;
  const ids = [...new Set(recipientIds)].filter(id => id !== actorId && CHAT_CONVERSATION_ID.test(id) && canUseStarkChatProductionPilot(id));
  if (!ids.length) return;
  // Recheck conversation participation and active membership. Never use a
  // client-supplied mention list directly for delivery.
  const [members, participants] = await Promise.all([
    db.from('organization_members').select('user_id').eq('organization_id', organizationId).eq('is_active', true).in('user_id', ids),
    db.from('chat_participants').select('user_id,muted').eq('organization_id', organizationId).eq('conversation_id', conversationId).in('user_id', ids),
  ]);
  if (members.error || participants.error || !Array.isArray(members.data) || !Array.isArray(participants.data)) return;
  const active = new Set(members.data.map((row: {user_id: string}) => row.user_id));
  const visible = new Set(participants.data.filter((row: {muted: boolean}) => !row.muted).map((row: {user_id:string}) => row.user_id));
  await Promise.all(ids.filter(id => active.has(id) && visible.has(id)).map(id =>
    deliverChatPush(db, organizationId, id, true, origin => setuChatActivityPayload(origin, 'message', messageId, conversationId))));
}

export async function sendSetuChatPricingPush(db: ChatPushDb, { organizationId, actorId, expertId, conversationId, messageId }: {
  organizationId: string; actorId: string; expertId: string; conversationId: string; messageId: string;
}) {
  if (!isSetuChatMessagePushEnabled() || organizationId !== STARK_CHAT_ORG || !getSetuChatPushCredentials()
    || expertId === actorId || !canUseStarkChatProductionPilot(expertId) ||
    ![actorId, expertId, conversationId, messageId].every(id => CHAT_CONVERSATION_ID.test(id))) return;
  const { data: recent, error: messageError } = await db.from('chat_messages').select('id')
    .eq('organization_id', organizationId).eq('conversation_id', conversationId).eq('id', messageId)
    .eq('sender_id', actorId).gte('created_at', new Date(Date.now() - 5 * 60 * 1000).toISOString()).maybeSingle();
  if (messageError || recent?.id !== messageId) return;
  const { data: claim, error } = await db.from('setu_chat_pricing_push_claims')
    .upsert({ message_id: messageId }, { onConflict: 'message_id', ignoreDuplicates: true })
    .select('message_id').maybeSingle();
  if (error || claim?.message_id !== messageId) return;
  await Promise.all([
    deliverChatPush(db, organizationId, expertId, true, origin => setuChatActivityPayload(origin, 'pricing', messageId, conversationId)),
    alertSupport(db, organizationId, 'pricing-monitor', actorId, expertId),
  ]);
}
