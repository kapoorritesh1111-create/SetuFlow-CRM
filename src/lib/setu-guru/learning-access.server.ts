import { isSetuChatPricingHelpEnabled } from '@/features/setu-chat/pilot';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { getWorkspaceAccess } from '@/lib/workspace/auth';

export const GURU_STARK_ORG = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const GURU_PREVIEW_SUPPORT_ID = 'a4328a92-6b99-4168-80e1-c4d995d24259';
export const GURU_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type GuruLearningAccess = {
  userId: string;
  organizationId: string;
  expertUserId: string;
  canPublish: boolean;
  canPracticeTeaching: boolean;
  db: Awaited<ReturnType<typeof createClient>>;
  service: NonNullable<ReturnType<typeof createAdminSupabaseClient>>;
};

export async function getGuruLearningAccess({ reportUnavailable = false } = {}): Promise<GuruLearningAccess | null> {
  // The integrated test environment uses the same database as production.
  // Production is opt-in, regardless of the contents of the preview config.
  if (process.env.VERCEL_ENV !== 'preview' && process.env.SETU_GURU_LEARNING_ENABLED !== '1') return null;
  return loadNamedExpertAccess(reportUnavailable, false);
}

/** Chat may ask the configured expert without enabling the broader Guru learning UI. */
export async function getChatPricingHelpAccess(): Promise<GuruLearningAccess | null> {
  if (!isSetuChatPricingHelpEnabled()) return null;
  return loadNamedExpertAccess(false, true);
}

async function loadNamedExpertAccess(reportUnavailable: boolean, requireOwnMembership: boolean): Promise<GuruLearningAccess | null> {
  const workspace = await getWorkspaceAccess();
  const userId = workspace.user?.id;
  if (!userId || workspace.organization?.id !== GURU_STARK_ORG || workspace.membership?.is_active !== true) return null;
  if (requireOwnMembership && (workspace.membership.organization_id !== GURU_STARK_ORG
    || workspace.membership.user_id !== userId)) return null;
  const service = createAdminSupabaseClient();
  if (!service) {
    if (reportUnavailable) throw new Error('Guru access unavailable');
    return null;
  }
  // These narrowly scoped RPCs are service-role only. Database checks below
  // independently verify the actor before every read/write.
  const { data, error } = await (service as any).rpc('app_s52_guru_pilot_access', { p_actor: userId });
  const row = Array.isArray(data) ? data[0] : null;
  if (error || (row && !GURU_UUID.test(String(row.expert_user_id)))) {
    if (reportUnavailable) throw new Error('Guru access unavailable');
    return null;
  }
  if (!row) return null;
  return { userId, organizationId: GURU_STARK_ORG, expertUserId: row.expert_user_id,
    canPublish: row.can_publish === true,
    canPracticeTeaching: process.env.VERCEL_ENV === 'preview' && userId === GURU_PREVIEW_SUPPORT_ID
      && workspace.user?.email?.toLowerCase() === 'support@setugroups.com' && row.can_publish !== true,
    db: await createClient(), service };
}

export function guruRequestOriginOk(request: Request) {
  const origin = request.headers.get('origin');
  return origin === null || origin === new URL(request.url).origin;
}
