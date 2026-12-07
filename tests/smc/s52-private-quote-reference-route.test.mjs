import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const source = new URL('../../src/app/api/smc/quote-reference/%5BissueRef%5D/', import.meta.url);
const code = (name) => ts.transpileModule(readFileSync(new URL(name, source), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const fixture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/n9sAAAAASUVORK5CYII=', 'base64');
const id = '02400000-0000-4000-8000-000000000000';
const objectId = 'aaaabbbb-cccc-4ddd-8eee-ffffffffffff';
const org = '3327b9a7-aadb-44b0-9793-30c4045d3c92';
const anchor = 'S52-PBI-024';
const origin = 'https://smc.test';
const run = (program, imports = {}) => {
  const exports = {};
  const localRequire = (name) => name in imports ? imports[name] : require(name);
  vm.runInThisContext(`(function(require, exports) {${program}})`)(localRequire, exports);
  return exports;
};

function harness(options = {}) {
  const traces = [];
  const metadata = options.metadata ?? null;
  const stored = options.stored ?? fixture;
  const table = 'smc_s52_quote_reference';
  const buckets = { from: (name) => {
    traces.push(['bucket', name]);
    return {
      upload: async (path, bytes, settings) => {
        traces.push(['upload', path, bytes, settings]);
        return { error: null };
      },
      download: async (path) => {
        traces.push(['download', path]);
        return { data: new Blob([stored]), error: null };
      },
      remove: async (paths) => { traces.push(['remove', paths]); return { error: null }; },
    };
  } };
  const db = {
    storage: buckets,
    from(name) {
      traces.push(['table', name]);
      const filters = new Map();
      return {
        select() { return this; },
        eq(key, value) { filters.set(key, value); return this; },
        in(key, values) {
          assert.equal(name, 'sprint_issues');
          assert.equal(filters.get('organization_id'), org);
          assert.equal(filters.get('sprint_number'), 52);
          const rows = values.map(ref => ({ id, issue_ref: ref }));
          return { data: options.missingIssue ? rows.slice(1) : rows, error: null };
        },
        maybeSingle() {
          if (name === table) {
            assert.equal(filters.get('organization_id'), org);
            assert.equal(filters.get('issue_ref'), anchor);
            assert.equal(filters.get('issue_id'), id);
            return { data: metadata, error: null };
          }
          assert.equal(name, 'organization_members');
          assert.equal(filters.get('organization_id'), org);
          assert.equal(filters.get('is_active'), true);
          assert.equal(filters.get('is_internal_support'), false);
          assert.equal(filters.get('user_id'), 'user');
          return { data: options.noDirectMembership ? null : { id: 'membership' }, error: null };
        },
        then(resolve) {
          assert.equal(name, 'user_roles');
          assert.equal(filters.get('organization_member_id'), 'membership');
          return resolve({ data: [{ roles: options.role ?? { name: 'owner', organization_id: null } }], error: null });
        },
        insert(row) {
          traces.push(['insert', row]);
          return { error: options.insertError ?? null };
        },
      };
    },
  };
  const result = run(code('route.ts'), {
    './reference-input': run(code('reference-input.ts')),
    '@/lib/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: options.anonymous ? null : { id: 'user' } }, error: null }) } }) },
    '@/lib/supabase/service-role': { createServiceRoleClient: () => { traces.push(['service']); return db; } },
  });
  const req = (method, body, reqOrigin = origin) => {
    const request = new Request(origin, { method, body, headers: { origin: reqOrigin, 'content-type': 'image/png' } });
    return Object.assign(request, { nextUrl: { origin }, cookies: {
      get: () => ({ value: options.cookie ?? encodeURIComponent(JSON.stringify({ organizationId: org, userId: 'user' })) }),
    } });
  };
  const call = (method, issueRef = anchor, body, reqOrigin) => result[method](req(method, body, reqOrigin), { params: { issueRef } });
  return { call, traces };
}

test('authorization requires authenticated direct internal active ownership/admin role', async () => {
  const variants = [
    [{ anonymous: true }, 401],
    [{ cookie: 'client-workspace' }, 403],
    [{ noDirectMembership: true }, 403],
    [{ role: { name: 'member', organization_id: null } }, 403],
    [{ role: { name: 'owner', organization_id: 'not-internal' } }, 403],
  ];
  for (const [options, status] of variants) {
    const { call, traces } = harness(options);
    assert.equal((await call('HEAD')).status, status);
    assert.equal((await call('GET')).status, status);
    assert.equal((await call('POST', anchor, fixture)).status, status);
    assert.equal(traces.some(([action, name]) => action === 'bucket' || name === 'sprint_issues'), false);
    if (options.anonymous || options.cookie) assert.equal(traces.length, 0);
  }
});

test('anchor upload uses one private object and metadata and never returns a URL', async () => {
  const { call, traces } = harness();
  assert.equal((await call('HEAD')).status, 404);
  assert.equal((await call('POST', 'S52-PBI-025', fixture)).status, 404);
  assert.equal((await call('POST', anchor, fixture, 'https://other.test')).status, 403);
  const response = await call('POST', anchor, fixture);
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { attached: true });
  const uploads = traces.filter(([verb]) => verb === 'upload');
  assert.equal(uploads.length, 1);
  const [_, path, bytes, config] = uploads[0];
  assert.deepEqual(bytes, fixture);
  assert.deepEqual(config, { upsert: false, cacheControl: '0', contentType: 'image/png' });
  assert.equal(traces.find(([verb]) => verb === 'bucket')[1], 'smc-s52-quote-reference');
  const row = traces.find(([verb]) => verb === 'insert')[1];
  assert.equal(path, `${org}/${id}/${row.object_id}.png`);
  assert.equal(row.sha256, createHash('sha256').update(fixture).digest('hex'));
});

test('related issue downloads the unchanged anchor attachment through an authenticated stream', async () => {
  const metadata = { object_id: objectId, size_bytes: fixture.length, sha256: createHash('sha256').update(fixture).digest('hex') };
  const { call, traces } = harness({ metadata });
  assert.equal((await call('HEAD', 'S52-PBI-029')).status, 204);
  assert.equal(traces.some(([op]) => op === 'download'), false);
  const response = await call('GET', 'S52-PBI-029');
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), fixture);
  assert.match(response.headers.get('cache-control'), /private, no-store/);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.match(response.headers.get('content-disposition'), /^attachment;/);
  assert.equal(response.headers.get('location'), null);

  const corrupted = harness({ metadata, stored: Buffer.alloc(fixture.length) });
  assert.equal((await corrupted.call('GET', 'S52-PBI-029')).status, 503);
  const missing = harness({ metadata, missingIssue: true });
  assert.equal((await missing.call('GET', 'S52-PBI-029')).status, 404);
  assert.equal((await call('GET', 'S52-PBI-030')).status, 404);
  assert.equal((await call('POST', anchor, fixture)).status, 409);
});
