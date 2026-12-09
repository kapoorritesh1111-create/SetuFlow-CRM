'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import type { WorkspaceModuleSnapshot } from '@/lib/modules/module-grants';
import { BrandedMobileTopBar } from './mobile-navigation';
import { MobileBottomTabs } from './mobile-bottom-tabs';
import { MobilePermissionsProvider, useMobilePermissions } from './mobile-permissions';

export type MobileSignedInIdentity = {
  name: string;
  userId?: string;
  initials?: string;
  email?: string | null;
  organizationName?: string | null;
  roleLabel?: string;
  primaryPhone?: string | null;
  secondaryPhone?: string | null;
  website?: string | null;
  address?: string | null;
  avatarUrl?: string | null;
  shareHref?: string;
  downloadVcfHref?: string;
};

// Full-width "+ Create" bar, route-aware. Replaces the old floating circular
// FAB, which had two real problems: it visually overlapped whatever content
// happened to sit at bottom-right (KPI tiles, cards), and on Home/Tasks it
// pointed at "create a lead" regardless of context, which was simply wrong
// on the Tasks screen. The bar reserves its own space above the tab bar and
// each route gets its own correct label + destination.
function createBarConfig(pathname: string): { label: string; href: string } | null {
  if (pathname === '/leads' || pathname === '/mobile/leads') return { label: '+ Create lead', href: '/leads?quickLead=1' };
  // /tasks already has its own real task form. Do not link to an unsupported quickTask query.
  // Quotes and Orders don't have a verified quick-create entry point yet —
  // omit the bar rather than guess at a destination.
  return null;
}

export function MobileShell({
  children,
  signedIn,
  canonical = false,
  organizationId,
  initialPermissions,
}: {
  children: ReactNode;
  signedIn?: MobileSignedInIdentity;
  canonical?: boolean;
  organizationId: string;
  initialPermissions?: WorkspaceModuleSnapshot | null;
}) {
  const pathname = usePathname();
  const createBar = createBarConfig(pathname);

  return (
    <MobilePermissionsProvider key={`${organizationId}:${signedIn?.userId ?? ""}`} organizationId={organizationId} userId={signedIn?.userId} initialPermissions={initialPermissions}>
    <div
      className="sfm-app min-h-screen min-w-0 overflow-x-clip bg-surface-2 text-slate-950 dark:bg-slate-950 dark:text-white"
      data-feature-flag="feature/mobile_app_v1"
      data-mobile-shell={canonical ? 'canonical' : 'standalone'}
    >
      <BrandedMobileTopBar signedIn={signedIn} canonical={canonical} organizationId={organizationId} />
      <MobileWorkspaceConnectivity />
      <main className="mx-auto w-full min-w-0 max-w-[460px] space-y-4 px-3 py-4 pb-[calc(170px+env(safe-area-inset-bottom))] sm:px-4">
        {children}
      </main>
      {createBar ? (
        <div data-mobile-create-bar className="fixed bottom-[86px] left-1/2 z-[450] w-full max-w-[460px] -translate-x-1/2 px-4 pb-3 pt-2">
          <a
            href={createBar.href}
            className="block rounded-card bg-brand-800 py-3.5 text-center text-[13.5px] font-semibold text-white shadow-[0_12px_30px_rgba(20,44,84,.35)]"
          >
            {createBar.label}
          </a>
        </div>
      ) : null}
      <MobileBottomTabs canonical={canonical} />
    </div>
    </MobilePermissionsProvider>
  );
}

function MobileWorkspaceConnectivity() {
  const { error, loaded, refresh, accessChanged } = useMobilePermissions();
  if (!loaded || !error) return null;
  return <div role="alert" className="mx-auto max-w-[460px] border-b border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
    {accessChanged ? <><strong>Workspace access has changed.</strong><a href="/mobile" className="ml-2 font-bold underline">Reload workspace</a></> : <>
      <strong>Workspace connection interrupted.</strong> Actions already shown remain subject to server permissions.
      <button type="button" onClick={refresh} className="ml-2 font-bold underline">Retry</button>
    </>}
  </div>;
}
