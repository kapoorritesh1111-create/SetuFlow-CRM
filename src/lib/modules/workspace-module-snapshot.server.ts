import 'server-only';

import { MODULE_KEYS, normalizeModuleKey, type OrgModuleGrant, type WorkspaceModuleSnapshot } from '@/lib/modules/module-grants';
import { createClient } from '@/lib/supabase/server';
import type { getWorkspaceAccess } from '@/lib/workspace/auth';
import { isVerifiedPlatformSupport } from '@/lib/workspace/platform-support';

type Workspace = Awaited<ReturnType<typeof getWorkspaceAccess>>;
type GrantResult = { data: { module_key: string; enabled: boolean }[] | null; error: { message: string } | null };
type GrantQuery = {
  eq: (column: string, value: string) => GrantQuery;
  abortSignal: (signal: AbortSignal) => PromiseLike<GrantResult>;
};
type GrantReadClient = {
  from: (table: 'org_module_grants') => { select: (columns: string) => GrantQuery };
};

/** Use the authenticated RLS client; never infer grants from the profile or role. */
export async function readWorkspaceModuleSnapshot(workspace: Workspace, deadlineMs = 2800): Promise<(WorkspaceModuleSnapshot & { isPlatformSupport: boolean }) | null> {
  if (!workspace.user || !workspace.organization || !workspace.membership) return null;
  const organizationId = workspace.organization.id;
  const userId = workspace.user.id;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function read() {
    const supabase = await createClient() as unknown as GrantReadClient;
    if (controller.signal.aborted) return null;
    const [{ data, error }, platformSupport] = await Promise.all([
      supabase.from('org_module_grants').select('module_key, enabled')
        .eq('organization_id', organizationId).abortSignal(controller.signal),
      isVerifiedPlatformSupport(userId),
    ]);
    if (error || controller.signal.aborted) return null;

    const grants = (data ?? []).flatMap((row): OrgModuleGrant[] => {
      const module_key = normalizeModuleKey(row.module_key);
      return module_key ? [{ module_key, enabled: row.enabled === true }] : [];
    });
    const effectiveGrants = platformSupport ? MODULE_KEYS.map((module_key) => ({ module_key, enabled: true })) : grants;
    return {
      organizationId,
      userId,
      grants: effectiveGrants,
      canAccessAdmin: workspace.canAccessAdmin || platformSupport,
      isPlatformSupport: platformSupport,
    };
  }

  try {
    return await Promise.race([
      new Promise<null>(resolve => {
        timer = setTimeout(() => { resolve(null); controller.abort(); }, deadlineMs);
      }),
      read(),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
