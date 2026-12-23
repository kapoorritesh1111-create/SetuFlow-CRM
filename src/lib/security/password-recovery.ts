/**
 * Recovery must prove ownership via Supabase's native recovery OTP, not
 * whichever account happens to have a session cookie in this browser.
 */
import { passwordValidationError } from './password-policy';

export type RecoveryResult = { error: string } | { success: string };

type RecoveryUser = { id: string; email?: string; app_metadata?: Record<string, unknown> };
type RecoveryClient = {
  verifyOtp: (input: { email: string; token: string; type: 'recovery' }) => Promise<{ data: { user: RecoveryUser | null; session: unknown }; error: unknown }>;
  updateUser: (input: { password: string }) => Promise<{ data: { user: RecoveryUser | null }; error: unknown }>;
  signOut: (input: { scope: 'global' | 'local' }) => Promise<{ error: unknown }>;
};

export function recoveryInput(input: { email: string; code: string; password: string; confirm: string }) {
  const email = input.email.trim().toLowerCase();
  const code = input.code.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return { error: 'Enter your registered email address.' } as const;
  if (!/^\d{6,10}$/.test(code)) return { error: 'Enter the security code from your latest reset email.' } as const;
  const passwordError = passwordValidationError(input.password, input.confirm);
  if (passwordError) return { error: passwordError } as const;
  return { email, code, password: input.password } as const;
}

export async function completeRecoveryByCode(
  input: Parameters<typeof recoveryInput>[0],
  auth: RecoveryClient,
  clearForcedChange: (id: string) => Promise<boolean>,
): Promise<RecoveryResult> {
  const parsed = recoveryInput(input);
  if ('error' in parsed) return { error: parsed.error! };

  // Must be an isolated, non-persistent client. Never accept a browser JWT or
  // fall back to a pre-existing user session on verification failure.
  const verified = await auth.verifyOtp({ email: parsed.email, token: parsed.code, type: 'recovery' });
  const user = verified.data.user;
  if (verified.error || !user || !verified.data.session || user.email?.toLowerCase() !== parsed.email) {
    return { error: 'That code is invalid, expired or already used. Request a new code and try again.' };
  }
  let passwordChanged = false;
  try {
    const updated = await auth.updateUser({ password: parsed.password });
    if (updated.error || updated.data.user?.id !== user.id) {
      const error = updated.error as { code?: string; reasons?: unknown } | null;
      if (error?.code === 'weak_password') {
        const reasons = Array.isArray(error.reasons) ? error.reasons : [];
        const guidance = [
          reasons.includes('length') && 'Choose a longer password.',
          reasons.includes('characters') && 'Use a mix of upper- and lowercase letters, numbers and symbols.',
          reasons.includes('pwned') && 'Choose a unique password that has not appeared in a data breach.'
        ].filter(Boolean).join(' ');
        return { error: 'The password did not meet the authentication security checks. ' + (guidance || 'Choose a stronger, unique password.') + ' Request a fresh security code before trying again.' };
      }
      return { error: 'Password could not be changed. Choose a different strong password and request a new code. If your account uses additional verification, contact your administrator.' };
    }
    passwordChanged = true;
    if (user.app_metadata?.force_password_change === true) {
      if (!await clearForcedChange(user.id)) {
        return { error: 'Your password was changed, but account setup could not be finalized. Contact support before requesting another reset.' };
      }
    }
    return { success: 'Password updated. Sign in with your new password.' };
  } finally {
    // Only the recovery session created here is used. Native Supabase global
    // sign-out also revokes its existing refresh sessions for that account.
    await auth.signOut({ scope: passwordChanged ? 'global' : 'local' }).catch(() => undefined);
  }
}
