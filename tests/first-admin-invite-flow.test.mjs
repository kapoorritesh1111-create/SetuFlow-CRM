import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { AsyncLocalStorage } from 'node:async_hooks';
import { require as requireTs } from 'tsx/cjs/api';
import { mockEnvironment } from './helpers/mock-environment.mjs';
import { clientOrganizationId, provisioningFixture } from './helpers/onboarding-provisioning-fixture.mjs';

globalThis.AsyncLocalStorage ??= AsyncLocalStorage;

const offlineAuthEnvironment = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://fixture.supabase.test',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fictional-anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'fictional-admin-key',
};
const actions = readFileSync('src/features/client-onboarding/server/actions.ts', 'utf8');
const acceptance = readFileSync('src/features/admin/server/invite-acceptance.ts', 'utf8');
const page = readFileSync('src/app/(app)/admin/client-management/page.tsx', 'utf8');
const invitePage = readFileSync('src/app/invite/[token]/page.tsx', 'utf8');

test('client onboarding exposes a Setu-admin action to email the first admin invite', () => {
  assert.match(actions, /sendFirstAdminInviteFromOnboardingRequest/);
  assert.match(actions, /sendFirstAdminInviteEmail/);
  assert.match(page, /<form action=\{sendFirstAdminInviteFromOnboardingRequest\}/);
  assert.match(page, /Send first admin invite/);
  assert.match(page, /<form action=\{resendClientOnboardingNotification\}/);
  assert.match(page, /Notify Setu admin/i);
});

test('first admin invite email uses secure tenant invite link and account creation flow', async (t) => {
  mockEnvironment(t, offlineAuthEnvironment);
  const { provisionWorkspaceFromOnboardingRequest } = requireTs('../src/features/client-onboarding/server/provisioning.ts', import.meta.url);
  const { sendFirstAdminInviteEmail } = requireTs('../src/features/client-onboarding/server/notifications.ts', import.meta.url);
  const { tables, input } = provisioningFixture();
  const result = await provisionWorkspaceFromOnboardingRequest(input);
  const invitation = tables.get('organization_invitations')[0];
  assert.equal(result.invitationId, invitation.id);
  assert.equal(invitation.organization_id, clientOrganizationId);
  assert.equal(invitation.email, 'owner@example.test');
  assert.equal(invitation.role_id, tables.get('roles').find((role) => role.name === 'owner').id);
  assert.equal(invitation.status, 'pending');
  assert.equal(invitation.metadata.delivery.provider, 'email_pending');

  const url = new URL(result.invitationAcceptUrl);
  assert.equal(url.protocol, 'https:');
  assert.equal(url.hostname, result.workspaceDomain);
  assert.equal(url.href, invitation.metadata.delivery.accept_url);
  const match = /^\/invite\/([a-zA-Z0-9_-]{32})$/.exec(url.pathname);
  assert.ok(match);
  assert.equal(invitation.token_hash, createHash('sha256').update(match[1]).digest('hex'));

  mockEnvironment(t, {
    MAILTRAP_API_KEY: 'fixture-key',
    MAILTRAP_USE_SANDBOX: 'true',
    MAILTRAP_SANDBOX_ID: 'fixture-inbox',
  });
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ message_ids: ['fixture-mail'] }));
  assert.deepEqual(await sendFirstAdminInviteEmail({
    toEmail: invitation.email, companyName: input.request.company_name,
    workspaceDomain: result.workspaceDomain, acceptUrl: url.href, expiresAt: invitation.expires_at,
  }), { status: 'email_sent', error: null });
  assert.equal(fetch.mock.callCount(), 1);
  const [, request] = fetch.mock.calls[0].arguments;
  const { to, html, text } = JSON.parse(request.body);
  assert.deepEqual(to, [{ email: invitation.email }]);
  assert.match(html, /Your Setu Flow workspace is ready/);
  assert.match(html, /Create account and accept invite/);
  assert.ok(html.includes(`href="${url.href}"`));
  assert.ok(text.includes(url.href));

  // Verify the actual invite route is wired to the password setup action,
  // rather than accepting an unrelated implementation in the admin module.
  assert.match(invitePage, /from '@\/features\/admin\/server\/invite-acceptance'/);
  assert.match(invitePage, /<form action=\{registerAndAcceptInvitation\}/);
  assert.match(invitePage, /<InvitationPasswordFields \/>/);
  const passwordFields = readFileSync('src/components/ui/password-creation-fields.tsx', 'utf8');
  const setupFields = readFileSync('src/app/invite/[token]/invitation-password-fields.tsx', 'utf8');
  assert.match(passwordFields, /passwordName = 'password'/);
  assert.match(passwordFields, /type=\{showPassword \? 'text' : 'password'\}/);
  assert.match(passwordFields, /useState\(false\)/);
  assert.match(setupFields, /Create password and enter workspace/);
  assert.match(acceptance, /createInvitedAccount\(admin\.auth\.admin,/);
  assert.match(acceptance, /app_finalize_invitation_acceptance_tx/);
});

test('first-time and existing invitees reach the dashboard through their intended account paths', async (t) => {
  mockEnvironment(t, offlineAuthEnvironment);
  const require = createRequire(import.meta.url);
  const { requestAsyncStorage } = require('next/dist/client/components/request-async-storage.external');
  const { actionAsyncStorage } = require('next/dist/client/components/action-async-storage.external');
  const { staticGenerationAsyncStorage } = require('next/dist/client/components/static-generation-async-storage.external');
  const { getURLFromRedirectError } = require('next/dist/client/components/redirect');
  const account = { id: 'fictional-user', email: 'owner@example.test', user_metadata: { full_name: 'Fixture Owner' } };
  const invitation = {
    id: 'fictional-invitation', organization_id: clientOrganizationId, email: account.email,
    status: 'sent', expires_at: new Date(Date.now() + 86_400_000).toISOString(),
  };
  const token = 'fictional_token_example_01234567';
  const expectedHash = createHash('sha256').update(token).digest('hex');
  const payloads = [];
  const profileChanges = [];
  let existing = false;
  const fetch = t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    assert.equal(url.origin, 'https://fixture.supabase.test');
    switch (url.pathname) {
      case '/rest/v1/organization_invitations':
        assert.equal(url.searchParams.get('token_hash'), `eq.${expectedHash}`);
        return Response.json(invitation);
      case '/rest/v1/profiles':
        if (init.method === 'POST') profileChanges.push(JSON.parse(init.body));
        return Response.json([]);
      case '/auth/v1/admin/users':
        assert.equal(init.method, 'POST');
        assert.equal(JSON.parse(init.body).email, account.email);
        return existing
          ? Response.json({ error_code: 'email_exists', message: 'Account already exists' }, { status: 422 })
          : Response.json(account);
      case '/auth/v1/token':
        assert.equal(url.searchParams.get('grant_type'), 'password');
        assert.equal(JSON.parse(init.body).email, account.email);
        return Response.json({ user: account, access_token: 'fictional-session', refresh_token: 'fictional-refresh', expires_in: 3600 });
      case '/auth/v1/user':
        assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fictional-session');
        return Response.json(account);
      case '/rest/v1/rpc/app_finalize_invitation_acceptance_tx':
        payloads.push(JSON.parse(init.body).p_payload);
        return Response.json({ ok: true });
      default:
        assert.fail(`Unexpected fixture request: ${url.pathname}`);
    }
  });
  const { acceptInvitationByToken, registerAndAcceptInvitation } = requireTs('../src/features/admin/server/invite-acceptance.ts', import.meta.url);
  const { createClient } = requireTs('../src/lib/supabase/server.ts', import.meta.url);

  function requestContext() {
    const values = new Map();
    const cookies = {
      get(name) { return values.get(name); },
      getAll() { return Array.from(values.values()); },
      set(cookie) { values.set(cookie.name, cookie); },
    };
    return {
      cookies,
      run: (fn) => requestAsyncStorage.run({ cookies, mutableCookies: cookies }, () =>
        actionAsyncStorage.run({ isAction: true }, () =>
          staticGenerationAsyncStorage.run({ incrementalCache: {}, urlPathname: `/invite/${token}` }, fn))),
    };
  }
  function setupForm() {
    const form = new FormData();
    form.set('token', token);
    form.set('username', 'fixture_owner');
    form.set('full_name', 'Fixture Owner');
    form.set('password', 'Fictional-passphrase-only-1234');
    form.set('confirm', 'Fictional-passphrase-only-1234');
    return form;
  }
  async function expectRedirect(pending, href) {
    await assert.rejects(pending, (error) => {
      assert.equal(getURLFromRedirectError(error), href);
      return true;
    });
  }
  function assertOrganizationCookie(cookies) {
    const cookie = cookies.get('setuflow_active_organization_id');
    assert.ok(cookie?.httpOnly);
    assert.deepEqual(JSON.parse(decodeURIComponent(cookie.value)), { userId: account.id, organizationId: invitation.organization_id });
  }

  const badInput = requestContext();
  const invalidForm = setupForm();
  invalidForm.set('confirm','wrong');
  await expectRedirect(badInput.run(() => registerAndAcceptInvitation(invalidForm)), `/invite/${token}?notice=password-mismatch`);
  assert.equal(profileChanges.length, 0);
  assert.equal(payloads.length, 0);

  const firstTime = requestContext();
  await expectRedirect(firstTime.run(() => registerAndAcceptInvitation(setupForm())), '/dashboard?notice=invite-accepted');
  assertOrganizationCookie(firstTime.cookies);
  assert.equal(profileChanges[0].id, account.id);
  assert.equal(profileChanges[0].email, account.email);
  assert.deepEqual(payloads, [{
    invitation_id: invitation.id, organization_id: invitation.organization_id, user_id: account.id,
    email: account.email, full_name: 'Fixture Owner', username: 'fixture_owner', accepted_via: 'password_setup',
  }]);

  existing = true;
  const returning = requestContext();
  await expectRedirect(returning.run(() => registerAndAcceptInvitation(setupForm())), `/invite/${token}?notice=existing-account`);
  assert.equal(payloads.length, 1, 'Account setup cannot accept access before an existing user signs in.');
  assert.equal(returning.cookies.get('setuflow_active_organization_id'), undefined);
  await returning.run(async () => {
    const client = await createClient();
    const { error } = await client.auth.signInWithPassword({ email: account.email, password: 'Existing-fixture-password-1234' });
    assert.equal(error, null);
  });
  const acceptForm = new FormData();
  acceptForm.set('token', token);
  await expectRedirect(returning.run(() => acceptInvitationByToken(acceptForm)), '/dashboard?notice=invite-accepted');
  assertOrganizationCookie(returning.cookies);
  assert.equal(payloads[1].accepted_via, 'existing_session');
  assert.equal(payloads[1].user_id, account.id);
  assert.equal(profileChanges.length, 1, 'Existing users retain their existing profile.');
  assert.equal(fetch.mock.calls.filter((call) => call.arguments[1]?.method === 'PUT').length, 0);
});
