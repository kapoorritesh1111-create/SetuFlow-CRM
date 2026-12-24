'use client';

import { useEffect, useState } from 'react';
import type { OrgModuleGrant } from './module-grants';
import { createInFlightModuleGrantsReader, moduleGrantScopeKey } from './inflight-grants';

const readGrants = createInFlightModuleGrantsReader((...args) => fetch(...args));

export function useInFlightModuleGrants(organizationId?: string, userId?: string) {
  const key = organizationId && userId ? moduleGrantScopeKey({ organizationId, userId }) : null;
  const [state, setState] = useState<{ key: string; grants: OrgModuleGrant[] } | null>(null);
  useEffect(() => {
    if (!organizationId || !userId || !key) return;
    let active = true;
    readGrants({ organizationId, userId })
      .then(grants => { if (active) setState({ key, grants }); })
      .catch(() => { if (active) setState({ key, grants: [] }); });
    return () => { active = false; };
  }, [organizationId, userId, key]);
  return key && state?.key === key ? state.grants : null;
}
