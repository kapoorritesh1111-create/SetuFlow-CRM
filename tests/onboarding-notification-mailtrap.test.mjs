import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { require as requireTs } from 'tsx/cjs/api';
import { mockEnvironment } from './helpers/mock-environment.mjs';

const { sendClientOnboardingAdminNotification } = requireTs('../src/features/client-onboarding/server/notifications.ts', import.meta.url);

const actions = readFileSync('src/features/client-onboarding/server/actions.ts', 'utf8');
const page = readFileSync('src/app/(app)/admin/client-management/page.tsx', 'utf8');
const notifications = readFileSync('src/features/client-onboarding/server/notifications.ts', 'utf8');
const publicRoute = readFileSync('src/app/api/public/client-onboarding/route.ts', 'utf8');
const envExample = readFileSync('.env.production.example', 'utf8');

const fixture = {
  adminEmail: 'admin@example.test',
  companyName: 'Fictional Packaging',
  primaryAdminEmail: 'owner@example.test',
  workspaceDomain: 'fictional.example.test',
  setupUrl: 'https://www.example.test/admin/client-onboarding?request=fixture',
};

test('client onboarding notification uses Mailtrap sandbox and production delivery', async (t) => {
  mockEnvironment(t, {
    SETU_EMAIL_PROVIDER: 'mailtrap',
    MAILTRAP_API_KEY: 'fixture-key',
    MAILTRAP_USE_SANDBOX: 'true',
    MAILTRAP_SANDBOX_ID: 'fixture-inbox',
    SETU_NOTIFICATION_FROM_EMAIL: 'notifications@example.test',
  });
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ message_ids: ['fixture'] }));

  assert.deepEqual(await sendClientOnboardingAdminNotification(fixture), { status: 'email_sent', error: null });
  process.env.MAILTRAP_USE_SANDBOX = 'false';
  assert.deepEqual(await sendClientOnboardingAdminNotification(fixture), { status: 'email_sent', error: null });

  assert.deepEqual(fetch.mock.calls.map((call) => call.arguments[0]), [
    'https://sandbox.api.mailtrap.io/api/send/fixture-inbox',
    'https://send.api.mailtrap.io/api/send',
  ]);
  for (const { arguments: [, request] } of fetch.mock.calls) {
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.Authorization, 'Bearer fixture-key');
    const body = JSON.parse(request.body);
    assert.deepEqual(body.from, { email: 'notifications@example.test', name: 'SETU Flow' });
    assert.deepEqual(body.to, [{ email: fixture.adminEmail }]);
    assert.equal(body.category, 'client_onboarding');
    assert.ok(body.subject.includes(fixture.companyName));
    assert.ok(body.text.includes(fixture.setupUrl));
    assert.ok(body.html.includes(fixture.setupUrl));
  }
});

test('client onboarding does not send when Mailtrap settings are missing', async (t) => {
  mockEnvironment(t, { MAILTRAP_API_KEY: undefined, MAILTRAP_USE_SANDBOX: 'true', MAILTRAP_SANDBOX_ID: undefined });
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('No request without valid settings.'));
  const missingKey = await sendClientOnboardingAdminNotification(fixture);
  assert.equal(missingKey.status, 'email_env_missing');
  assert.match(missingKey.error, /MAILTRAP_API_KEY/);
  process.env.MAILTRAP_API_KEY = 'fixture-key';
  const missingSandbox = await sendClientOnboardingAdminNotification(fixture);
  assert.equal(missingSandbox.status, 'email_env_missing');
  assert.match(missingSandbox.error, /MAILTRAP_SANDBOX_ID/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('client onboarding notification sender remains shared between public submission and admin retry', () => {
  assert.match(notifications, /sendClientOnboardingAdminNotification/);
  assert.match(publicRoute, /sendClientOnboardingAdminNotification/);
  assert.match(actions, /resendClientOnboardingNotification/);
  assert.match(actions, /notification_status: 'sending'/);
  assert.match(actions, /notification_status: notification\.status/);
});

test('admin onboarding page exposes admin email retry action', () => {
  assert.match(page, /<form action=\{resendClientOnboardingNotification\}/);
  assert.match(page, /Notify Setu admin/i);
});

test('production env example documents Mailtrap delivery controls', () => {
  assert.match(envExample, /SETU_EMAIL_PROVIDER=mailtrap/);
  assert.match(envExample, /MAILTRAP_API_KEY=/);
  assert.match(envExample, /MAILTRAP_USE_SANDBOX=false/);
  assert.match(envExample, /MAILTRAP_SANDBOX_ID=/);
});
