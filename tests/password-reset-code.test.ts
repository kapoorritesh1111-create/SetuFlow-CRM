import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { completeRecoveryByCode } from '../src/lib/security/password-recovery';

const valid = { email: ' DEMO@example.invalid ', code: '123456', password: 'Synthetic-password-1!', confirm: 'Synthetic-password-1!' };

function factory({ invalid = false, mismatch = false, force = false, denied = false } = {}) {
  const events: string[] = [];
  const cleared: string[] = [];
  const auth = {
    async verifyOtp(input: { email: string; token: string; type: 'recovery' }) {
      assert.deepEqual(input, { email: 'demo@example.invalid', token: '123456', type: 'recovery' });
      events.push('verify');
      return invalid ? { data: { user: null, session: null }, error: Error('invalid otp') } :
        { data: { user: { id: 'verified-user', email: mismatch ? 'different@example.invalid' : input.email, app_metadata: { force_password_change: force } }, session: {} }, error: null };
    },
    async updateUser(input: { password: string }) {
      events.push('update');
      assert.equal(input.password, valid.password);
      return { data: { user: denied ? null : { id: 'verified-user' } }, error: denied ? Error('provider requires stronger password') : null };
    },
    async signOut(input: { scope: 'local' | 'global' }) {
      events.push('signout:' + input.scope);
      return { error: null };
    },
  };
  const clear = async (id: string) => { cleared.push(id); return true; };
  return { events, cleared, auth, clear };
}

test('verified code works without a pre-existing browser session; password changes only verified identity', async () => {
  const { auth, events, clear, cleared } = factory({ force: true });
  assert.ok('success' in await completeRecoveryByCode(valid, auth, clear));
  assert.deepEqual(events, ['verify', 'update', 'signout:global']);
  assert.deepEqual(cleared, ['verified-user']);
});
test('invalid, expired or replayed code cannot change any password', async () => {
  const { auth, events, clear, cleared } = factory({ invalid: true });
  assert.ok('error' in await completeRecoveryByCode(valid, auth, clear));
  assert.deepEqual(events, ['verify']); assert.deepEqual(cleared, []);
});
test('wrong identity never updates password or clears metadata', async () => {
  const { auth, events, clear, cleared } = factory({ mismatch: true });
  assert.ok('error' in await completeRecoveryByCode(valid, auth, clear));
  assert.deepEqual(events, ['verify']); assert.deepEqual(cleared, []);
});
test('invalid form does not consume one-time code', async () => {
  const { auth, events, clear } = factory();
  for (const patch of [{confirm:'mismatch'}, {code:'abc'}, {email:'not an email'}, {password:'short', confirm:'short'}]) {
    assert.ok('error' in await completeRecoveryByCode({ ...valid, ...patch }, auth, clear));
  }
  assert.deepEqual(events, []);
});
test('provider refusal never clears account setup or revokes all sessions', async () => {
  const { auth, events, clear, cleared } = factory({ force:true, denied:true });
  assert.ok('error' in await completeRecoveryByCode(valid, auth, clear));
  assert.deepEqual(events, ['verify','update','signout:local']); assert.deepEqual(cleared, []);
});
test('recovery email link carries no credential and passive visit redirects before creating client', () => {
  const template = readFileSync('supabase/templates/recovery.html','utf8');
  assert.match(template, /{{ .Token }}/);
  assert.match(template, /href="{{ .RedirectTo }}"/);
  assert.doesNotMatch(template, /ConfirmationURL|TokenHash/);
  const route = readFileSync('src/app/auth/confirm/route.ts','utf8');
  assert.ok(route.indexOf('if (credentialSetupFlow && !token_hash && !code) return recoveryPage();') < route.indexOf('const supabase = await createClient();'));
  assert.match(route, /if \(credentialSetupFlow\) return recoveryPage\(\)/);
});

test('login reset request feedback stays in the password-help form with a clear continuation', () => {
  const login = readFileSync('src/features/auth/components/login-form.tsx','utf8');
  const panel = login.slice(login.indexOf('Password help'));
  assert.match(login, /const \[resetState, setResetState\]/);
  assert.match(panel, /setResetPending\(true\)/);
  assert.match(panel, /finally \{ setResetPending\(false\); \}/);
  assert.match(panel, /Reset request failed/);
  assert.match(panel, /Check your email/);
  assert.match(panel, /Request submitted/);
  assert.match(panel, /Continue to reset password/);
  assert.doesNotMatch(panel, /\bsetState\(\(await requestPasswordReset/);
});

import { passwordChecks, passwordValidationError } from '../src/lib/security/password-policy';
test('password requirements and confirmation update consistently across setup and recovery', () => {
  assert.deepEqual(passwordChecks('', ''), {minLength:false,maxLength:false,matches:false});
  assert.deepEqual(passwordChecks('1234567','1234567'), {minLength:false,maxLength:true,matches:true});
  assert.equal(passwordValidationError('short', 'short'), 'Choose a password of 8–128 characters.');
  assert.equal(passwordValidationError('a'.repeat(129),'a'.repeat(129)), 'Choose a password of 8–128 characters.');
  assert.equal(passwordValidationError('Strong-long-phrase!', 'Other-passphrase!'), 'Passwords do not match.');
  assert.equal(passwordValidationError('Strong-long-phrase!', 'Strong-long-phrase!'), null);
  const fields = readFileSync('src/components/ui/password-creation-fields.tsx','utf8');
  for (const fragment of ['Show new password', 'Show confirmation password', 'Password requirements', 'Passwords match', 'Passwords do not match']) assert.ok(fields.includes(fragment));
  for (const path of ['src/app/reset-password/recovery-code-form.tsx','src/app/reset-password/reset-password-client.tsx','src/app/invite/[token]/invitation-password-fields.tsx']) {
    const source = readFileSync(path,'utf8');
    assert.match(source, /PasswordCreationFields/);
    assert.match(source, /passwordValidationError/);
  }
});

test('native password strength rejection gives actionable guidance without exposing secrets', async () => {
  const { auth, clear, events } = factory();
  const result = await completeRecoveryByCode(valid, {
    ...auth,
    updateUser: async () => ({ data: { user: null }, error: { code:'weak_password', reasons:['pwned'] } })
  }, clear);
  assert.ok('error' in result);
  assert.match(result.error, /not appeared in a data breach/);
  assert.match(result.error, /fresh security code/);
  assert.doesNotMatch(result.error, /Synthetic-password/);
  assert.deepEqual(events, ['verify', 'signout:local']);
});
