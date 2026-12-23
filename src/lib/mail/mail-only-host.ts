const MAIL_HOSTS = new Set(['mail.setuflowcrm.com', 'mail.setugroups.com']);
const MAIL_PAGES = new Set(['/mail', '/client-login', '/login', '/reset-password', '/auth/confirm', '/support']);
const MAIL_PLATFORM_ENDPOINTS = new Set([
  '/api/logout', '/api/auth/reset-password', '/api/auth/reset-password/complete',
  '/api/profile/avatar', '/api/profile/signature', '/api/calendar/invite',
  '/api/notifications/push-subscription',
]);

export function getMailOnlyHost(authority: string | null): string | null {
  const host = authority?.toLowerCase().replace(/:\d+$/, '');
  return host && MAIL_HOSTS.has(host) ? host : null;
}

export function getMailOnlyRoute(path: string, method: string): 'allow' | 'inbox' | 'not-found' {
  if ((method === 'GET' || method === 'HEAD') && (path === '/' || path === '/dashboard')) return 'inbox';
  // The inbox bootstrap is /api/mail (no trailing slash). Keep only its read method.
  if (path === '/api/mail') return method === 'GET' || method === 'HEAD' ? 'allow' : 'not-found';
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
  return url.pathname === '/mail' || /^\/mail\/message\/[a-z0-9-]+$/i.test(url.pathname)
    ? url.pathname + url.search : '/mail';
}
