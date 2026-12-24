import { normalizeModuleKey, type OrgModuleGrant } from './module-grants';

type Scope = { organizationId: string; userId: string };

export function moduleGrantScopeKey(scope: Scope) {
  return JSON.stringify([scope.organizationId, scope.userId]);
}

/** Share only an outstanding read for this exact browser identity. Never retain settled results. */
export function createInFlightModuleGrantsReader(fetcher: typeof fetch) {
  const pending = new Map<string, Promise<OrgModuleGrant[]>>();
  return function read(scope: Scope): Promise<OrgModuleGrant[]> {
    const key = moduleGrantScopeKey(scope);
    const existing = pending.get(key);
    if (existing) return existing;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const request = Promise.race([
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new Error('Workspace grant read timed out')); }, 7000);
      }),
      Promise.resolve().then(async () => {
        const response = await fetcher('/api/modules/grants', { cache: 'no-store', credentials: 'same-origin', redirect: 'manual', signal: controller.signal });
        if (!response.ok || response.redirected || response.type === 'opaqueredirect') throw new Error('Workspace grants unavailable');
        const payload = await response.json();
        if (!payload || payload.organizationId !== scope.organizationId || payload.userId !== scope.userId || !Array.isArray(payload.grants)) throw new Error('Workspace grants identity mismatch');
        const grants: OrgModuleGrant[] = [];
        for (const raw of payload.grants) {
          const module_key = normalizeModuleKey(raw?.module_key);
          if (!module_key || typeof raw.enabled !== 'boolean') throw new Error('Invalid workspace module grant');
          grants.push({ module_key, enabled: raw.enabled });
        }
        return grants;
      }),
    ]).finally(() => {
      clearTimeout(timer);
      if (pending.get(key) === request) pending.delete(key);
    });
    pending.set(key, request);
    return request;
  };
}
