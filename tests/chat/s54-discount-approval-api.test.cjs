const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { require: loadTs } = require('tsx/cjs/api');
const { NextRequest } = require('next/server');

const org = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const uuid = n => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
const [asker, akshay, support, other, card, quote, lead, version] = Array.from({ length: 8 }, (_, i) => uuid(i + 1));
const fingerprint = 'f'.repeat(64);
const endpoint = 'https://crm.example.test/api/setu-chat/discount-approvals';
let route, server;
const events = [];
const state = {};
function reset(overrides = {}) {
  Object.assign(state, {
    actor: asker, org, reviewer: akshay, active: true, internalSupport: false, quoteVisible: true, leadVisible: true,
    quoteVersion: version, reviewStatus: 'pending', cap: null, decisionStatus: 'pending', firstPost: true,
    canRequest: true, pushFailure: false, ...overrides,
  });
  events.length = 0;
  Object.assign(process.env, {
    VERCEL_ENV: 'production', SETU_CHAT_PILOT_ENABLED: '0', SETU_CHAT_DISCOUNT_APPROVALS_ENABLED: '0',
    SETU_CHAT_PRODUCTION_ENABLED: '1', SETU_CHAT_DISCOUNT_APPROVALS_PRODUCTION_ENABLED: '1',
    SETU_CHAT_PRODUCTION_PILOT_USER_IDS: [asker, akshay, support].join(','),
  });
}

function query(table, boundary) {
  const filters = {};
  const q = {
    select() { return q; },
    eq(key, value) { filters[key] = value; return q; },
    or(filter) { filters.participant = filter; return q; },
    async maybeSingle() {
      assert.equal(filters.organization_id, org);
      if (table === 'stark_quote_discount_approvers') return { data: { user_id: state.reviewer } };
      if (table === 'stark_pricing_discount_policy') return { data: state.cap === null ? null : { approval_threshold_percent: state.cap } };
      if (table === 'stark_chat_discount_cards') {
        assert.equal(filters.id, card);
        return { data: filters.participant.includes(`requester_id.eq.${asker}`) || filters.participant.includes(`reviewer_id.eq.${akshay}`) ?
          { id: card, requester_id: asker, reviewer_id: akshay, quote_id: quote, lead_id: lead, posted_at: '2026-12-18T12:00:00Z',
            snapshot: { quote_number: 'Q-1', version: 4, valid_until: '2027-01-10', terms: 'Net 30',
              lines: [{ product: 'Test pouch', quantity: 2000, currency: 'INR', unit_price: 10, discount_percent: 10 }],
              raw_internal_engine: 'never returned', customer_review_token: 'never returned' } } : null };
      }
      if (table === 'stark_quote_discount_decisions') {
        assert.equal(filters.quote_id, quote);
        assert.equal(filters.id, card);
        return { data: { id: card, quote_id: quote, quote_version_id: version, source_fingerprint: fingerprint,
          status: state.decisionStatus, approval_cap: 5 } };
      }
      assert.equal(boundary, 'rls');
      if (table === 'quotes') {
        assert.equal(filters.id, quote);
        assert.equal(filters.lead_id, lead);
        return { data: state.quoteVisible ? { id: quote, current_version_id: state.quoteVersion } : null };
      }
      if (table === 'leads') {
        assert.equal(filters.id, lead);
        return { data: state.leadVisible ? { id: lead } : null };
      }
      assert.fail(`Unmocked read: ${table}`);
    },
  };
  return q;
}
const service = {
  from: table => query(table, 'service'),
  async rpc(name, args) {
    events.push([name, args]);
    assert.equal(args.p_org, org);
    assert.equal(args.p_actor, state.actor);
    if (name === 'app_s52_post_stark_chat_discount_card') {
      assert.deepEqual(args, { p_org: org, p_quote: quote, p_lead: lead, p_actor: state.actor, p_fingerprint: fingerprint });
      return { data: [{ card_id: card, reviewer_user_id: akshay, first_post: state.firstPost }] };
    }
    if (name === 'app_stark_quote_discount_review') {
      assert.equal(args.p_command, 'status');
      return { data: [{ review_status: state.reviewStatus, fingerprint }] };
    }
    if (name === 'app_s52_decide_stark_chat_discount_card') {
      assert.deepEqual(args, { p_org: org, p_card: card, p_actor: akshay, p_command: 'approve' });
      if (state.cap !== null && Number(state.cap) < 5) return { error: { code: '40001' } };
      state.reviewStatus = state.decisionStatus = 'approved';
      return { data: 'approved' };
    }
    if (name === 'app_s52_mark_stark_chat_discount_card_read') return { data: null };
    assert.fail(`Unmocked RPC: ${name}`);
  },
};

before(() => {
  const original = Module._load;
  Module._load = function (name, ...args) {
    if (name === 'server-only') return {};
    if (name === '@/lib/workspace/auth') return { getWorkspaceAccess: async () => ({
      user: state.actor ? { id: state.actor } : null,
      organization: { id: state.org },
      membership: { user_id: state.actor, organization_id: state.org, is_active: state.active, is_internal_support: state.internalSupport },
      currentRoles: ['sales'],
    }) };
    if (name === '@/lib/workspace/permissions') return { canShareStarkCustomerQuote: () => state.canRequest };
    if (name === '@/lib/supabase/service-role') return { createServiceRoleClient: () => service };
    if (name === '@/lib/supabase/server') return { createClient: async () => ({ from: table => query(table, 'rls') }) };
    if (name === '@/lib/notifications/setu-chat-push.server') return {
      sendSetuChatApprovalPush: async (db, payload) => {
        assert.equal(db, service);
        events.push(['push', payload]);
        if (state.pushFailure) throw new Error('Push unavailable');
      },
    };
    if (name === 'next/cache') return { revalidatePath: path => events.push(['revalidate', path]) };
    return original.call(this, name, ...args);
  };
  try {
    route = loadTs('../../src/app/api/setu-chat/discount-approvals/route.ts', __filename);
    server = loadTs('../../src/features/setu-chat/discount-approval.server.ts', __filename);
  } finally {
    Module._load = original;
  }
});

const get = id => route.GET(new NextRequest(endpoint + '?approval=' + encodeURIComponent(id)));
const post = (body, origin = 'https://crm.example.test', contentType = 'application/json') =>
  route.POST(new NextRequest(endpoint, { method: 'POST', body: JSON.stringify(body),
    headers: { origin, 'content-type': contentType } }));

test('production needs both Production flags; preview flags and development never arm it', async () => {
  for (const [env, core, feature] of [['production','0','1'],['production','1','0'],['development','1','1']]) {
    reset();
    Object.assign(process.env, { VERCEL_ENV: env, SETU_CHAT_PRODUCTION_ENABLED: core,
      SETU_CHAT_DISCOUNT_APPROVALS_PRODUCTION_ENABLED: feature, SETU_CHAT_PILOT_ENABLED: '1', SETU_CHAT_DISCOUNT_APPROVALS_ENABLED: '1' });
    assert.equal((await get(card)).status, 404);
    assert.deepEqual(events, []);
  }
  reset();
  Object.assign(process.env, { VERCEL_ENV: 'preview', SETU_CHAT_PILOT_ENABLED: '1' });
  assert.equal((await get(card)).status, 404);
  process.env.SETU_CHAT_DISCOUNT_APPROVALS_ENABLED = '1';
  assert.equal((await get(card)).status, 200);
});

test('only explicit exact card actions, same origin and JSON, no actor or naked approval message', async () => {
  reset({ actor: akshay });
  assert.equal((await post({ id: card, command: 'approve' }, 'https://cross.example.test')).status, 403);
  assert.equal((await post({ id: card, command: 'approve' }, 'https://crm.example.test', 'text/plain')).status, 415);
  for (const body of ['approved', { id: card, command: 'approved' }, { id: card, command: 'approve', actor: akshay },
    { id: card, command: 'approve', fingerprint }, { id: 'invalid', command: 'approve' }]) {
    assert.equal((await post(body)).status, 400);
  }
  assert.equal((await get('')).status, 404);
  assert.deepEqual(events, []);
});

test('only requester and Akshay can see the private frozen fields; only Akshay decides', async () => {
  for (const identity of [{ actor: null }, { actor: other }, { actor: support, internalSupport: true }, { actor: akshay, active: false },
    { actor: akshay, org: uuid(54) }, { actor: akshay, quoteVisible: false }, { actor: akshay, leadVisible: false },
    { actor: akshay, reviewer: other }]) {
    reset(identity);
    assert.equal((await get(card)).status, 404);
    assert.equal((await post({ id: card, command: 'approve' })).status, 404);
    assert.deepEqual(events, []);
  }
  reset();
  const response = await get(card);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const { card: saved } = await response.json();
  assert.equal(saved.version, 4);
  assert.equal(saved.terms, 'Net 30');
  assert.equal(saved.canDecide, false);
  assert.equal(saved.unread, false);
  assert.equal(saved.lines[0].unitPrice, 10);
  assert.doesNotMatch(JSON.stringify(saved), /never returned|customer_review_token|raw_internal_engine/);
  assert.equal((await post({ id: card, command: 'approve' })).status, 404);
  assert.equal(events.filter(e => e[0] === 'app_s52_decide_stark_chat_discount_card').length, 0);
  reset({ actor: akshay });
  assert.equal((await (await get(card)).json()).card.canDecide, true);
  assert.equal((await post({ id: card, command: 'approve' })).status, 200);
  assert.equal((await (await get(card)).json()).card.status, 'approved');
  assert.deepEqual(events.filter(e => e[0] === 'revalidate').map(e => e[1]), [`/leads/${lead}/quote`, '/quotes/stark-discount-approvals']);
  assert.equal(events.filter(e => e[0] === 'push').length, 0);
});

test('a superseded quote version or policy cap cannot approve an old card', async () => {
  for (const override of [{ quoteVersion: uuid(150) }, { cap: '4' }]) {
    reset({ ...override, actor: akshay });
    const { card: current } = await (await get(card)).json();
    assert.equal(current.stale, true);
    assert.equal(current.canDecide, false);
    assert.equal((await post({ id: card, command: 'approve' })).status, 409);
    assert.equal(state.decisionStatus, 'pending');
    assert.ok(!events.some(e => e[0] === 'revalidate'));
  }
});

test('first saved request alerts only the saved reviewer; retries and failure never revoke the card', async () => {
  reset({ pushFailure: true });
  assert.deepEqual(await server.requestDiscountCard(quote, lead, fingerprint), { id: card });
  assert.deepEqual(events[1], ['push', { organizationId: org, approverUserId: akshay, approvalId: card }]);
  state.firstPost = false;
  assert.deepEqual(await server.requestDiscountCard(quote, lead, fingerprint), { id: card });
  assert.equal(events.filter(e => e[0] === 'push').length, 1);
  for (const override of [{ internalSupport: true }, { canRequest: false }, { quoteVisible: false }, { leadVisible: false }]) {
    reset(override);
    assert.equal(await server.requestDiscountCard(quote, lead, fingerprint), null);
    assert.deepEqual(events, []);
  }
});
