const MAIL_HOSTS = new Set(['mail.setuflowcrm.com', 'mail.setugroups.com']);
const MAIL_PAGES = new Set(['/mail', '/client-login', '/login', '/reset-password', '/auth/confirm', '/support']);
const MAIL_PLATFORM_ENDPOINTS = new Set([
  '/api/logout', '/api/auth/reset-password', '/api/auth/reset-password/complete',
  '/api/profile/avatar', '/api/profile/signature', '/api/calendar/invite',
  '/api/notifications/push-subscription',
]);

// A separate, protected Preview alias can exercise the same standalone host policy
// without changing the production Mail hostname or the immutable CRM/Meet preview.
// An arbitrary Host/query/header cannot switch a normal CRM deployment into Mail.
export function isConfiguredPreviewMailAlias(authority: string | null, env: NodeJS.ProcessEnv = process.env) {
  const host = authority?.toLowerCase().replace(/:\d+$/, '');
  return !!host && /^setu-flow(?:-crm)?-git-[a-z0-9-]+\.vercel\.app$/.test(host) && host===env.SETU_WORKSPACE_PREVIEW_MAIL_HOST;
}

export function getMailOnlyHost(authority: string | null, env: NodeJS.ProcessEnv = process.env, now = Date.now()): string | null {
  const host = authority?.toLowerCase().replace(/:\d+$/, '');
  if (!host) return null;
  if (MAIL_HOSTS.has(host)) return host;
  const start=Date.parse(env.SETU_WORKSPACE_PREVIEW_START ?? ''), end=Date.parse(env.SETU_WORKSPACE_PREVIEW_END ?? '');
  const alias=env.SETU_WORKSPACE_PREVIEW_MAIL_HOST;
  const enabled=env.SETU_WORKSPACE_PREVIEW_ENABLED==='true' && env.VERCEL==='1' &&
    env.VERCEL_ENV==='preview' && (!env.VERCEL_TARGET_ENV || env.VERCEL_TARGET_ENV==='preview') &&
    env.VERCEL_PROJECT_ID==='prj_j3kkTnBcjXKyLLEw9IEMXBfVzfFG' &&
    env.VERCEL_GIT_COMMIT_REF==='feature/s54-workspace-integration' &&
    env.SETU_WORKSPACE_PREVIEW_BRANCH==='feature/s54-workspace-integration' &&
    /^[a-f0-9]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA ?? '') &&
    env.VERCEL_GIT_COMMIT_SHA===env.SETU_WORKSPACE_PREVIEW_COMMIT &&
    /^dpl_[A-Za-z0-9]{15,40}$/.test(env.VERCEL_DEPLOYMENT_ID ?? '') &&
    !!alias && isConfiguredPreviewMailAlias(alias,env) &&
    alias!==env.VERCEL_URL && alias!==env.VERCEL_PROJECT_PRODUCTION_URL &&
    Number.isFinite(start) && Number.isFinite(end) && end>start && end-start<=48*60*60*1000 &&
    Number.isSafeInteger(now) && now>=start && now<end;
  return enabled && host===alias ? host : null;
}

const MEET_EVENT_PATH = /^\/meet\/event\/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const MEET_API_PATH = /^\/api\/workspace\/meet-rooms\/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export function productionMeetRoutesEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.VERCEL_ENV==='production' && env.SETU_WORKSPACE_MEET_ROOMS_ENABLED==='true' && env.SETU_WORKSPACE_MEET_PROVIDER_VERIFIED==='true';
}
export function productionTranscriptRoutesEnabled(env: NodeJS.ProcessEnv=process.env) {
  return productionMeetRoutesEnabled(env) && env.SETU_WORKSPACE_DRIVE_ENABLED==='true' && env.SETU_WORKSPACE_DRIVE_MULTIUSER_ENABLED==='true' && env.SETU_WORKSPACE_TRANSCRIBE_V3_ENABLED==='true' && env.SETU_WORKSPACE_TRANSCRIBE_V3_WORKER_VERIFIED==='true';
}
export function getMailOnlyRoute(path: string, method: string, driveEnabled = process.env.SETU_WORKSPACE_DRIVE_ENABLED === 'true', meetEnabled = productionMeetRoutesEnabled(), transcriptEnabled = productionTranscriptRoutesEnabled()): 'allow' | 'inbox' | 'not-found' {
  if ((method === 'GET' || method === 'HEAD') && (path === '/' || path === '/dashboard')) return 'inbox';
  // The inbox bootstrap is /api/mail (no trailing slash). Keep only its read method.
  if (path === '/api/mail') return method === 'GET' || method === 'HEAD' ? 'allow' : 'not-found';
  if (path === '/mail/workspace/drive') return driveEnabled && ['GET','HEAD'].includes(method) ? 'allow' : 'not-found';
  if (path === '/api/workspace/drive/meeting-transcripts-v3') return transcriptEnabled && method === 'POST' ? 'allow' : 'not-found';
  if (path === '/api/workspace/drive/library') return driveEnabled && method === 'POST' ? 'allow' : 'not-found';
  if (MEET_EVENT_PATH.test(path)) return meetEnabled && ['GET','HEAD'].includes(method) ? 'allow' : 'not-found';
  if (MEET_API_PATH.test(path) || path === '/api/workspace/calendar/meet-v3') return meetEnabled && method === 'POST' ? 'allow' : 'not-found';
  if (path === '/calendar' || path === '/calendar/settings' || path === '/contacts') return method === 'GET' || method === 'HEAD' ? 'allow' : 'not-found';
  if (/^\/rsvp\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(path)) return ['GET','HEAD'].includes(method) ? 'allow' : 'not-found';
  if (/^\/api\/calendar\/rsvp\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(path)) return ['GET','POST'].includes(method) ? 'allow' : 'not-found';
  if (path === '/api/calendar') return ['GET','HEAD','POST','PATCH','DELETE'].includes(method) ? 'allow' : 'not-found';
  if (path === '/api/calendar/preferences' || path === '/api/calendar/availability') return ['GET','HEAD','PUT'].includes(method) ? 'allow' : 'not-found';
  if (path === '/api/contacts') return ['GET','HEAD','POST'].includes(method) ? 'allow' : 'not-found';
  if (/^\/api\/contacts\/[a-f0-9-]{36}$/i.test(path)) return ['PATCH','DELETE'].includes(method) ? 'allow' : 'not-found';
  if (MAIL_PAGES.has(path) || MAIL_PLATFORM_ENDPOINTS.has(path) || /^\/mail\/message\/[a-z0-9-]+$/i.test(path)) return 'allow';
  if (/^\/api\/mail\//.test(path) && !/^\/api\/mail\/(?:admin|webhooks|crm-links)(?:\/|$)/.test(path)) return 'allow';
  if (method !== 'GET' && method !== 'HEAD') return 'not-found';
  if (path.startsWith('/_next/static/') || path === '/_next/image'
    || /^\/icons\/setu-mail(?:-source|-apple-touch|-192|-512)?\.(?:png|svg)$/.test(path)
    || path === '/setu-mail-sw.js' || path === '/setu-mail-only-manifest.webmanifest'
    || path === '/logos/setu-flow-logo.svg' || path === '/favicon.ico') return 'allow';
  return 'not-found';
}

export function mailOnlyReturnTo(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith('/') || /[\\\r\n]/.test(raw) || raw.startsWith('//')) return '/mail';
  const url = new URL(raw, 'https://mail.setuflowcrm.com');
  return (productionMeetRoutesEnabled() && MEET_EVENT_PATH.test(url.pathname) && !url.search) || (process.env.SETU_WORKSPACE_DRIVE_ENABLED === 'true' && url.pathname === '/mail/workspace/drive') || ['/mail','/calendar','/calendar/settings','/contacts'].includes(url.pathname) || /^\/mail\/message\/[a-z0-9-]+$/i.test(url.pathname)
    ? url.pathname + url.search : '/mail';
}
