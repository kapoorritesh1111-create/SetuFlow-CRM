'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { FaIcon } from '@/components/ui/fa-icon';
import { ContactRound, Settings } from 'lucide-react';
import { MobileTabBar } from '@/components/shell/MobileTabBar';
import { DesktopRedirect } from '@/components/shell/DesktopRedirect';
import { OfflineIndicator } from '@/components/shell/OfflineIndicator';
import { getRouteMeta } from '@/components/shell/route-meta';
import { cn, getInitials } from '@/lib/utils';
import { MobileShell } from '@/features/mobile/components/mobile-shell';
import { SetuGuruWidget } from '@/features/setu-guru/setu-guru-widget';
import { openQuickLeadDrawer } from '@/features/leads/lib/quick-lead-channel';
import { UnifiedCreateMenu, ShellSearch } from '@/components/layout/unified-create-menu';
import { InAppNotificationCenter } from '@/components/notifications/in-app-notification-center';
import { CrmPushRegistrar } from '@/components/notifications/crm-push-registrar';
import { PRODUCT_ROUTES } from '@/lib/product-contract';
import { UserAvatar } from '@/components/ui/user-avatar';
import { getPrimaryWorkspaceRole, getWorkspaceRoleDisplayName, normalizeWorkspaceRoles } from '@/lib/workspace/roles';
import { getEnabledModuleSet, getModuleForNavHref, type ModuleKey, type OrgModuleGrant } from '@/lib/modules/module-grants';
import type { Database } from '@/types/database';
import type { MyCardSettingsInput } from '@/lib/contact-exchange/my-card-settings-shared';

type Profile = Database['public']['Tables']['profiles']['Row'] | null;
type Organization = Database['public']['Tables']['organizations']['Row'] | null;
type Membership = Database['public']['Tables']['organization_members']['Row'] | null;
type WorkspaceScope = 'all' | 'buyers' | 'suppliers';
type DesktopSidebarMode = 'collapsed' | 'expanded' | 'hidden';
type AppShellProps = { children: ReactNode; profile: Profile; organization: Organization; membership: Membership; currentRoles?: string[]; cardSettings?: MyCardSettingsInput | null; cardShareSlug?: string | null; organizationId?: string; userId?: string; packagingEnabled?: boolean };
type DesktopNavItem = { href: string; label: string; expandedLabel: string; icon: string };
type DesktopNavGroup = { title: string; items: DesktopNavItem[] };
type GrantsResponse = { grants?: OrgModuleGrant[]; enabledModules?: ModuleKey[] };

const GLOBAL_SCOPE_KEY = 'setuflow-global-workspace-scope';
const DESKTOP_SIDEBAR_KEY = 'setuflow-desktop-sidebar-mode';
const MODE_AWARE_PREFIXES = ['/dashboard', '/leads', '/pipeline', '/quotes', '/orders', '/compliance'];
const FALLBACK_LOGO = '/logos/setu-flow-logo.svg';
const SAFE_WORKSPACE_LOGO = '/api/workspace/logo';

function normalizeScope(value?: string | null): WorkspaceScope { if (value === 'buyer' || value === 'buyers') return 'buyers'; if (value === 'supplier' || value === 'suppliers') return 'suppliers'; return 'all'; }
function normalizeSidebarMode(value?: string | null): DesktopSidebarMode { if (value === 'expanded' || value === 'hidden') return value; return 'collapsed'; }
function isModeAwarePath(pathname: string) { return MODE_AWARE_PREFIXES.some((route) => pathname === route || pathname.startsWith(`${route}/`)); }
function withScopeHref(href: string, scope: WorkspaceScope) { if (scope === 'all') return href; const [path, query = ''] = href.split('?'); if (!isModeAwarePath(path)) return href; const params = new URLSearchParams(query); params.set('mode', scope); return `${path}?${params.toString()}`; }
function addShareSafeAssetParam(params: URLSearchParams, key: string, value?: string | null) { const trimmed = String(value ?? '').trim(); if (!trimmed || /^data:/i.test(trimmed) || /^blob:/i.test(trimmed) || trimmed.length > 500) return; if (!/^https?:\/\//i.test(trimmed) && !trimmed.startsWith('/')) return; params.set(key, trimmed); }
function getOrgLogoUrl(organization: Organization) { return (organization as any)?.logo_url ? SAFE_WORKSPACE_LOGO : FALLBACK_LOGO; }
function getOrgBrandColor(organization: Organization, key: 'brand_primary_color' | 'brand_secondary_color' | 'brand_accent_color', fallback: string) { const text = String((organization as any)?.[key] ?? '').trim().toUpperCase(); return text.startsWith('#') && text.length === 7 ? text : fallback; }
function shareLinkFor(profile: Profile, organization: Organization, cardSettings?: MyCardSettingsInput | null, cardShareSlug?: string | null, roleLabel = 'Member') { if (cardShareSlug) return `/card?share=${encodeURIComponent(cardShareSlug)}`; const params = new URLSearchParams(); params.set('name', profile?.full_name ?? profile?.username ?? 'SETU Flow user'); if (profile?.email) params.set('email', profile.email); addShareSafeAssetParam(params, 'avatar', profile?.avatar_url); params.set('org', organization?.name ?? 'SETU Flow'); params.set('role', roleLabel); if (cardSettings?.primaryPhone) params.set('phone', cardSettings.primaryPhone); if (cardSettings?.secondaryPhone) params.set('phone2', cardSettings.secondaryPhone); if (cardSettings?.website) params.set('web', cardSettings.website); if (cardSettings?.address) params.set('addr', cardSettings.address); return `/card?${params.toString()}`; }
function downloadVcfHrefFor(profile: Profile, organization: Organization, cardSettings?: MyCardSettingsInput | null, cardShareSlug?: string | null, roleLabel = 'Member') { if (cardShareSlug) return `/api/public/card-vcf?share=${encodeURIComponent(cardShareSlug)}`; const params = new URLSearchParams(); params.set('name', profile?.full_name ?? profile?.username ?? 'SETU Flow user'); if (profile?.email) params.set('email', profile.email); addShareSafeAssetParam(params, 'avatar', profile?.avatar_url); params.set('org', organization?.name ?? 'SETU Flow'); params.set('role', roleLabel); if (cardSettings?.primaryPhone) params.set('phone', cardSettings.primaryPhone); if (cardSettings?.secondaryPhone) params.set('phone2', cardSettings.secondaryPhone); if (cardSettings?.website) params.set('web', cardSettings.website); if (cardSettings?.address) params.set('addr', cardSettings.address); return `/api/public/card-vcf?${params.toString()}`; }

function GlobalWorkspaceFilter({ scope, onScopeChange, accentColor, supplierEnabled }: { scope: WorkspaceScope; onScopeChange: (scope: WorkspaceScope) => void; accentColor: string; supplierEnabled: boolean }) {
  const items: Array<{ value: WorkspaceScope; label: string }> = [
    { value: 'all', label: 'All' },
    { value: 'buyers', label: 'Buyer' },
    ...(supplierEnabled ? [{ value: 'suppliers' as const, label: 'Supplier' }] : []),
  ];
  return <div className="hidden items-center rounded-card bg-slate-100 p-1 md:flex" aria-label="Global workspace filter">{items.map((item) => <button key={item.value} type="button" onClick={() => onScopeChange(item.value)} style={scope === item.value ? { backgroundColor: accentColor } : undefined} className={cn('h-9 min-w-[4.5rem] rounded-ctl px-3 text-xs font-black transition', scope === item.value ? 'text-white shadow-[0_8px_18px_rgba(12,127,255,0.25)]' : 'text-slate-600 hover:bg-white')}>{item.label}</button>)}</div>;
}

function DesktopLogo({ organizationName, logoUrl, expanded }: { organizationName?: string | null; logoUrl?: string | null; expanded: boolean }) { const imageUrl = logoUrl || FALLBACK_LOGO; return <Link href="/dashboard" aria-label="Go to dashboard" title="Go to dashboard" className={cn('flex items-center gap-3 rounded-2xl p-2 text-white transition hover:bg-white/8', expanded ? 'justify-start' : 'justify-center')}><span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-card bg-white ring-1 ring-white/20 shadow-sm"><img src={imageUrl} alt={organizationName ? `${organizationName} logo` : 'Workspace logo'} className="h-full w-full object-contain p-1.5" /></span>{expanded ? <span className="min-w-0"><span className="block text-[10px] font-black uppercase tracking-[0.18em] text-white/55">Workspace</span><span className="block truncate text-xs font-black text-white">{organizationName ?? 'Dashboard'}</span></span> : null}</Link>; }

function DesktopNav({ pathname, scope, mode, canAccessAdmin, enabledModules, packagingEnabled = false }: { pathname: string; scope: WorkspaceScope; mode: Exclude<DesktopSidebarMode, 'hidden'>; canAccessAdmin: boolean; enabledModules: ReadonlySet<ModuleKey>; packagingEnabled?: boolean }) {
  const expanded = mode === 'expanded';
  const groups: DesktopNavGroup[] = [
    { title: 'Command', items: [{ href: PRODUCT_ROUTES.app.dashboard, label: 'Dash', expandedLabel: 'Dashboard', icon: 'home' }, { href: '/dashboard/analytics', label: 'Analytics', expandedLabel: 'Analytics', icon: 'line-chart' }, { href: '/reports', label: 'Reports', expandedLabel: 'Reports', icon: 'bar-chart' }] },
    { title: 'Growth', items: [{ href: PRODUCT_ROUTES.app.capture, label: 'Capture', expandedLabel: 'Capture', icon: 'qrcode' }, { href: PRODUCT_ROUTES.app.leads, label: 'Leads', expandedLabel: 'Leads', icon: 'users' }, { href: PRODUCT_ROUTES.app.pipeline, label: 'Pipeline', expandedLabel: 'Pipeline', icon: 'filter' }] },
    { title: 'Commercial', items: [{ href: PRODUCT_ROUTES.app.quotes, label: 'Quotes', expandedLabel: 'Quotes', icon: 'comments-o' }, { href: PRODUCT_ROUTES.app.integrations, label: 'Send', expandedLabel: 'Send', icon: 'paper-plane-o' }, { href: PRODUCT_ROUTES.app.orders, label: 'Orders', expandedLabel: 'Orders', icon: 'archive' }] },
    { title: 'Work', items: [{ href: PRODUCT_ROUTES.app.tasks, label: 'Tasks', expandedLabel: 'Tasks', icon: 'check-square-o' }, { href: '/mail', label: 'Mail', expandedLabel: 'Setu Mail', icon: 'mail' }, { href: '/trade-events', label: 'Events', expandedLabel: 'Events', icon: 'calendar' }, { href: '/documents', label: 'Docs', expandedLabel: 'Documents', icon: 'file-text-o' }, ...(packagingEnabled ? [{ href: '/design-queue', label: 'Design', expandedLabel: 'Design Queue', icon: 'paint-brush' }, { href: '/dispatch-board', label: 'Dispatch', expandedLabel: 'Dispatch Board', icon: 'truck' }] : [])] },
    { title: 'Setup', items: [{ href: PRODUCT_ROUTES.app.products, label: 'Catalog', expandedLabel: 'Catalog', icon: 'tags' }] },
  ].map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      const moduleDef = getModuleForNavHref(item.href);
      return !moduleDef || enabledModules.has(moduleDef.key);
    }),
  })).filter((group) => group.items.length > 0);

  return <nav className={cn("min-h-0 flex-1 px-2 pb-3 pt-3", expanded ? "overflow-y-auto" : "overflow-visible")} aria-label="Desktop workflow navigation"><div className="flex flex-col gap-4">{groups.map((group) => <div key={group.title} className="space-y-1">{expanded ? <p className="px-3 pb-1 text-[10px] font-black uppercase tracking-[0.16em] text-white/35">{group.title}</p> : null}{group.items.map((item) => { const active = pathname === item.href || pathname.startsWith(`${item.href}/`); return <Link key={item.href} href={withScopeHref(item.href, scope)} title={item.expandedLabel} className={cn('group relative flex items-center rounded-2xl font-bold transition hover:z-50 focus-within:z-50', expanded ? 'gap-3 px-3 py-2.5 text-sm' : 'justify-center px-2 py-3 text-base', active ? 'bg-white/12 text-white shadow-[inset_3px_0_0_rgba(255,255,255,0.6)]' : 'text-white/58 hover:bg-white/8 hover:text-white')}><FaIcon icon={item.icon} fixedWidth />{expanded ? <span className="truncate">{item.expandedLabel}</span> : <><span className="sr-only">{item.expandedLabel}</span><span aria-hidden="true" className="pointer-events-none absolute left-[66px] z-[80] hidden whitespace-nowrap rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white shadow-xl group-hover:block group-focus-visible:block">{item.expandedLabel}</span></>}</Link>; })}</div>)}</div></nav>;
}

function DesktopSidebar({ organizationName, logoUrl, pathname, scope, mode, canAccessAdmin, enabledModules, packagingEnabled = false, onModeChange, primaryColor, secondaryColor }: { organizationName?: string | null; logoUrl?: string | null; pathname: string; scope: WorkspaceScope; mode: DesktopSidebarMode; canAccessAdmin: boolean; enabledModules: ReadonlySet<ModuleKey>; packagingEnabled?: boolean; onModeChange: (mode: DesktopSidebarMode) => void; primaryColor: string; secondaryColor: string }) { const sidebarStyle = { background: `linear-gradient(180deg, ${secondaryColor} 0%, ${primaryColor} 100%)` }; if (mode === 'hidden') return <aside style={sidebarStyle} className="sticky top-0 z-40 hidden h-screen w-16 shrink-0 flex-col px-2 py-5 text-white md:flex"><div className="shrink-0 space-y-3"><DesktopLogo organizationName={organizationName} logoUrl={logoUrl} expanded={false} /><button type="button" onClick={() => onModeChange('collapsed')} className="flex h-10 w-full items-center justify-center rounded-2xl bg-white/8 text-white transition hover:bg-white/14" aria-label="Show desktop navigation" title="Show navigation"><FaIcon icon="bars" fixedWidth /></button></div></aside>; const expanded = mode === 'expanded'; return <aside style={sidebarStyle} className={cn('sticky top-0 z-40 hidden h-screen shrink-0 flex-col px-2 py-5 text-white transition-[width] duration-200 md:flex', expanded ? 'w-[216px]' : 'w-[72px]')}><div className="shrink-0 border-b border-white/10 pb-3"><div className={cn('flex items-center gap-2', expanded ? 'justify-between' : 'justify-center')}><DesktopLogo organizationName={organizationName} logoUrl={logoUrl} expanded={expanded} />{expanded ? <div className="flex shrink-0 items-center gap-2"><button type="button" onClick={() => onModeChange('collapsed')} className="flex h-9 w-9 items-center justify-center rounded-2xl bg-white/8 text-white transition hover:bg-white/14" aria-label="Collapse navigation" title="Collapse navigation"><FaIcon icon="angle-left" fixedWidth /></button><button type="button" onClick={() => onModeChange('hidden')} className="flex h-9 w-9 items-center justify-center rounded-2xl bg-white/8 text-white transition hover:bg-white/14" aria-label="Hide navigation" title="Hide navigation"><FaIcon icon="times" fixedWidth /></button></div> : null}</div>{!expanded ? <button type="button" onClick={() => onModeChange('expanded')} className="mt-2 flex h-9 w-full items-center justify-center rounded-2xl bg-white/8 text-white transition hover:bg-white/14" aria-label="Expand navigation" title="Expand navigation"><FaIcon icon="angle-right" fixedWidth /></button> : null}</div><DesktopNav pathname={pathname} scope={scope} mode={expanded ? 'expanded' : 'collapsed'} canAccessAdmin={canAccessAdmin} enabledModules={enabledModules} packagingEnabled={packagingEnabled} /></aside>; }
function DesktopUserMenu({ profileName, profileEmail, avatarUrl, onOpenMenu }: { profileName: string; profileEmail: string; avatarUrl?: string | null; onOpenMenu: () => void }) { return <button type="button" data-shell-profile-trigger data-profile-name={profileName} data-profile-email={profileEmail} aria-label="Open profile options" onClick={onOpenMenu} className="flex h-11 items-center gap-3 rounded-card border border-slate-200 bg-white px-2.5 text-left shadow-sm"><UserAvatar name={profileName} email={profileEmail} avatarUrl={avatarUrl} size="sm" /><span className="hidden min-w-0 lg:block"><span className="block max-w-[10rem] truncate text-xs font-black text-slate-900">{profileName}</span><span className="block max-w-[10rem] truncate text-[11px] text-slate-500">{profileEmail}</span></span></button>; }

export function AppShell({ children, profile, organization, membership, currentRoles = [], cardSettings, cardShareSlug, organizationId, userId, packagingEnabled = false }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const routeMeta = getRouteMeta(pathname);
  const normalizedRoles = useMemo(() => normalizeWorkspaceRoles(currentRoles), [currentRoles]);
  const currentRole = useMemo(() => getPrimaryWorkspaceRole(normalizedRoles) ?? 'member', [normalizedRoles]);
  const roleLabel = getWorkspaceRoleDisplayName(currentRole);
  const profileName = profile?.full_name ?? profile?.username ?? 'SETU Flow user';
  const profileEmail = profile?.email ?? 'Signed in via Supabase';
  const canAccessAdmin = normalizedRoles.includes('owner') || normalizedRoles.includes('admin');
  const organizationLogoUrl = getOrgLogoUrl(organization);
  const primaryColor = getOrgBrandColor(organization, 'brand_primary_color', '#0B2E4A');
  const secondaryColor = getOrgBrandColor(organization, 'brand_secondary_color', '#061C2E');
  const accentColor = getOrgBrandColor(organization, 'brand_accent_color', '#0C7FFF');
  const [globalScope, setGlobalScope] = useState<WorkspaceScope>(() => normalizeScope(searchParams.get('mode')));
  const [desktopSidebarMode, setDesktopSidebarMode] = useState<DesktopSidebarMode>('collapsed');
  const [notificationResetKey, setNotificationResetKey] = useState(0);
  const [moduleGrants, setModuleGrants] = useState<OrgModuleGrant[] | null>(null);
  const enabledModules = useMemo<ReadonlySet<ModuleKey>>(() => moduleGrants === null ? new Set<ModuleKey>() : getEnabledModuleSet(moduleGrants), [moduleGrants]);
  const supplierEnabled = enabledModules.has('supplier_procurement');
  const shareHref = useMemo(() => shareLinkFor(profile, organization, cardSettings, cardShareSlug, roleLabel), [cardSettings, cardShareSlug, organization, profile, roleLabel]);
  const downloadVcfHref = useMemo(() => downloadVcfHrefFor(profile, organization, cardSettings, cardShareSlug, roleLabel), [cardSettings, cardShareSlug, organization, profile, roleLabel]);
  const signedInForMobile = useMemo(() => ({ userId, name: profileName, initials: getInitials(profileName), email: profile?.email, organizationName: organization?.name ?? 'SETU Flow', roleLabel, primaryPhone: cardSettings?.primaryPhone ?? null, secondaryPhone: cardSettings?.secondaryPhone ?? null, website: cardSettings?.website ?? null, address: cardSettings?.address ?? null, avatarUrl: profile?.avatar_url ?? organizationLogoUrl ?? null, shareHref, downloadVcfHref }), [cardSettings?.address, cardSettings?.primaryPhone, cardSettings?.secondaryPhone, cardSettings?.website, downloadVcfHref, organization?.name, organizationLogoUrl, profile?.avatar_url, profile?.email, profileName, roleLabel, shareHref, userId]);
  const canonicalMobileRoutes = ['/dashboard', '/leads', '/quotes', '/orders', '/tasks'];
  const shouldUseCanonicalMobileShell = canonicalMobileRoutes.some((route) => pathname === route || pathname.startsWith(`${route}/`));
  const desktopOnlyRoutes = ['/pipeline', '/products', '/admin', '/approval-send', '/reports'];
  const isDesktopOnlyRoute = desktopOnlyRoutes.some((route) => pathname === route || pathname.startsWith(`${route}/`));
  const isAdminFullBleed = pathname === '/admin' || pathname.startsWith('/admin/');

  useEffect(() => {
    let active = true;
    fetch('/api/modules/grants', { cache: 'no-store' })
      .then((response) => response.json() as Promise<GrantsResponse>)
      .then((payload) => {
        if (!active) return;
        if (payload.grants?.length) setModuleGrants(payload.grants);
        else if (payload.enabledModules?.length) setModuleGrants(payload.enabledModules.map((moduleKey) => ({ module_key: moduleKey, enabled: true })));
        else setModuleGrants([]);
      })
      .catch(() => { if (active) setModuleGrants([]); });
    return () => { active = false; };
  }, [organizationId]);

  useEffect(() => { setDesktopSidebarMode(normalizeSidebarMode(window.localStorage.getItem(DESKTOP_SIDEBAR_KEY))); }, []);
  useEffect(() => { setNotificationResetKey((current) => current + 1); }, [pathname]);
  useEffect(() => {
    if (!isModeAwarePath(pathname)) return;
    const requestedScope = normalizeScope(searchParams.get('mode'));
    const allowedScope = requestedScope === 'suppliers' && moduleGrants !== null && !supplierEnabled ? 'all' : requestedScope;
    window.localStorage.setItem(GLOBAL_SCOPE_KEY, allowedScope);
    setGlobalScope(allowedScope);
    if (allowedScope !== requestedScope) {
      const params = new URLSearchParams(searchParams.toString());
      params.delete('mode');
      const query = params.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    }
  }, [moduleGrants, pathname, router, searchParams, supplierEnabled]);

  function changeGlobalScope(nextScope: WorkspaceScope) {
    const allowedScope = nextScope === 'suppliers' && !supplierEnabled ? 'all' : nextScope;
    window.localStorage.setItem(GLOBAL_SCOPE_KEY, allowedScope);
    setGlobalScope(allowedScope);
    if (!isModeAwarePath(pathname)) return;
    const params = new URLSearchParams(searchParams.toString());
    if (allowedScope === 'all') params.delete('mode'); else params.set('mode', allowedScope);
    const query = params.toString();
    router.push(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }
  function changeDesktopSidebarMode(nextMode: DesktopSidebarMode) { window.localStorage.setItem(DESKTOP_SIDEBAR_KEY, nextMode); setDesktopSidebarMode(nextMode); }
  function closeNotificationCard() { setNotificationResetKey((current) => current + 1); }

  const desktopSidebar = <DesktopSidebar organizationName={organization?.name} logoUrl={organizationLogoUrl} pathname={pathname} scope={globalScope} mode={desktopSidebarMode} canAccessAdmin={canAccessAdmin} enabledModules={enabledModules} packagingEnabled={packagingEnabled} onModeChange={changeDesktopSidebarMode} primaryColor={primaryColor} secondaryColor={secondaryColor} />;

  return <>{isAdminFullBleed ? <div className="min-h-screen bg-surface-2"><a href="#app-content" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[70] focus:rounded-xl focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold text-slate-900">Skip to content</a><div className="flex min-h-screen">{desktopSidebar}<main id="app-content" className="min-w-0 flex-1"><DesktopRedirect /><div className="hidden md:block">{children}</div></main></div><div className="md:hidden"><MobileTabBar /></div></div> : <>{shouldUseCanonicalMobileShell ? <div className="md:hidden"><MobileShell signedIn={signedInForMobile} organizationId={organization?.id ?? ''} canonical>{children}</MobileShell></div> : null}<div className={cn('min-h-screen bg-surface-app md:bg-[radial-gradient(circle_at_top_left,rgba(12,127,255,0.12),transparent_22%),linear-gradient(180deg,#f8fafc_0%,#eef4ff_48%,#f8fafc_100%)]', shouldUseCanonicalMobileShell ? 'hidden md:block' : undefined)}><a href="#app-content" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[70] focus:rounded-xl focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold text-slate-900">Skip to content</a><div className="flex min-h-screen">{desktopSidebar}<main id="app-content" className="min-w-0 flex-1"><header className="sticky top-0 z-30 hidden border-b border-slate-200/70 bg-white/95 px-4 py-2.5 backdrop-blur-xl md:block">
<div className="flex min-w-0 items-center gap-3">
  <div className="min-w-0 shrink-0"><h1 className="truncate text-lg font-black text-slate-950">{routeMeta.title === 'Follow-up' ? 'Leads' : routeMeta.title}</h1></div>
  <ShellSearch scope={pathname.startsWith('/quotes')?'quotes':pathname.startsWith('/leads')?'leads':'global'} />
  <div data-setu-header-actions className="ml-auto flex min-w-0 shrink-0 items-center gap-2">
    <span data-setu-growth-anchor aria-hidden="true" className="hidden" /><div className="hidden 2xl:block"><GlobalWorkspaceFilter scope={globalScope} onScopeChange={changeGlobalScope} accentColor={accentColor} supplierEnabled={supplierEnabled} /></div>
    
    <UnifiedCreateMenu quickLead={()=>{if(pathname.startsWith('/leads'))openQuickLeadDrawer();else router.push(withScopeHref(`${PRODUCT_ROUTES.app.leads}?quickLead=1`,globalScope));}} scopeHref={withScopeHref(`${PRODUCT_ROUTES.app.leads}?quickLead=1`,globalScope)} canCreateQuote={enabledModules.has('full_crm')} vcardHref={shareHref} />
    <a href={shareHref} title="Share vCard" aria-label="Share vCard" className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 transition hover:bg-blue-50 hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"><ContactRound size={20} strokeWidth={1.8} aria-hidden="true" /></a>
    <OfflineIndicator />
    {organizationId && userId ? <InAppNotificationCenter key={`${organizationId}-${userId}-${pathname}-${notificationResetKey}`} organizationId={organizationId} userId={userId} variant="inline" /> : null}
    {canAccessAdmin ? <Link href="/admin" title="Administration" aria-label="Administration" className="group inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 transition hover:bg-blue-50 hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500" ><Settings size={20} strokeWidth={1.8} aria-hidden="true" /></Link> : null}
    <DesktopUserMenu profileName={profileName} profileEmail={profileEmail} avatarUrl={profile?.avatar_url} onOpenMenu={closeNotificationCard} />
  </div>
</div></header><div className="px-4 py-5 pb-[calc(80px+env(safe-area-inset-bottom))] sm:px-6 md:px-7 md:pb-8 xl:px-8">{isDesktopOnlyRoute ? <DesktopRedirect /> : null}<div className={isDesktopOnlyRoute ? 'hidden md:block' : undefined}>{children}</div></div></main></div><Link href={withScopeHref(`${PRODUCT_ROUTES.app.leads}?quickLead=1`, globalScope)} aria-label="Quick Lead" style={{ background: `linear-gradient(135deg, ${accentColor} 0%, ${primaryColor} 150%)` }} className="fixed bottom-[calc(84px+env(safe-area-inset-bottom))] right-4 z-[300] flex h-[54px] w-[54px] items-center justify-center rounded-2xl text-3xl font-black text-white shadow-[0_6px_22px_rgba(12,127,255,0.5)] ring-2 ring-white/80 md:hidden">+</Link><MobileTabBar /></div></> }{organizationId && userId ? <CrmPushRegistrar organizationId={organizationId} userId={userId} /> : null}<SetuGuruWidget pathname={pathname} routeTitle={routeMeta.title} organizationName={organization?.name} roleLabel={roleLabel} /></>;
}
