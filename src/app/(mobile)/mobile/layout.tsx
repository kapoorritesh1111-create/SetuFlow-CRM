import type { ReactNode } from 'react';
import { AppEntityDiscussionBridge } from '@/components/chat/app-entity-discussion-bridge';
import { notFound, redirect } from 'next/navigation';
import { MobileShell } from '@/features/mobile/components/mobile-shell';
import { isMobileAppV1Enabled } from '@/features/mobile/lib/mobile-feature-flag';
import { getInitials } from '@/lib/utils';
import { getWorkspaceAccess } from '@/lib/workspace/auth';
import { readWorkspaceModuleSnapshot } from '@/lib/modules/workspace-module-snapshot.server';
import { getMyCardSettingsForUser } from '@/lib/contact-exchange/my-card-settings';
import { getPrimaryWorkspaceRole, getWorkspaceRoleDisplayName, normalizeWorkspaceRoles } from '@/lib/workspace/roles';

export const metadata = { title: 'SETU Flow Mobile' };

export default async function MobileLayout({ children }: { children: ReactNode }) {
  if (!isMobileAppV1Enabled()) notFound();

  const workspace = await getWorkspaceAccess();
  // Never render anonymous preview pages as though they were a CRM workspace.
  if (!workspace.user) redirect('/client-login?next=%2Fmobile');
  if (!workspace.organization || !workspace.membership) redirect('/dashboard');
  const displayName = workspace.profile?.full_name ?? workspace.profile?.username ?? 'SETU Flow user';
  const normalizedRoles = normalizeWorkspaceRoles(workspace.currentRoles);
  const currentRole = getPrimaryWorkspaceRole(normalizedRoles) ?? 'member';
  const [myCard, initialPermissions] = await Promise.all([
    getMyCardSettingsForUser(workspace.user.id),
    readWorkspaceModuleSnapshot(workspace),
  ]);
  const shareSlug = myCard?.is_public && myCard?.share_slug ? encodeURIComponent(myCard.share_slug) : null;

  return (
    <MobileShell
      organizationId={workspace.organization.id}
      initialPermissions={initialPermissions}
      signedIn={{
        userId: workspace.user.id,
        name: displayName,
        initials: getInitials(displayName),
        email: workspace.profile?.email ?? workspace.user?.email ?? null,
        organizationName: workspace.organization?.name ?? 'SETU Flow',
        roleLabel: getWorkspaceRoleDisplayName(currentRole),
        avatarUrl: workspace.profile?.avatar_url ?? null,
        primaryPhone: myCard?.primary_phone ?? null,
        secondaryPhone: myCard?.secondary_phone ?? null,
        website: myCard?.website ?? null,
        address: myCard?.address ?? null,
        shareHref: shareSlug ? `/card?share=${shareSlug}` : undefined,
        downloadVcfHref: shareSlug ? `/api/public/card-vcf?share=${shareSlug}` : undefined,
      }}
    >
      {children}
      <AppEntityDiscussionBridge expectedOrganizationId={workspace.organization.id} standalone />
    </MobileShell>
  );
}
