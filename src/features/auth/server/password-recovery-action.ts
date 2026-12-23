'use server';

import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { env } from '@/lib/env';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { completeRecoveryByCode, recoveryInput, type RecoveryResult } from '@/lib/security/password-recovery';

export async function resetPasswordWithCode(input: {
  email: string; code: string; password: string; confirm: string;
}): Promise<RecoveryResult> {
  if (!input || typeof input.email !== 'string' || typeof input.code !== 'string' || typeof input.password !== 'string' || typeof input.confirm !== 'string') {
    return { error: 'Complete all recovery fields.' };
  }
  const parsed = recoveryInput(input);
  if ('error' in parsed) return { error: parsed.error! };
  if (!env.supabaseUrl || !env.supabaseAnonKey) return { error: 'Password recovery is temporarily unavailable.' };
  // No cookies, no persistent session, no admin credentials on the password
  // change itself. Native Auth enforces OTP expiry, limits and password policy.
  const recovery = createSupabaseClient(env.supabaseUrl, env.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  try {
    return await completeRecoveryByCode(input, recovery.auth, async (id) => {
      const admin = createAdminSupabaseClient();
      if (!admin) return false;
      const { error } = await admin.auth.admin.updateUserById(id, {
        app_metadata: { force_password_change: null, force_password_change_org_id: null, temporary_password_issued_at: null },
      });
      return !error;
    });
  } catch {
    return { error: 'Recovery could not be completed. Please request a new code or contact support if the problem continues.' };
  }
}
