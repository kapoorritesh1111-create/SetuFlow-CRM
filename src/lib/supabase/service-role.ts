import { createClient } from '@supabase/supabase-js';

export function createServiceRoleClient(options: { fresh?: boolean } = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    console.error('[SetuFlow] SUPABASE_SERVICE_ROLE_KEY missing — service-role client unavailable');
    return null;
  }

  return createClient(url, serviceRoleKey, {
    ...(options.fresh ? { global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }) } } : {}),
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
