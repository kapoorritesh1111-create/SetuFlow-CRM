import { createTranscriptOwnerRoute } from './transcript-owner-http.mjs';
import { createSupabaseTranscriptDrive } from './supabase-transcript-files.mjs';
import { createTranscriptGuru } from './drive-guru.mjs';

const closed = () => new Response(null, { status: 404, headers: {
  'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex',
} });
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);

export function verifyPreview(env, url, now) {
  const start = Date.parse(env.SETU_WORKSPACE_PREVIEW_START ?? '');
  const end = Date.parse(env.SETU_WORKSPACE_PREVIEW_END ?? '');
  const branch = env.SETU_WORKSPACE_PREVIEW_BRANCH || 'feature/s52-packaging-business-intelligence';
  const allowedBranch = branch === 'feature/s52-packaging-business-intelligence' || branch === 'feature/s54-workspace-integration';
  return env.SETU_WORKSPACE_PREVIEW_ENABLED === 'true' && env.VERCEL === '1' &&
    env.VERCEL_ENV === 'preview' && (!env.VERCEL_TARGET_ENV || env.VERCEL_TARGET_ENV === 'preview') &&
    env.VERCEL_PROJECT_ID === 'prj_j3kkTnBcjXKyLLEw9IEMXBfVzfFG' &&
    allowedBranch && env.VERCEL_GIT_COMMIT_REF === branch &&
    /^[a-f0-9]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA ?? '') &&
    env.VERCEL_GIT_COMMIT_SHA === env.SETU_WORKSPACE_PREVIEW_COMMIT &&
    /^dpl_[A-Za-z0-9]{15,40}$/.test(env.VERCEL_DEPLOYMENT_ID ?? '') &&
    /^[a-z0-9][a-z0-9-]*\.vercel\.app$/.test(url.hostname) &&
    url.origin === 'https://' + env.VERCEL_URL &&
    (!env.SETU_WORKSPACE_PREVIEW_HOST || url.host === env.SETU_WORKSPACE_PREVIEW_HOST) &&
    !!env.VERCEL_PROJECT_PRODUCTION_URL && url.host !== env.VERCEL_PROJECT_PRODUCTION_URL &&
    Number.isSafeInteger(now) && Number.isFinite(start) && Number.isFinite(end) &&
    end > start && end-start <= 48*60*60*1000 && now >= start && now < end;
}

export function makeWorkspaceTranscriptOwnerPost({ getCurrentWorkspace, createAdminSupabaseClient,
  getAiProvider, verifyPilotSession, env, clock = Date.now }) {
  return async request => {
    try {
      const url = new URL(request.url);
      const active = () => verifyPreview(env, url, clock());
      if (!active() || request.method !== 'POST' || request.headers.get('origin') !== url.origin ||
          request.headers.get('sec-fetch-site') !== 'same-origin') return closed();
      const userId = env.SETU_WORKSPACE_PREVIEW_OWNER_ID;
      const organizationId = env.SETU_WORKSPACE_PREVIEW_ORGANIZATION_ID;
      if (!uuid(userId) || !uuid(organizationId)) return closed();
      const workspace = await getCurrentWorkspace();
      const membership = workspace.membership;
      if (workspace.missingEnv || workspace.user?.id !== userId || membership?.is_active !== true ||
          membership.user_id !== userId || membership.organization_id !== organizationId ||
          workspace.organization?.id !== organizationId ||
          !active() || !await verifyPilotSession(userId) || !active()) return closed();
      const admin = createAdminSupabaseClient();
      if (!admin) return closed();
      const drive = createSupabaseTranscriptDrive({ admin,
        gate: { protectedPreview: true, organizationId, ownerId: userId } });
      if (!drive) return closed();
      const guru = createTranscriptGuru({ drive, getProvider: getAiProvider,
        providerApproved: async (org, provider) => active() && org === organizationId &&
          !!env.SETU_WORKSPACE_PREVIEW_TRANSCRIPT_GURU_PROVIDER &&
          env.SETU_WORKSPACE_PREVIEW_TRANSCRIPT_GURU_PROVIDER === provider });
      const post = createTranscriptOwnerRoute({ expectedOrigin: url.origin,
        loadOwner: async () => active() ? { userId, organizationId, guest: false } : null,
        drive, guru });
      const response = await post(request);
      return active() ? response : closed();
    } catch {
      return closed();
    }
  };
}
