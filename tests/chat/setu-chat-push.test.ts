import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {
  CHAT_PUSH_BODY, CHAT_PUSH_KIND, CHAT_PUSH_TITLE, CHAT_PUSH_TABLE, CHAT_PUSH_PRODUCTION_ORIGIN,
  isSetuChatPushEnabled, isSetuChatMessagePushEnabled, setuChatActivityPayload, setuChatPushOrigins,
  setuChatApprovalPayload, setuChatPreviewOrigins, setuChatPushEndpoint,
  setuChatPushKeyPair, setuChatPushRequestOrigin,
} from '../../src/features/setu-chat/push-policy';

const host = 'setu-flow-test-example.vercel.app';
const origin = 'https://' + host;
const approval = '38e9e568-0d63-47d6-b8bf-c258dac8d80c';
const destination = '/setu-chat/inbox?approval=' + approval;

test('registration accepts same-origin requests on precisely authorized previews', () => {
  const allowed = setuChatPreviewOrigins(host, 'crm-branch-example.vercel.app');
  assert.deepEqual(allowed, [origin, 'https://crm-branch-example.vercel.app']);
  assert.deepEqual(setuChatPreviewOrigins(host, host), [origin]);
  assert.deepEqual(setuChatPreviewOrigins(host + '.other.test', 'https://' + host), []);
  const req = (sender: string, site = 'same-origin') => new Request(origin + '/api/setu-chat/push-subscription', {
    headers: { origin: sender, 'sec-fetch-site': site },
  });
  assert.equal(setuChatPushRequestOrigin(req(origin), allowed), origin);
  assert.equal(setuChatPushRequestOrigin(req('https://evil.test'), allowed), null);
  assert.equal(setuChatPushRequestOrigin(req(origin, 'cross-site'), allowed), null);
  assert.equal(setuChatPushRequestOrigin(req(origin), []), null);
});

test('production requires all three flags and allows only the verified canonical Chat origin', () => {
  assert.equal(isSetuChatPushEnabled('production', '1', '1', '1', '1', '1'), true);
  for (const [core, approvals, push] of [['0', '1', '1'], ['1', '0', '1'], ['1', '1', '0']]) {
    assert.equal(isSetuChatPushEnabled('production', '1', '1', core, approvals, push), false);
  }
  assert.equal(isSetuChatPushEnabled('preview', '1', '1', '0', '0', '0'), true);
  assert.equal(isSetuChatPushEnabled('preview', '1', '0', '1', '1', '1'), false);
  assert.equal(isSetuChatPushEnabled('development', '1', '1', '1', '1', '1'), false);
  const prod = setuChatPushOrigins('production', host, host);
  assert.deepEqual(prod, [CHAT_PUSH_PRODUCTION_ORIGIN]);
  assert.deepEqual(setuChatPushOrigins('preview', host, 'www.setuflowcrm.com'), [origin]);
  const request = (target: string, sender: string) => new Request(target + '/api/setu-chat/push-subscription', {
    headers: { origin: sender },
  });
  assert.equal(setuChatPushRequestOrigin(request(CHAT_PUSH_PRODUCTION_ORIGIN, CHAT_PUSH_PRODUCTION_ORIGIN), prod), CHAT_PUSH_PRODUCTION_ORIGIN);
  for (const foreign of [origin, 'https://mail.setuflowcrm.com', 'https://setuflowcrm.com', 'https://www.setuflowcrm.com.other.test']) {
    assert.equal(setuChatPushRequestOrigin(request(foreign, foreign), prod), null);
    assert.equal(setuChatPushRequestOrigin(request(CHAT_PUSH_PRODUCTION_ORIGIN, foreign), prod), null);
  }
  const sql = readFileSync('supabase/migrations/20261223090000_s54_setu_chat_push_production_origin.sql', 'utf8');
  assert.match(sql, /origin = 'https:\/\/www[.]setuflowcrm[.]com'/);
  assert.doesNotMatch(sql, /^\s*grant\b|disable row level security/im);
});

test('only recognized HTTPS push providers and valid device-key shapes pass', () => {
  for (const url of ['https://fcm.googleapis.com/fcm/send/abc', 'https://web.push.apple.com/J7p',
    'https://updates.push.services.mozilla.com/wpush/v2/abc', 'https://bn1.notify.windows.com/w/?token=x']) {
    assert.equal(setuChatPushEndpoint(url), true);
  }
  for (const endpoint of ['https://web.push.apple.com', 'https://fcm.googleapis.com.attacker.test/x',
    'https://localhost/push', 'http://web.push.apple.com/x', 'https://web.push.apple.com:7443/x', 'https://x@fcm.googleapis.com/x']) {
    assert.equal(setuChatPushEndpoint(endpoint), false);
  }
  assert.equal(setuChatPushKeyPair('A'.repeat(22), 'B'.repeat(87)), true);
  assert.equal(setuChatPushKeyPair('A'.repeat(21), 'B'.repeat(87)), false);
});

test('the declarative payload is generic and navigates only to the exact authorized card URL', () => {
  const payload = setuChatApprovalPayload(origin, approval);
  assert.equal(payload?.type, CHAT_PUSH_KIND);
  assert.equal(payload?.notification.title, CHAT_PUSH_TITLE);
  assert.equal(payload?.notification.body, CHAT_PUSH_BODY);
  assert.equal(payload?.notification.navigate, origin + destination);
  assert.equal(setuChatApprovalPayload(CHAT_PUSH_PRODUCTION_ORIGIN, approval)?.notification.navigate, CHAT_PUSH_PRODUCTION_ORIGIN + destination);
  assert.equal(setuChatApprovalPayload('https://mail.setuflowcrm.com', approval), null);
  assert.equal(setuChatApprovalPayload('https://outside.test', approval), null);
  assert.equal(setuChatApprovalPayload(origin, '../quote'), null);
  assert.doesNotMatch(JSON.stringify(payload), /discount|amount|quote|price|terms|customer|requester/i);
});

test('worker renders generic notification and routes only a valid approval deep link', async () => {
  const handlers = new Map<string, (e: any) => void>();
  const displayed: unknown[][] = [];
  const opened: string[] = [];
  let waits: Promise<unknown>[] = [];
  let windows: { url: string; focus?: () => unknown; navigate?: (target: string) => unknown }[] = [];
  const self = {
    location: { origin },
    addEventListener: (type: string, fn: (e: any) => void) => handlers.set(type, fn),
    registration: { showNotification: async (...args: unknown[]) => { displayed.push(args); } },
    clients: { matchAll: async () => windows, openWindow: async (target: string) => { opened.push(target); } },
  };
  vm.runInNewContext(readFileSync('public/setu-chat/sw.js', 'utf8'), { self, URL });
  const fire = async (type: string, fields: object) => {
    waits = [];
    handlers.get(type)?.({ ...fields, waitUntil: (p: Promise<unknown>) => { waits.push(p); } });
    await Promise.all(waits);
  };
  const payload = setuChatApprovalPayload(origin, approval);
  await fire('push', { data: { json: () => ({ ...payload, title: 'Leaked quote details', body: '₹25,000' }) } });
  assert.equal(displayed.length, 1);
  assert.equal(displayed[0][0], CHAT_PUSH_TITLE);
  assert.equal((displayed[0][1] as { body: string }).body, CHAT_PUSH_BODY);
  const event = (href: string, kind = CHAT_PUSH_KIND) => ({
    notification: { data: { action_url: href, type: kind }, close: () => {} },
  });
  for (const href of ['/dashboard', '//outside.test/setu-chat/inbox?approval=' + approval,
    destination + '&next=/dashboard', destination + '&approval=' + approval, destination + '#fragment']) {
    await fire('notificationclick', event(href));
  }
  await fire('notificationclick', event(destination, 'crm'));
  assert.equal(opened.length, 0);
  await fire('notificationclick', event(destination));
  assert.deepEqual(opened, [origin + destination]);

  const visited: string[] = [];
  windows = [{ url: origin + '/setu-chat/inbox', navigate: async href => {
    visited.push(href);
    return { focus: async () => { visited.push('focused'); } };
  }}];
  await fire('notificationclick', event(destination));
  assert.deepEqual(visited, [origin + destination, 'focused']);
  assert.equal(opened.length, 1);
  windows = [];
  const pricing = setuChatActivityPayload(origin, 'pricing', approval, approval)!;
  await fire('push', { data:{ json: () => pricing } });
  await fire('notificationclick', event(pricing.action_url, pricing.type));
  assert.equal(opened.at(-1), origin + '/setu-chat/inbox?conversation=' + approval);
  const support = setuChatActivityPayload(origin, 'pricing-monitor', approval)!;
  await fire('push', { data:{ json: () => support } });
  await fire('notificationclick', event(pricing.action_url, support.type));
  assert.equal(opened.length, 2); // Monitoring alerts can't open a private thread.
  await fire('notificationclick', event(support.action_url, support.type));
  assert.equal(opened.at(-1), origin + '/setu-chat/inbox');
});

test('CRM/Mail stay on their existing subscription table, while Chat is service-role scoped', () => {
  const sql = readFileSync('supabase/migrations/20261221211506_setu_chat_push_subscriptions.sql', 'utf8');
  assert.match(sql, new RegExp('create table if not exists public\\.' + CHAT_PUSH_TABLE));
  assert.match(sql, /enable row level security/);
  assert.match(sql, /from public, anon, authenticated/);
  assert.doesNotMatch(sql, /alter table public\.push_subscriptions\b/);
  const delivery = readFileSync('src/lib/notifications/setu-chat-push.server.ts', 'utf8');
  assert.match(delivery, /stark_chat_discount_cards/);
  assert.match(delivery, /stark_quote_discount_approvers/);
  assert.match(delivery, /eq\('status', 'pending'\)/);
  assert.match(delivery, /eq\('organization_id', organizationId\)\.eq\('user_id', userId\)/);
  assert.doesNotMatch(delivery, /from\(['"]push_subscriptions['"]\)/);
});

test('extra alerts are independently gated and do not reveal case identifiers to monitors', () => {
  assert.equal(isSetuChatMessagePushEnabled('production', '1', '0', '1'), true);
  assert.equal(isSetuChatMessagePushEnabled('production', '1', '1', '0'), false);
  assert.equal(isSetuChatMessagePushEnabled('preview', '1', '0', '1'), false);
  for (const kind of ['pricing-monitor', 'approval-monitor'] as const) {
    const eventId = '72633b81-8654-43e0-871a-ce626950c3e1';
    const payload = setuChatActivityPayload(origin, kind, eventId, approval);
    assert.equal(payload?.notification.navigate, origin + '/setu-chat/inbox');
    assert.equal(JSON.stringify(payload).includes(approval), false);
    assert.equal(setuChatActivityPayload('https://outside.example', kind, eventId), null);
  }
  assert.equal(setuChatActivityPayload(origin, 'message', approval, approval)?.action_url, '/setu-chat/inbox?conversation=' + approval);
  assert.equal(setuChatActivityPayload(origin, 'pricing', approval, '//outside.example'), null);
});
