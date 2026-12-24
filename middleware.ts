import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextRequest, NextResponse } from 'next/server';
import { isSetuChatEntryPath } from '@/features/setu-chat/pilot';
import { isPublicInvitationPath } from '@/lib/invitation-route';

const workspaceRedirects: Record<string, string> = {
  '/workspace/dashboard': '/dashboard',
  '/workspace/leads': '/leads',
  '/workspace/capture': '/contact-exchange/scan',
  '/workspace/quotes': '/quotes',
  '/workspace/orders': '/orders',
  '/workspace/my-card': '/contact-exchange/vcard',
};

type RateLimitBucket = { count: number; resetAt: number };

const SETU_GURU_RESEARCH_PATH = '/api/setu-guru/research';
const PASSWORD_RESET_PENDING_COOKIE = 'setuflow-password-reset-pending';
const PACKAGING_ACADEMY_PATH = '/marketing/guides/setu_flow_packaging_workspace_guide.html';
const PACKAGING_ACADEMY_HOST = 'packaging.setuflowcrm.com';
const RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_RESEARCH_LIMIT = 10;
const researchBuckets = new Map<string, RateLimitBucket>();

function getResearchLimit() {
  const configured = Number(process.env.SETU_GURU_RESEARCH_RATE_LIMIT ?? DEFAULT_RESEARCH_LIMIT);
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : DEFAULT_RESEARCH_LIMIT;
}

function getClientKey(request: NextRequest) {
  const forwardedFor = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const realIp = request.headers.get('x-real-ip')?.trim();
  const vercelIp = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim();
  return forwardedFor || realIp || vercelIp || 'unknown-client';
}

function checkResearchRateLimit(request: NextRequest) {
  const now = Date.now();
  const limit = getResearchLimit();
  const key = getClientKey(request);
  const existing = researchBuckets.get(key);

  if (!existing || existing.resetAt <= now) {
    const resetAt = now + RATE_LIMIT_WINDOW_MS;
    researchBuckets.set(key, { count: 1, resetAt });
    return { allowed: true, limit, remaining: limit - 1, resetAt };
  }

  if (existing.count >= limit) return { allowed: false, limit, remaining: 0, resetAt: existing.resetAt };

  existing.count += 1;
  return { allowed: true, limit, remaining: Math.max(limit - existing.count, 0), resetAt: existing.resetAt };
}

function rateLimitHeaders(limit: number, remaining: number, resetAt: number) {
  const retryAfterSeconds = Math.max(Math.ceil((resetAt - Date.now()) / 1000), 1);
  return {
    'Retry-After': String(retryAfterSeconds),
    'X-RateLimit-Limit': String(limit),
    'X-RateLimit-Remaining': String(remaining),
    'X-RateLimit-Reset': String(Math.ceil(resetAt / 1000)),
  };
}

function applyRateLimitHeaders(response: NextResponse, limit: number, remaining: number, resetAt: number) {
  Object.entries(rateLimitHeaders(limit, remaining, resetAt)).forEach(([key, value]) => response.headers.set(key, value));
  return response;
}

function createContentSecurityPolicy(nonce: string) {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "img-src 'self' data: https:",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    "connect-src 'self' https: wss:",
    "object-src 'none'",
  ].join('; ');
}

const PUBLIC_EXACT_PATHS = new Set([
  '/',
  '/academy',
  '/install',
  '/core-academy',
  '/packaging-academy',
  '/platform',
  '/solutions',
  '/setu-guru-ai',
  '/field-mobile',
  '/pricing',
  '/compare',
  '/trade-show-trial',
  '/trade-show-trial/success',
  '/roi-calculator',
  '/book-demo',
  '/training',
  '/client-login',
  '/forgot-password',
  '/reset-password',
  '/onboarding',
  '/onboarding/received',
  '/privacy',
  '/terms',
]);

const PUBLIC_PREFIXES = [
  '/solutions/',
  '/features/',
  '/compare/',
  '/resources/',
  '/auth/',
  '/api/public/',
  '/api/logout',
  '/api/cron/',
  '/api/integrations/webhooks/',
  '/order-documents/preview/',
  '/v/',
  '/public/',
  '/docs/',
  '/qa/run/',
  '/guest/',
  '/qa/report/',
  '/catalog/share/',
];

function hasSupabaseMiddlewareEnv() {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY));
}

function isPublicPath(pathname: string) {
  return PUBLIC_EXACT_PATHS.has(pathname) || isSetuChatEntryPath(pathname) || isPublicInvitationPath(pathname) || PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function isProtectedApiPath(pathname: string) {
  return pathname.startsWith('/api/') && !isPublicPath(pathname);
}

function isRouterPrefetch(request: NextRequest) {
  const purpose = request.headers.get('purpose')?.toLowerCase();
  const secPurpose = request.headers.get('sec-purpose')?.toLowerCase();
  const nextRouterPrefetch = request.headers.get('next-router-prefetch');
  const nextUrl = request.headers.get('next-url');
  return nextRouterPrefetch === '1' || purpose === 'prefetch' || secPurpose === 'prefetch' || Boolean(nextUrl && request.method === 'GET');
}

function loginRedirect(request: NextRequest, reason?: 'session_expired') {
  const redirectUrl = request.nextUrl.clone();
  redirectUrl.pathname = '/client-login';
  redirectUrl.search = '';
  redirectUrl.searchParams.set('next', `${request.nextUrl.pathname}${request.nextUrl.search}`);
  if (reason) redirectUrl.searchParams.set('reason', reason);
  return redirectUrl;
}

function resetPasswordRedirect(request: NextRequest) {
  const redirectUrl = request.nextUrl.clone();
  redirectUrl.pathname = '/reset-password';
  redirectUrl.search = '';
  redirectUrl.searchParams.set('next', '/login');
  return redirectUrl;
}

function normalizeHostname(value: string | null | undefined) {
  return String(value || '')
    .split(',')[0]
    .trim()
    .toLowerCase()
    .split(':')[0];
}

function requestHostCandidates(request: NextRequest) {
  return new Set([
    normalizeHostname(request.nextUrl.hostname),
    normalizeHostname(request.headers.get('host')),
    normalizeHostname(request.headers.get('x-forwarded-host')),
    normalizeHostname(request.headers.get('x-vercel-forwarded-host')),
  ].filter(Boolean));
}

function isPackagingAcademyHost(request: NextRequest) {
  return requestHostCandidates(request).has(PACKAGING_ACADEMY_HOST);
}

function primaryHost(request: NextRequest) {
  return normalizeHostname(request.nextUrl.hostname)
    || normalizeHostname(request.headers.get('host'))
    || normalizeHostname(request.headers.get('x-forwarded-host'));
}

function createNonce() {
  return crypto.randomUUID().replace(/-/g, '');
}

function createRequestHeaders(request: NextRequest, nonce: string) {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('x-setu-return-to', `${request.nextUrl.pathname}${request.nextUrl.search}`);
  return requestHeaders;
}

function applySecurityHeaders(response: NextResponse, nonce: string, allowMedia = false) {
  response.headers.set('Content-Security-Policy', createContentSecurityPolicy(nonce));
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  response.headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  response.headers.set('Permissions-Policy', allowMedia
    ? 'camera=(self), microphone=(self), geolocation=()'
    : 'camera=(), microphone=(), geolocation=()');
  return response;
}

function permitsAuthenticatedMobileMedia(pathname: string) {
  return ['/mobile', '/leads', '/trade-events', '/contact-exchange', '/quick-quote'].some(
    route => pathname === route || pathname.startsWith(route + '/'),
  );
}

function applyPackagingAcademyHeaders(response: NextResponse) {
  response.headers.set('Content-Security-Policy', [
    "default-src 'self'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "img-src 'self' data: https:",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self' 'unsafe-inline'",
    "connect-src 'self' https: wss:",
    "object-src 'none'",
  ].join('; '));
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  response.headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  return response;
}

function applyAcademyCanonical(response: NextResponse, host: string, pathname: string) {
  if (pathname !== '/academy' && pathname !== '/packaging-academy' && pathname !== '/core-academy') return response;
  const canonical = host === PACKAGING_ACADEMY_HOST
    ? 'https://packaging.setuflowcrm.com/academy'
    : 'https://www.setuflowcrm.com/academy';
  response.headers.set('Link', `<${canonical}>; rel="canonical"`);
  return response;
}

function isMissingRefreshTokenError(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: unknown; message?: unknown };
  const code = String(candidate.code ?? '').toLowerCase();
  const message = String(candidate.message ?? '').toLowerCase();
  return code === 'refresh_token_not_found' || message.includes('refresh token not found');
}

function clearSupabaseAuthCookies(request: NextRequest, response: NextResponse) {
  request.cookies.getAll().forEach(({ name }) => {
    if (!name.startsWith('sb-') || !name.includes('-auth-token')) return;
    response.cookies.set({
      name,
      value: '',
      path: '/',
      expires: new Date(0),
      maxAge: 0,
      httpOnly: true,
      sameSite: 'lax',
    });
  });
  return response;
}

function createMiddlewareClient(request: NextRequest, response: NextResponse) {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '',
    {
      cookies: {
        get(name: string) { return request.cookies.get(name)?.value; },
        set(name: string, value: string, options: CookieOptions) {
          // Make the just-refreshed session available to downstream SSR/API auth.
          request.cookies.set(name, value);
          response.cookies.set({ name, value, ...options });
        },
        remove(name: string, options: CookieOptions) {
          request.cookies.delete(name);
          response.cookies.set({ name, value: '', ...options });
        },
      },
    },
  );
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const packagingHost = isPackagingAcademyHost(request);
  const host = packagingHost ? PACKAGING_ACADEMY_HOST : primaryHost(request);
  const nonce = createNonce();
  const requestHeaders = createRequestHeaders(request, nonce);

  if (pathname === '/academy' && packagingHost) {
    const response = NextResponse.rewrite(new URL(PACKAGING_ACADEMY_PATH, request.url), { request: { headers: requestHeaders } });
    response.headers.set('X-Setu-Academy', 'packaging');
    return applyPackagingAcademyHeaders(applyAcademyCanonical(response, PACKAGING_ACADEMY_HOST, pathname));
  }

  if (pathname === '/packaging-academy') {
    const response = NextResponse.rewrite(new URL(PACKAGING_ACADEMY_PATH, request.url), { request: { headers: requestHeaders } });
    response.headers.set('X-Setu-Academy', 'packaging');
    return applyPackagingAcademyHeaders(applyAcademyCanonical(response, PACKAGING_ACADEMY_HOST, pathname));
  }

  if (pathname === '/academy' || pathname === '/core-academy') {
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    response.headers.set('X-Setu-Academy', 'core');
    return applySecurityHeaders(applyAcademyCanonical(response, host, pathname), nonce);
  }

  if (pathname === '/development' || pathname.startsWith('/development/')) {
    return applySecurityHeaders(NextResponse.redirect(new URL('/', request.url)), nonce);
  }

  if (pathname === '/trail') return applySecurityHeaders(NextResponse.redirect(new URL('/trial', request.url)), nonce);

  const workspaceDestination = workspaceRedirects[pathname];
  if (workspaceDestination) return applySecurityHeaders(NextResponse.redirect(new URL(workspaceDestination, request.url)), nonce);

  if (!isPublicPath(pathname) && !isProtectedApiPath(pathname) && isRouterPrefetch(request)) {
    return applySecurityHeaders(new NextResponse(null, { status: 204 }), nonce);
  }

  if (!hasSupabaseMiddlewareEnv()) {
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    return applySecurityHeaders(applyAcademyCanonical(response, host, pathname), nonce);
  }

  let response = NextResponse.next({ request: { headers: requestHeaders } });
  // Keep the original cookie names available for expired-session cleanup.
  const authRequest = new NextRequest(request.url, { headers: requestHeaders });
  const supabase = createMiddlewareClient(authRequest, response);
  let authUser = null;
  let authError: unknown = null;

  try {
    const authResult = await supabase.auth.getUser();
    authUser = authResult.data.user;
    authError = authResult.error;
  } catch (caught) {
    authError = caught;
  }

  // NextResponse.next snapshots its request-header overrides at creation.
  // Rebuild only when auth changed cookies; preserve all Set-Cookie options.
  const refreshedCookies = response.cookies.getAll();
  if (refreshedCookies.length > 0) {
    const updatedCookieHeader = authRequest.headers.get('cookie');
    if (updatedCookieHeader) requestHeaders.set('cookie', updatedCookieHeader);
    else requestHeaders.delete('cookie');
    response = NextResponse.next({ request: { headers: requestHeaders } });
    refreshedCookies.forEach((cookie) => response.cookies.set(cookie));
  }

  const isPendingPasswordReset = request.cookies.get(PASSWORD_RESET_PENDING_COOKIE)?.value === '1';

  if (isMissingRefreshTokenError(authError)) {
    if (isPublicPath(pathname)) {
      return applySecurityHeaders(
        applyAcademyCanonical(clearSupabaseAuthCookies(request, response), host, pathname),
        nonce,
      );
    }

    if (isProtectedApiPath(pathname)) {
      const unauthorized = NextResponse.json(
        { ok: false, error: 'Authentication required.', code: 'session_expired' },
        { status: 401 },
      );
      return applySecurityHeaders(clearSupabaseAuthCookies(request, unauthorized), nonce);
    }

    return applySecurityHeaders(
      clearSupabaseAuthCookies(request, NextResponse.redirect(loginRedirect(request, 'session_expired'))),
      nonce,
    );
  }

  if (isPendingPasswordReset && authUser && pathname !== '/reset-password' && !pathname.startsWith('/auth/') && pathname !== '/api/auth/reset-password/complete') {
    return applySecurityHeaders(NextResponse.redirect(resetPasswordRedirect(request)), nonce);
  }

  if (isPublicPath(pathname)) {
    return applySecurityHeaders(applyAcademyCanonical(response, host, pathname), nonce);
  }

  if (authError || !authUser) {
    if (isProtectedApiPath(pathname)) {
      return applySecurityHeaders(NextResponse.json({ ok: false, error: 'Authentication required.' }, { status: 401 }), nonce);
    }
    return applySecurityHeaders(NextResponse.redirect(loginRedirect(request)), nonce);
  }

  if (pathname === SETU_GURU_RESEARCH_PATH) {
    const quota = checkResearchRateLimit(request);
    if (!quota.allowed) {
      return applySecurityHeaders(
        NextResponse.json({ ok: false, error: 'Setu Guru live research rate limit exceeded.', message: 'Please wait for the rate-limit window to reset before asking another live research question.' }, { status: 429, headers: rateLimitHeaders(quota.limit, quota.remaining, quota.resetAt) }),
        nonce,
      );
    }
    applyRateLimitHeaders(response, quota.limit, quota.remaining, quota.resetAt);
  }

  return applySecurityHeaders(response, nonce, permitsAuthenticatedMobileMedia(pathname));
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.png|apple-touch-icon.png|og-image.png|logos/|marketing/).*)'],
};
