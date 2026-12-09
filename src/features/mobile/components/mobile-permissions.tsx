'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getEnabledModuleSet, normalizeModuleKey, type ModuleKey, type OrgModuleGrant, type WorkspaceModuleSnapshot } from '@/lib/modules/module-grants';

type MobilePermissionState = {
  organizationId: string;
  grants: OrgModuleGrant[];
  enabled: ReadonlySet<ModuleKey>;
  canAccessAdmin: boolean;
  loaded: boolean;
  error: boolean;
  accessChanged: boolean;
  refresh: () => void;
};

type GrantsPayload = Partial<WorkspaceModuleSnapshot>;
const MobilePermissionsContext = createContext<MobilePermissionState | null>(null);
const CLIENT_GRANTS_DEADLINE_MS = 7000;

class WorkspaceAccessChanged extends Error {}

function isValidPayload(payload: GrantsPayload, organizationId: string, userId?: string): payload is WorkspaceModuleSnapshot {
  if (!payload || payload.organizationId !== organizationId || typeof payload.userId !== 'string' || (userId && payload.userId !== userId)) return false;
  return Array.isArray(payload.grants) && payload.grants.every(grant =>
    !!grant && normalizeModuleKey(grant.module_key) !== null && typeof grant.enabled === 'boolean');
}

// One entitlement snapshot for the mobile shell. The server can seed the
// standalone shell for the signed-in tenant before client hydration.
export function MobilePermissionsProvider({
  children,
  organizationId,
  userId,
  initialPermissions,
}: {
  children: ReactNode;
  organizationId: string;
  userId?: string;
  initialPermissions?: WorkspaceModuleSnapshot | null;
}) {
  const verifiedSeed = initialPermissions && isValidPayload(initialPermissions, organizationId, userId) ? initialPermissions : null;
  const [grants, setGrants] = useState<OrgModuleGrant[]>(() => verifiedSeed?.grants ?? []);
  const [canAccessAdmin, setCanAccessAdmin] = useState(() => verifiedSeed?.canAccessAdmin === true);
  const [loaded, setLoaded] = useState(initialPermissions !== undefined);
  const [error, setError] = useState(initialPermissions !== undefined && !verifiedSeed);
  const [accessChanged, setAccessChanged] = useState(false);
  const [refreshCounter, setRefreshCounter] = useState(0);

  const refresh = useCallback(() => setRefreshCounter((current) => current + 1), []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    // End the loading state even if the fetch/browser never settles on abort.
    const deadline = window.setTimeout(() => {
      active = false;
      controller.abort();
      setLoaded(true);
      setError(true);
    }, CLIENT_GRANTS_DEADLINE_MS);

    fetch('/api/modules/grants', {
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'manual',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.status === 401 || response.status === 403 || response.type === 'opaqueredirect' || response.redirected) {
          throw new WorkspaceAccessChanged('Workspace session has changed');
        }
        if (!response.ok) throw new Error('Mobile workspace permissions unavailable');
        return response.json() as Promise<GrantsPayload>;
      })
      .then((payload) => {
        if (!active) return;
        if (!isValidPayload(payload, organizationId, userId)) {
          throw new WorkspaceAccessChanged('Mobile workspace did not match session');
        }
        setGrants(payload.grants);
        setCanAccessAdmin(payload.canAccessAdmin === true);
        setLoaded(true);
        setError(false);
        setAccessChanged(false);
      })
      .catch((failure) => {
        if (!active) return;
        setLoaded(true);
        setError(true);
        if (failure instanceof WorkspaceAccessChanged) {
          setGrants([]);
          setCanAccessAdmin(false);
          setAccessChanged(true);
        }
        // Only a temporary outage can preserve verified grants for this scope.
      })
      .finally(() => window.clearTimeout(deadline));
    return () => {
      active = false;
      window.clearTimeout(deadline);
      controller.abort();
    };
  }, [organizationId, userId, refreshCounter]);

  useEffect(() => {
    const whenVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', whenVisible);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', whenVisible);
    };
  }, [refresh]);

  const enabled = useMemo(() => getEnabledModuleSet(grants), [grants]);
  const value = useMemo(() => ({
    organizationId, grants, enabled, canAccessAdmin, loaded, error, accessChanged, refresh,
  }), [organizationId, grants, enabled, canAccessAdmin, loaded, error, accessChanged, refresh]);

  return (
    <MobilePermissionsContext.Provider value={value}>
      {children}
    </MobilePermissionsContext.Provider>
  );
}

export function useMobilePermissions(): MobilePermissionState {
  const value = useContext(MobilePermissionsContext);
  if (!value) throw new Error('useMobilePermissions requires MobilePermissionsProvider');
  return value;
}
