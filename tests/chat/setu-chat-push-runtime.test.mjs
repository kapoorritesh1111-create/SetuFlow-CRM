import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function load(path, dependencies, env = {}) {
  const source = readFileSync(path, 'utf8');
  const js = ts.transpile(source, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS });
  const exports = {};
  new Function('exports', 'require', 'process', js)(exports, name => {
    if (Object.hasOwn(dependencies, name)) return dependencies[name];
    assert.fail('Unmocked dependency: ' + name);
  }, { env });
  return exports;
}

const production = 'https://www.setuflowcrm.com';
const previewHost = 'setu-flow-protected-test.vercel.app';
const preview = 'https://' + previewHost;
const userId = '018e97d5-5b1b-4e39-a221-298cbfa23044';
const supportId = 'a4328a92-6b99-4168-80e1-c4d995d24259';
const otherId = '897eb487-ee71-424a-ba3d-2624de42e150';
const conversationId = '8563d601-61db-45dc-9af6-b142da8768c1';
const messageId = 'fe9e42e5-6f5e-48be-9a8b-cbac01191a06';
const approvalId = '38e9e568-0d63-47d6-b8bf-c258dac8d80c';
const endpoint = 'https://web.push.apple.com/fake-production-device';
const mockKeys = { auth_key: 'A'.repeat(22), p256dh: 'B'.repeat(87) };
const baseline = {
  VERCEL_ENV: 'production',
  SETU_CHAT_PRODUCTION_PILOT_USER_IDS: userId,
  VERCEL_URL: previewHost,
  SETU_CHAT_PRODUCTION_ENABLED: '1',
  SETU_CHAT_DISCOUNT_APPROVALS_PRODUCTION_ENABLED: '1',
  SETU_CHAT_PUSH_PRODUCTION_ENABLED: '1',
  NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY: 'test-config-public',
  WEB_PUSH_PRIVATE_KEY: 'test-config-private',
};
const PROD = { id: 'prod-device', origin: production, endpoint, last_seen_at: 'test-revision', ...mockKeys };
const PREVIEW = { ...PROD, id: 'preview-device', origin: preview, endpoint: 'https://web.push.apple.com/fake-preview-device' };

function setup({ env: overrides = {}, member: memberOverrides = {}, missing, devices = [PROD], providerStatus, dbError, recipientRows, muted = false } = {}) {
  const env = { ...baseline, ...overrides };
  const pilot = load('src/features/setu-chat/pilot.ts', {}, env);
  const { STARK_CHAT_ORG } = pilot;
  const policy = load('src/features/setu-chat/push-policy.ts', { './pilot': pilot }, env);
  const calls = [];
  const sent = [];
  const rows = new Map([
    ['organization_members', { id: 'member' }],
    ['stark_chat_discount_cards', { id: approvalId }],
    ['stark_quote_discount_approvers', { user_id: userId }],
    ['stark_quote_discount_decisions', { id: approvalId }],
  ]);
  const claims = new Set();
  const db = {
    from(table) {
      const q = { table, action: 'select', eq: [], list: [] };
      calls.push(q);
      const response = () => {
        if (missing === table) return { data: null };
        if (dbError === table) return { error: { code: '23505' } };
        if (table === 'organization_members' && q.list.length) {
          return { data: q.eq.some(([key]) => key === 'is_internal_support')
            ? [{user_id:supportId}, {user_id:otherId}] : (recipientRows ?? [{user_id:userId}]) };
        }
        if (table === 'chat_participants') return {data:[{user_id:userId,muted}]};
        if (table === 'chat_messages') return {data:{id:messageId}};
        if (table === 'setu_chat_pricing_push_claims') {
          if (claims.has(q.values.message_id)) return {data:null};
          claims.add(q.values.message_id);
          return {data:q.values};
        }
        if (table !== policy.CHAT_PUSH_TABLE) return { data: rows.get(table) };
        if (q.action === 'insert' || q.action === 'update') return { data: { id: PROD.id } };
        return { data: devices.find(d => q.eq.every(([k, v]) => (d[k] ?? (k === 'organization_id' ? STARK_CHAT_ORG : k === 'user_id' ? userId : undefined)) === v)) };
      };
      const b = {
        select() { return b; },
        eq(k, val) { q.eq.push([k, val]); return b; },
        in(k, val) { q.list.push([k, val]); return b; },
        order() { return b; },
        gte(k,val) { q.eq.push([k,val]); return b; },
        upsert(values) { q.values = values; return b; },
        delete() { q.action = 'delete'; return b; },
        update(values) { q.action = 'update'; q.values = values; return b; },
        insert(values) { q.action = 'insert'; q.values = values; return b; },
        maybeSingle() { return Promise.resolve(response()); },
        // Intentionally return every mocked subscription, including any foreign origin,
        // to test the dispatcher's second per-row environment check.
        limit() {
          const byUser = q.eq.find(([k]) => k === 'user_id')?.[1];
          const needsExpanded = q.eq.some(([k, v]) => k === 'message_alerts' && v);
          return Promise.resolve({ data: devices.filter(d => (!d.user_id ? byUser === userId : d.user_id === byUser)
            && (!needsExpanded || d.message_alerts === true)) });
        },
        then(ok, fail) { return Promise.resolve(response()).then(ok, fail); },
      };
      return b;
    },
  };
  const push = load('src/lib/notifications/setu-chat-push.server.ts', {
    'server-only': {},
    'node:crypto': { randomUUID },
    '@/lib/chat/stark-support-mention': load('src/lib/chat/stark-support-mention.ts', {}, env),
    'web-push': { default: { async sendNotification(device, data, options) {
      sent.push({ device, data: JSON.parse(data), options: { TTL: options.TTL, timeout: options.timeout } });
      if (providerStatus) throw { statusCode: providerStatus };
    } } },
    '@/features/setu-chat/pilot': pilot,
    '@/features/setu-chat/push-policy': policy,
  }, env);
  const api = load('src/app/api/setu-chat/push-subscription/route.ts', {
    'next/server': { NextResponse: { json: Response.json.bind(Response) } },
    '@/features/setu-chat/pilot': pilot,
    '@/features/setu-chat/push-policy': policy,
    '@/lib/notifications/setu-chat-push.server': push,
    '@/lib/supabase/admin': { createAdminSupabaseClient: () => db },
    '@/lib/workspace/auth': { getWorkspaceAccess: async () => ({
      user: { id: userId }, organization: { id: STARK_CHAT_ORG },
      membership: { user_id: userId, organization_id: STARK_CHAT_ORG, is_active: true, is_internal_support: false, ...memberOverrides },
    }) },
  }, env);
  return {
    calls, sent, push, db, org: STARK_CHAT_ORG, table: policy.CHAT_PUSH_TABLE,
    send: () => push.sendSetuChatApprovalPush(db, { organizationId: STARK_CHAT_ORG, approverUserId: userId, approvalId }),
    async device(body, target = production, origin = target) {
      const r = await api.POST(new Request(target + '/api/setu-chat/push-subscription', {
        method: 'POST', body: JSON.stringify({ userId, ...body }),
        headers: { origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      }));
      return { status: r.status, data: await r.json(), cache: r.headers.get('Cache-Control') };
    },
  };
}

test('enabled, disabled and unsupported devices are scoped to the current user and production origin', async () => {
  const f = setup({ devices: [] });
  const status = await f.device({ action: 'status' });
  assert.deepEqual(status, { status: 200, data: { enabled: false, configured: true }, cache: 'private, no-store' });
  assert.equal(f.calls.length, 0);
  const enable = await f.device({ action: 'enable', endpoint, authKey: mockKeys.auth_key, p256dh: mockKeys.p256dh });
  assert.deepEqual(enable.data, { enabled: true });
  assert.equal(f.calls[1].action, 'insert');
  assert.equal(f.calls[1].values.origin, production);
  assert.equal(f.calls[1].values.user_id, userId);
  assert.equal(f.calls[1].values.organization_id, f.org);
  const disabled = await f.device({ action: 'disable', endpoint });
  assert.deepEqual(disabled.data, { enabled: false });
  assert.deepEqual(f.calls.at(-1).eq, [['organization_id', f.org], ['user_id', userId], ['origin', production], ['endpoint', endpoint]]);

  assert.equal((await f.device({ action: 'status' }, preview)).status, 403);
  assert.equal((await f.device({ action: 'status' }, production, preview)).status, 403);
  assert.equal((await f.device({ action: 'status', userId: 'other-user' })).status, 400);
  for (const member of [{ is_internal_support: true }, { is_active: false }, { user_id: 'wrong-user' }]) {
    assert.equal((await setup({ member }).device({ action: 'status' })).status, 403);
  }
});

test('missing or contradictory VAPID configuration cannot enable a device', async () => {
  const f = setup({ env: { WEB_PUSH_PUBLIC_KEY: 'different-public' }, devices: [] });
  assert.deepEqual((await f.device({ action: 'status' })).data, { enabled: false, configured: false });
  assert.equal((await f.device({ action: 'enable', endpoint, authKey: mockKeys.auth_key, p256dh: mockKeys.p256dh })).status, 503);
  assert.equal(f.calls.some(q => q.action === 'insert'), false);
  assert.deepEqual(await f.send(), { sent: 0 });
  assert.equal(f.sent.length, 0);
});

test('dispatch revalidates named active non-support reviewer and sends generic content only to production device', async () => {
  const f = setup({ devices: [PROD, PREVIEW] });
  assert.deepEqual(await f.send(), { sent: 1 });
  assert.equal(f.sent[0].device.endpoint, PROD.endpoint);
  assert.equal(f.sent[0].data.notification.navigate, production + '/setu-chat/inbox?approval=' + approvalId);
  assert.doesNotMatch(JSON.stringify(f.sent[0].data), /amount|price|discount|customer|requester|quote|terms/i);
  assert.deepEqual(f.sent[0].options, { TTL: 900, timeout: 5000 });
  assert.ok(f.calls[0].eq.some(pair => pair[0] === 'is_internal_support' && pair[1] === false));
  assert.deepEqual(f.calls.find(q => q.table === f.table).list, [['origin', [production]]]);

  const previewRun = setup({ devices: [PROD, PREVIEW], env: {
    VERCEL_ENV: 'preview', SETU_CHAT_PILOT_ENABLED: '1', SETU_CHAT_DISCOUNT_APPROVALS_ENABLED: '1',
  } });
  assert.deepEqual(await previewRun.send(), { sent: 1 });
  assert.equal(previewRun.sent[0].device.endpoint, PREVIEW.endpoint);
});

test('disabled gate, stale or unassigned approval and gone provider never fail the approval flow', async () => {
  const disabled = setup({ env: { SETU_CHAT_PUSH_PRODUCTION_ENABLED: '' } });
  assert.deepEqual(await disabled.send(), { sent: 0 });
  assert.equal(disabled.calls.length, 0);
  assert.equal((await disabled.device({ action: 'status' })).status, 404);
  for (const missing of ['organization_members', 'stark_chat_discount_cards', 'stark_quote_discount_approvers', 'stark_quote_discount_decisions']) {
    const f = setup({ missing });
    assert.deepEqual(await f.send(), { sent: 0 });
    assert.equal(f.calls.some(q => q.table === f.table), false);
    assert.equal(f.sent.length, 0);
  }
  const stale = setup({ providerStatus: 410 });
  assert.deepEqual(await stale.send(), { sent: 0 });
  assert.deepEqual(stale.calls.at(-1).eq, [
    ['id', PROD.id], ['organization_id', stale.org], ['user_id', userId], ['origin', production], ['last_seen_at', PROD.last_seen_at],
  ]);
  const transient = setup({ providerStatus: 503 });
  assert.deepEqual(await transient.send(), { sent: 0 });
  assert.equal(transient.calls.some(q => q.action === 'delete'), false);
});

const expanded = { SETU_CHAT_MESSAGE_ALERTS_ENABLED:'1', SETU_CHAT_SUPPORT_MONITOR_ALERTS:'1',
  SETU_CHAT_PRODUCTION_PILOT_USER_IDS:[userId,supportId,otherId].join(',') };
const EXPERT_DEVICE = {...PROD, user_id:userId, message_alerts:true};
const MONITOR_DEVICE = {...PROD, user_id:supportId, id:'monitor-device',
  endpoint:'https://web.push.apple.com/fake-monitor-device', message_alerts:true};

test('Support may opt in separately; old approval-only subscriptions do not opt themselves into more categories', async () => {
  const legacy = setup({env:expanded});
  const status = await legacy.device({action:'status', endpoint});
  assert.deepEqual(status.data, {enabled:true,configured:true,messageAlerts:false});
  const f = setup({env:expanded, member:{is_internal_support:true}, devices:[]});
  const enrolled = await f.device({action:'enable',endpoint,authKey:mockKeys.auth_key,p256dh:mockKeys.p256dh});
  assert.equal(enrolled.status,200);
  assert.equal(f.calls.at(-1).values.message_alerts,true);
});

test('normal Chat alerts honor active participants, mute and independent opt-in', async () => {
  const run = (fixture) => fixture.push.sendSetuChatMessagePush(fixture.db, {
    organizationId:fixture.org, actorId:otherId, recipientIds:[userId,supportId,otherId],
    conversationId, messageId,
  });
  const f = setup({env:expanded, devices:[EXPERT_DEVICE,MONITOR_DEVICE]});
  await run(f);
  assert.deepEqual(f.sent.map(s=>s.device.endpoint),[EXPERT_DEVICE.endpoint]);
  assert.equal(f.sent[0].data.notification.navigate,production+'/setu-chat/inbox?conversation='+conversationId);
  for (const opts of [{devices:[PROD]}, {muted:true}, {recipientRows:[]}, {env:{}}]) {
    const blocked = setup({env:expanded, devices:[EXPERT_DEVICE], ...opts});
    await run(blocked);
    assert.equal(blocked.sent.length,0);
  }
});

test('Pricing Help alerts the assigned expert and named opted-in Support exactly once', async () => {
  const f=setup({env:expanded, devices:[EXPERT_DEVICE,MONITOR_DEVICE]});
  const input={organizationId:f.org, actorId:otherId, expertId:userId, conversationId,messageId};
  await f.push.sendSetuChatPricingPush(f.db,input);
  await f.push.sendSetuChatPricingPush(f.db,input);
  assert.deepEqual(f.sent.map(s=>s.data.type).sort(), ['setu_chat_pricing','setu_chat_pricing_monitor']);
  const monitor=f.sent.find(s=>s.device.endpoint===MONITOR_DEVICE.endpoint).data;
  assert.equal(monitor.notification.navigate,production+'/setu-chat/inbox');
  assert.equal(JSON.stringify(monitor).includes(messageId) || JSON.stringify(monitor).includes(conversationId),false);
});

test('Support can receive a generic quote monitor alert even without an expert device, never a card', async () => {
  const f=setup({env:expanded, devices:[MONITOR_DEVICE]});
  assert.deepEqual(await f.send(),{sent:1});
  assert.equal(f.sent[0].data.type,'setu_chat_approval_monitor');
  assert.equal(f.sent[0].data.notification.navigate,production+'/setu-chat/inbox');
  assert.equal(JSON.stringify(f.sent[0].data).includes(approvalId),false);
  const off=setup({env:{...expanded,SETU_CHAT_SUPPORT_MONITOR_ALERTS:'0'},devices:[MONITOR_DEVICE]});
  assert.deepEqual(await off.send(),{sent:0});
});
