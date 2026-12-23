import { getMailOnlyHost } from '@/lib/mail/mail-only-host';

/** Opt-in rollout; never enable merely because a CRM role exists. */
export function isWorkspaceDriveHost(host: string | null, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.SETU_WORKSPACE_DRIVE_ENABLED !== 'true' || !host) return false;
  if (env.VERCEL_ENV === 'production') return Boolean(getMailOnlyHost(host));
  return env.VERCEL_ENV === 'preview' && env.VERCEL === '1' &&
    env.VERCEL_PROJECT_ID === 'prj_j3kkTnBcjXKyLLEw9IEMXBfVzfFG' &&
    (host === env.VERCEL_URL || getMailOnlyHost(host,env) === host) && /^[a-z0-9-]+\.vercel\.app$/.test(host) &&
    host !== env.VERCEL_PROJECT_PRODUCTION_URL;
}
