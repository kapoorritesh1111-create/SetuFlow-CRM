import { NextResponse } from 'next/server';
import { canUseStarkChatProductionPilot, STARK_CHAT_ORG } from '@/features/setu-chat/pilot';
import {
  CHAT_PUSH_TABLE, isSetuChatMessagePushEnabled, isSetuChatPushEnabled, setuChatPushEndpoint, setuChatPushKeyPair, setuChatPushRequestOrigin,
} from '@/features/setu-chat/push-policy';
import { chatPushOrigins, getSetuChatPushCredentials } from '@/lib/notifications/setu-chat-push.server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { getWorkspaceAccess } from '@/lib/workspace/auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function reply(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request: Request) {
  const messageAlerts = isSetuChatMessagePushEnabled();
  if (!messageAlerts && !isSetuChatPushEnabled()) return reply(404, { error: 'Not available.' });
  const origin = setuChatPushRequestOrigin(request, chatPushOrigins());
  if (!origin || request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return reply(403, { error: 'Open SETU Chat on the same approved site.' });
  }
  try {
    const workspace = await getWorkspaceAccess();
    if (!workspace.user) return reply(401, { error: 'Sign in to SETU Chat again.' });
    const userId = workspace.user.id;
    const member = workspace.membership as typeof workspace.membership & { is_internal_support?: boolean };
    if (!canUseStarkChatProductionPilot(userId) || workspace.organization?.id !== STARK_CHAT_ORG || member?.organization_id !== STARK_CHAT_ORG ||
        member.user_id !== userId || member.is_active !== true || (!messageAlerts && member.is_internal_support !== false)) {
      return reply(403, { error: 'An active Stark Packmate membership is required.' });
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || body.userId !== userId ||
        !['status', 'enable', 'disable'].includes(body.action) ||
        (!(body.action === 'status' && body.endpoint == null) && !setuChatPushEndpoint(body.endpoint))) {
      return reply(400, { error: 'Invalid SETU Chat device request.' });
    }
    const db = createAdminSupabaseClient() as any;
    if (!db) return reply(503, { error: 'Device alerts are not available yet.' });
    const configured = Boolean(getSetuChatPushCredentials());
    if (body.action === 'status' && body.endpoint == null) return reply(200, { enabled: false, configured });
    const match = (query: any) => query.eq('organization_id', STARK_CHAT_ORG)
      .eq('user_id', userId).eq('origin', origin).eq('endpoint', body.endpoint);

    if (body.action === 'disable') {
      const { error } = await match(db.from(CHAT_PUSH_TABLE).delete());
      return error ? reply(503, { error: 'Device alerts could not be turned off.' }) : reply(200, { enabled: false });
    }
    const { data: existing, error: readError } = await match(db.from(CHAT_PUSH_TABLE).select(messageAlerts ? 'id,message_alerts' : 'id')).maybeSingle();
    if (readError) return reply(503, { error: 'Device alerts are not available yet.' });
    if (body.action === 'status') return reply(200, { enabled: Boolean(existing?.id), configured, ...(messageAlerts ? { messageAlerts: existing?.message_alerts === true } : {}) });

    if (!setuChatPushKeyPair(body.authKey, body.p256dh)) {
      return reply(400, { error: 'Invalid browser push keys.' });
    }
    if (!configured) return reply(503, { error: 'Device alerts are not configured for this deployment.' });

    const keys = { ...(messageAlerts ? { message_alerts: true } : {}), auth_key: body.authKey, p256dh: body.p256dh, last_seen_at: new Date().toISOString() };
    // A unique endpoint cannot be reassigned from another account or origin.
    const result = existing?.id
      ? await match(db.from(CHAT_PUSH_TABLE).update(keys)).eq('id', existing.id).select('id').maybeSingle()
      : await db.from(CHAT_PUSH_TABLE).insert({
        ...keys, organization_id: STARK_CHAT_ORG, user_id: userId, origin, endpoint: body.endpoint,
      }).select('id').maybeSingle();
    if (result.error?.code === '23505') return reply(409, { error: 'This browser subscription belongs to a different SETU Chat account or site.' });
    return result.error || !result.data?.id
      ? reply(503, { error: 'Device alerts could not be saved.' })
      : reply(200, { enabled: true });
  } catch {
    return reply(503, { error: 'Device alerts are not available yet.' });
  }
}
