import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { getCurrentWorkspace } from '@/lib/workspace/auth';
import { verifyPreview } from './owner-route-runtime.mjs';

type Workspace = Awaited<ReturnType<typeof getCurrentWorkspace>>;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export async function verifyPilotSession(userId: string) {
  const client = await createClient();
  const { data, error } = await client.auth.getUser();
  if (error || data.user?.id !== userId || !Number.isFinite(Date.parse(data.user.email_confirmed_at ?? ''))) return false;
  const assurance = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  return !assurance.error && !!assurance.data.currentLevel &&
    (assurance.data.nextLevel !== 'aal2' || assurance.data.currentLevel === 'aal2');
}

export async function canShowOwnerMeetings(authority: string | null, workspace: Workspace) {
  try {
    const env = process.env;
    if (!authority || authority !== env.VERCEL_URL) return false;
    const url = new URL('https://' + authority);
    if (!verifyPreview(env, url, Date.now())) return false;
    const user = env.SETU_WORKSPACE_PREVIEW_OWNER_ID ?? '';
    const org = env.SETU_WORKSPACE_PREVIEW_ORGANIZATION_ID ?? '';
    const membership = workspace.membership;
    if (!uuid.test(user) || !uuid.test(org) || workspace.missingEnv || workspace.user?.id !== user ||
        workspace.organization?.id !== org || membership?.is_active !== true ||
        membership.user_id !== user || membership.organization_id !== org) return false;
    return await verifyPilotSession(user) && verifyPreview(env, url, Date.now());
  } catch {
    return false;
  }
}
