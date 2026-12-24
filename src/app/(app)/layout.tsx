import { getDriveAccess } from '@/lib/workspace/drive/access.server';
import { canShowOwnerMeetings } from '@/lib/workspace/transcript/owner-session';
import { getMailOnlyHost, mailOnlyReturnTo } from '@/lib/mail/mail-only-host';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { isSetuChatDiscountApprovalsEnabled } from '@/features/setu-chat/discount-approval-contract';
import { canAccessStarkSetuChat, canUseStarkChatProductionPilot, isSetuChatCoreEnabled } from '@/features/setu-chat/pilot';
import { AuthenticatedShellRouter } from '@/components/layout/authenticated-shell-router';
import { LeadCoverageRecoveryBoundary } from '@/components/shell/LeadCoverageRecoveryBoundary';
import { ModuleAccessGuard } from '@/components/shell/ModuleAccessGuard';
import { requireOrganizationModule } from '@/lib/modules/require-organization-module';
import { DocumentsUiPolish } from '@/components/shell/DocumentsUiPolish';
import { S47FinalUiPolish } from '@/components/shell/s47-final-ui-polish';
import { SupportModeBadge } from '@/components/shell/support-mode-badge';
import { StateMessage } from '@/components/ui/state-message';
import { SetuGuruFeedbackBridge } from '@/features/setu-guru/setu-guru-feedback-bridge';
import { GlobalGrowthCenterEntry } from '@/features/setu-guru/global-growth-center-entry';
import { ProductPricingDeepLinkDrawer } from '@/features/products/components/product-pricing-deep-link-drawer';
import { GlobalCallTracker } from '@/features/leads/components/global-call-tracker';
import { TrialWorkspaceBanner } from '@/features/trial/trial-workspace-banner';
import { TrialTourProvider } from '@/features/trial/tour-provider';
import { getTrialCapability } from '@/lib/trial/capability';
import { getOrganizationVerticals } from '@/lib/verticals/capability';
import { hasSupabaseEnv } from '@/lib/env';
import { getWorkspaceRenderAccess } from '@/lib/workspace/render-access';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { getMyCardSettingsForUser } from '@/lib/contact-exchange/my-card-settings';
import { EMPTY_CARD_SETTINGS, toCardSettingsInput } from '@/lib/contact-exchange/my-card-settings-shared';

import { unstable_noStore as noStore } from 'next/cache';

export const dynamic = 'force-dynamic';

import type { ReactNode } from 'react';

const STARK_PACKMATE_ORG_ID = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const STARK_PACKMATE_SLUG = 'starkpackmate';

function safeHex(value: unknown, fallback: string) {
  const text = String(value ?? '').trim().toUpperCase();
  return /^#[0-9A-F]{6}$/.test(text) ? text : fallback;
}

function safeReturnPath(value: string | null) {
  const path = String(value ?? '').trim();
  if (!path.startsWith('/') || path.startsWith('//')) return '/dashboard';
  if (path === '/client-login' || path.startsWith('/client-login?')) return '/dashboard';
  return path;
}

export default async function AuthenticatedLayout({ children }: { children: ReactNode }) {
  noStore();

  const workspace = await getWorkspaceRenderAccess();
  const requestHeaders = headers();
  const mailOnly = Boolean(getMailOnlyHost(requestHeaders.get('host')));

  if (workspace.missingEnv && !hasSupabaseEnv) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6">
        <div className="max-w-xl rounded-3xl border border-amber-200 bg-white p-8 shadow-soft">
          <p className="text-sm font-semibold uppercase tracking-[0.16em] text-amber-700">Configuration required</p>
          <h1 className="mt-3 text-2xl font-semibold text-slate-900">SETU Flow needs Supabase environment values</h1>
          <p className="mt-3 text-sm text-slate-600">
            Add <code>NEXT_PUBLIC_SUPABASE_URL</code> and <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> in <code>.env.local</code> or Vercel project settings.
          </p>
        </div>
      </div>
    );
  }

  if (workspace.user?.app_metadata?.force_password_change === true) {
    redirect(mailOnly ? '/reset-password?next=/mail' : '/reset-password?next=/login');
  }

  if (!workspace.user) {
    const returnTo = mailOnly ? mailOnlyReturnTo(requestHeaders.get('x-setu-mail-return-path')) : safeReturnPath(requestHeaders.get('x-setu-return-to'));
    redirect(`/client-login?reason=session_expired&next=${encodeURIComponent(returnTo)}`);
  }

  if (!workspace.membership || !workspace.organization) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6">
        <div className="w-full max-w-2xl">
          <StateMessage
            title="No active organization access"
            description="This account is signed in, but there is no active organization membership to load. Ask an owner or admin to restore access, or sign out and use an account with workspace membership."
            tone="warning"
          />
        </div>
      </div>
    );
  }

  // Both helpers fail closed before reading storage unless an exact host is enabled.
  const authority = requestHeaders.get('host');
  const driveEnabled = Boolean(await getDriveAccess(authority)) || await canShowOwnerMeetings(authority, workspace);

  if (mailOnly) {
    // The Mail-only host intentionally blocks the CRM module-grants API.
    // Authorize the active tenant on the server instead of letting the client
    // interpret that blocked API response as a missing subscription.
    await requireOrganizationModule(workspace.organization.id, 'setu_mail');
    return (
      <AuthenticatedShellRouter mailOnly driveEnabled={driveEnabled}
        profile={workspace.profile} organization={workspace.organization}
        membership={workspace.membership} currentRoles={workspace.currentRoles}
        cardSettings={EMPTY_CARD_SETTINGS} organizationId={workspace.organization.id}
        userId={workspace.user.id} packagingEnabled={false}
      >
        {children}
      </AuthenticatedShellRouter>
    );
  }

  const supabase = await createClient();
  const admin = createAdminSupabaseClient();
  const [{ data: brandSettings }, supportResult] = await Promise.all([
    (supabase as any)
      .from('organization_brand_settings')
      .select('primary_color, secondary_color, accent_color, sidebar_theme')
      .eq('organization_id', workspace.organization.id)
      .maybeSingle(),
    admin
      ? (admin as any)
          .from('platform_support_users')
          .select('user_id, is_active')
          .eq('user_id', workspace.user.id)
          .eq('is_active', true)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const isPlatformSupport = Boolean((supportResult as any)?.data?.user_id);
  const isStarkPackmate = workspace.organization.id === STARK_PACKMATE_ORG_ID || String(workspace.organization.slug ?? '').toLowerCase() === STARK_PACKMATE_SLUG;

  const myCardSettingsRow = await getMyCardSettingsForUser(workspace.user.id);
  const myCardSettings = toCardSettingsInput(myCardSettingsRow, EMPTY_CARD_SETTINGS);

  const { capability: trialCapability } = await getTrialCapability(workspace.organization.id);
  const guidedTourEnabled = Boolean(trialCapability?.is_trial && trialCapability.guided_mode_enabled);
  const verticals = await getOrganizationVerticals(workspace.organization.id, supabase);
  const safeOrganization = {
    ...workspace.organization,
    logo_url: workspace.organization.logo_url ? '/api/workspace/logo' : null,
    logo_storage_path: null,
    brand_primary_color: safeHex((brandSettings as any)?.primary_color, '#0B2E4A'),
    brand_secondary_color: safeHex((brandSettings as any)?.secondary_color, '#061C2E'),
    brand_accent_color: safeHex((brandSettings as any)?.accent_color, '#0C7FFF'),
    brand_sidebar_theme: String((brandSettings as any)?.sidebar_theme ?? 'setu-premium-navy'),
  } as typeof workspace.organization;

  const inner = (
    <>
      <DocumentsUiPolish />
      <S47FinalUiPolish />
      <GlobalGrowthCenterEntry />
      <ProductPricingDeepLinkDrawer />
      <TrialWorkspaceBanner organizationId={workspace.organization.id} />
      {isPlatformSupport ? <SupportModeBadge organizationName={workspace.organization.name} /> : null}
      <SetuGuruFeedbackBridge />
      <GlobalCallTracker whatsappMode={isStarkPackmate} />
      <LeadCoverageRecoveryBoundary />
      <ModuleAccessGuard organizationId={workspace.organization.id} userId={workspace.user.id}>{children}</ModuleAccessGuard>
    </>
  );

  const chatPilot = isSetuChatCoreEnabled() &&
    canAccessStarkSetuChat(workspace.organization.id, workspace.user.id, workspace.membership);
  const chatApprovalPilot = chatPilot && canUseStarkChatProductionPilot(workspace.user.id) &&
    (workspace.membership as { is_internal_support?: boolean }).is_internal_support === false &&
    isSetuChatDiscountApprovalsEnabled();
  const shell = (
    <AuthenticatedShellRouter
      profile={workspace.profile}
      organization={safeOrganization}
      membership={workspace.membership}
      currentRoles={workspace.currentRoles}
      cardSettings={myCardSettings}
      cardShareSlug={myCardSettingsRow?.share_slug ?? null}
      organizationId={workspace.organization.id}
      userId={workspace.user.id}
      packagingEnabled={verticals.packagingEnabled}
      chatPilot={chatPilot}
      driveEnabled={driveEnabled}
      chatApprovalPilot={chatApprovalPilot}
    >
      {inner}
    </AuthenticatedShellRouter>
  );

  return guidedTourEnabled ? (
    <TrialTourProvider
      organizationId={workspace.organization.id}
      userId={workspace.user.id}
      templateKey={trialCapability?.trial_template_key ?? null}
    >
      {shell}
    </TrialTourProvider>
  ) : (
    shell
  );
}
