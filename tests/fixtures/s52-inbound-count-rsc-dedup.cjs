// Run from the candidate repo root: node --import tsx tests/fixtures/s52-inbound-count-rsc-dedup.cjs
// Uses actual Next/React request caches with only synthetic identity, cache storage and RPCs.
globalThis.AsyncLocalStorage = require('async_hooks').AsyncLocalStorage;
const assert = require('node:assert/strict');
const Module = require('node:module');
const { resolve } = require('node:path');
const loadFromRoot = Module.createRequire(resolve(__dirname, '../../package.json'));
const { PassThrough } = require('node:stream');
const fixtureRequest = new AsyncLocalStorage();
const nextDir = './node_modules/next/dist/';
const React = loadFromRoot(nextDir + 'compiled/react/react.react-server.js');
const ReactDOM = loadFromRoot(nextDir + 'compiled/react-dom/react-dom.react-server.js');
const { staticGenerationAsyncStorage } = loadFromRoot(nextDir + 'client/components/static-generation-async-storage.external.js');
const originalLoad = Module._load;
const org = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const sales = '0f111111-a111-4111-8111-111111111111';
const fakePayload = (reply_now, overdue = 0) => ({
  stats: {
    actionCounts: { reply_now, follow_up: 0, waiting: 0, review: 0 },
    actionTotal: reply_now,
    actionWorkload: [{ userId: sales, assigned: reply_now, pending: reply_now }],
    overdue,
  },
});
Module._load = function (name, parent, isMain) {
  if (name === 'react') return React;
  if (name === 'react-dom') return ReactDOM;
  if (name === 'server-only') return {};
  if (name === '@/lib/workspace/auth') return {
    requireWorkspace: async () => {
      const request = fixtureRequest.getStore();
      request.auth++;
      return request.workspace;
    },
  };
  if (name === '@/lib/supabase/admin') return {
    createAdminSupabaseClient: () => ({
      rpc: async (name, args) => {
        const request = fixtureRequest.getStore();
        request.rpcs.push({ name, args });
        return request.timeout
          ? { data: null, error: { message: 'fixture statement timeout' } }
          : { data: fakePayload(args.p_assigned_user_id ? 3 : 28), error: null };
      },
    }),
  };
  if (name === '@/lib/supabase/server') return {
    createClient: () => { throw new Error('fixture never calls live client'); },
  };
  return originalLoad.call(this, name, parent, isMain);
};

const { renderToPipeableStream } = loadFromRoot(nextDir + 'compiled/react-server-dom-webpack/server.node.unbundled.js');
const { readInboundActionCounts } = loadFromRoot('./src/features/integrations/interakt/inbound-workspace.ts');
const fixtureRole = kind => ({
  organization: {
    id: kind === 'foreign' ? 'ee111111-a111-4111-8111-111111111111' : org,
    slug: kind === 'foreign' ? 'fixture-other' : 'starkpackmate',
  },
  membership: { id: 'fixture-membership' },
  user: { id: sales },
  canAccessAdmin: kind === 'owner',
  currentRoles: [kind],
});

async function doRender(kind, cacheMode, timeout = false) {
  const req = { auth: 0, rpcs: [], workspace: fixtureRole(kind), snapshots: [], keys: [], tags: [], timeout };
  const incrementalCache = {
    async fetchCacheKey(key) { req.keys.push(key); return key; },
    async get(key, options) {
      req.tags.push(...options.tags);
      if (cacheMode === 'miss') return null;
      return {
        isStale: cacheMode === 'stale',
        value: { kind: 'FETCH', data: { body: JSON.stringify(fakePayload(17, 5)) } },
      };
    },
    async set() {},
  };
  const state = { urlPathname: '/reports', incrementalCache, isStaticGeneration: false };

  async function ReportAndWidgets() {
    // Model the report's data load, then two independent sidebar/card reads
    // in the same RSC request. Calls use the actual app reader.
    const first = await readInboundActionCounts().catch(() => null);
    const widgets = await Promise.all([
      readInboundActionCounts().catch(() => null),
      readInboundActionCounts().catch(() => null),
    ]);
    req.snapshots.push(first, ...widgets);
    assert.deepEqual(first, widgets[0]);
    assert.deepEqual(first, widgets[1]);
    return React.createElement('p', null, 'count:' + String(first?.total ?? 'Unavailable'));
  }

  await fixtureRequest.run(req, () => staticGenerationAsyncStorage.run(state, async () => {
    await new Promise((resolve, reject) => {
      const stream = new PassThrough();
      stream.resume();
      stream.on('end', resolve).on('error', reject);
      renderToPipeableStream(React.createElement(ReportAndWidgets), {}, { onError: reject }).pipe(stream);
    });
    await Promise.all(Object.values(state.pendingRevalidates ?? {}));
  }));
  return req;
}

(async () => {
  const [owner, salesRequest, foreign, denied] = await Promise.all([
    doRender('owner', 'miss'),
    doRender('sales', 'miss'),
    doRender('foreign', 'miss'),
    doRender('support', 'miss'),
  ]);
  const fresh = await doRender('owner', 'fresh');
  const stale = await doRender('owner', 'stale');
  const failed = await doRender('owner', 'miss', true);
  assert.deepEqual([owner, salesRequest, foreign, denied].map(r => r.auth), [1, 1, 1, 1]);
  assert.deepEqual(
    [owner, salesRequest, foreign, denied, fresh, stale, failed].map(r => r.rpcs.length),
    [1, 1, 0, 0, 0, 1, 1],
  );
  assert.notEqual(owner.keys[0], salesRequest.keys[0]);
  assert.equal(owner.tags[0], 'stark-inbound-work:' + org);
  assert.equal(salesRequest.tags[0], owner.tags[0]);
  assert.equal(owner.rpcs[0].args.p_assigned_user_id, null);
  assert.equal(salesRequest.rpcs[0].args.p_assigned_user_id, sales);
  assert.match(owner.rpcs[0].name, /action_page$/);
  assert.equal(owner.rpcs[0].args.p_count_only, true);
  assert.deepEqual(
    [owner, salesRequest, foreign, denied, fresh, stale, failed].map(r => r.snapshots[0]?.total ?? null),
    [28, 3, null, null, 17, 17, null],
  );
  console.log('Actual Next-bundled RSC: one scoped cold RPC each for Owner and Sales; stale one refresh, warm zero; timeout null; unauthorized zero.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => { Module._load = originalLoad; });
