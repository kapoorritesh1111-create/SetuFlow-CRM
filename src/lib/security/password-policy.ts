// The existing SETU recovery length bounds; Supabase still performs its
// native strength / compromised-password checks at submission.
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export function passwordChecks(password: string, confirm: string) {
  return {
    minLength: password.length >= PASSWORD_MIN_LENGTH,
    maxLength: password.length > 0 && password.length <= PASSWORD_MAX_LENGTH,
    matches: password.length > 0 && password === confirm
  };
}

export function passwordValidationError(password: string, confirm: string) {
  const checks = passwordChecks(password, confirm);
  if (!checks.minLength || !checks.maxLength) return 'Choose a password of 8–128 characters.';
  if (!checks.matches) return 'Passwords do not match.';
  return null;
}
