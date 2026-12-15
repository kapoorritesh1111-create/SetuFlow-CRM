const assert = require('node:assert/strict');
const Module = require('node:module');
const { test } = require('node:test');

const tenant = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const otherTenant = '11111111-1111-4111-8111-111111111111';
const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const reportTZ = 'Asia/Kolkata';
const now = new Date('2026-12-08T10:00:00.000Z');
const reportStart = '2026-11-30T18:30:00.000Z';
process.env.SETU_PACKAGING_BI_ORGANIZATIONS = tenant;
process.env.SETU_PACKAGING_BI_REPORTING_CONFIG = JSON.stringify({ [tenant]: { timeZone: reportTZ } });

const stages = [
  { id: 'won-1', pipeline_id: 'primary', is_won: true },
  { id: 'won-2', pipeline_id: 'primary', is_won: true },
  { id: 'not-won', pipeline_id: 'primary', is_won: false },
];
const stageHistory = (id, lead_id, changed_at, from_stage_id = 'open', to_stage_id = 'won-1', organization_id = tenant) =>
  ({ id, lead_id, changed_at, from_stage_id, to_stage_id, organization_id });

function actualFixture() {
  return {
    org_module_grants: ['analytics', 'full_crm'].map(module_key => ({ module_key, enabled: true, organization_id: tenant })),
    client_entitlement_profiles: [{ organization_id: tenant, vertical_key: 'packaging' }],
    pipelines: [{ id: 'primary', organization_id: tenant }, { id: 'foreign', organization_id: otherTenant }],
    pipeline_stages: stages,
    lead_stage_history: [
      stageHistory('001', 'old', '2026-11-27T10:00:00.000Z'),
      stageHistory('002', 'old', '2026-12-04T10:00:00.000Z'),
      stageHistory('003', 'at-boundary', reportStart),
      stageHistory('004', 'mid-month', '2026-12-07T10:00:00.000Z'),
      stageHistory('005', 'mid-month', '2026-12-07T11:00:00.000Z', 'won-1', 'won-2'),
      stageHistory('006', 'same-stage-class', '2026-12-07T11:00:00.000Z', 'won-1', 'won-2'),
      stageHistory('007', 'reached-other-stage', '2026-12-07T11:00:00.000Z', 'open', 'not-won'),
      stageHistory('008', 'foreign-customer', '2026-12-07T11:00:00.000Z', 'open', 'won-1', otherTenant),
      stageHistory('009', 'not-in-window', now.toISOString()),
    ],
    leads: [
      { id: 'lead-old', organization_id: tenant, company_name: 'Older not-Won record', lead_type: 'buyer' },
      { id: 'lead-open', organization_id: tenant, company_name: 'Still Open', lead_type: 'buyer' },
      { id: 'lead-supplier', organization_id: tenant, company_name: 'Supplier', lead_type: 'supplier' },
      { id: 'foreign-lead', organization_id: otherTenant, company_name: 'Foreign company', lead_type: 'buyer' },
    ],
  };
}

let activeWorkspace;
let tables;
let failRead;
let infinitePages;
let reads;

function reset() {
  activeWorkspace = {
    user: { id: owner }, organization: { id: tenant, name: 'Test Packaging' },
    membership: { organization_id: tenant, user_id: owner, is_active: true }, currentRoles: ['owner'],
  };
  tables = actualFixture();
  failRead = undefined;
  infinitePages = 0;
  reads = [];
}

const client = {
  from(table) {
    const filters = [];
    let head = false, single = false, limit = Infinity, signal;
    return {
      select(_columns, options) { head = !!options?.head; return this; },
      eq(key, value) { filters.push(['eq', key, value]); return this; },
      in(key, value) { filters.push(['in', key, value]); return this; },
      gt(key, value) { filters.push(['gt', key, value]); return this; },
      lt(key, value) { filters.push(['lt', key, value]); return this; },
      order() { return this; },
      limit(value) { limit = value; return this; },
      maybeSingle() { single = true; return this; },
      abortSignal(value) { signal = value; return this; },
      then(resolve, reject) {
        reads.push({ table, filters, head, signal });
        if (!(table in tables)) return Promise.reject(new Error('Unexpected DB read: ' + table)).then(resolve, reject);
        if (table === failRead) return Promise.resolve({ data: null, error: new Error('Synthetic source failed') }).then(resolve, reject);
        if (table === 'lead_stage_history' && infinitePages !== -1 && infinitePages > 0) {
          return Promise.resolve({
            data: [stageHistory('p' + String(infinitePages++).padStart(5, '0'), 'lead-infinite', '2026-12-07T10:00:00.000Z')],
            error: null,
          }).then(resolve, reject);
        }
        const rows = tables[table].filter(row => filters.every(([op, col, value]) => {
          if (op === 'eq') return row[col] === value;
          if (op === 'in') return value.includes(row[col]);
          if (op === 'gt') return row[col] > value;
          if (op === 'lt') return row[col] < value;
          return false;
        })).sort((a, b) => String(a.id).localeCompare(String(b.id))).slice(0, limit);
        return Promise.resolve({ data: head ? null : single ? rows[0] ?? null : rows, count: rows.length, error: null }).then(resolve, reject);
      },
    };
  },
};

const originalLoad = Module._load;
Module._load = function(specifier, parent, isMain) {
  if (specifier === 'server-only') return {};
  if (specifier === '@/lib/env') return { hasSupabaseEnv: true };
  if (specifier === '@/lib/workspace/auth') return { getWorkspaceAccess: async () => activeWorkspace };
  if (specifier === '@/lib/supabase/server') return { createClient: async () => client };
  if (specifier === '@/features/integrations/interakt/inbound-workspace') return {};
  if (specifier === '@/lib/queries/products') return {};
  if (specifier === '@/lib/setu-guru/trial-coach') return { resolveTrialCoachContext: async () => null };
  if (specifier === '@/lib/setu-guru/telemetry') return {};
  return originalLoad.call(this, specifier, parent, isMain);
};
const { POST } = require('../src/app/api/setu-guru/org-search-v2/route.ts');
const { POST: legacyPost } = require('../src/app/api/setu-guru/org-search/route.ts');
const { classifyFilteredLeadCount } = require('../src/lib/setu-guru/lead-count-intent.ts');
Module._load = originalLoad;

function ask(question, extra = {}, handler = POST) {
  return handler(new Request('https://crm.example.invalid/api/setu-guru/org-search', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question, ...extra }),
  }));
}

test('both request paths use the dated, tenant-scoped first-win report, not a generic CRM count', async context => {
  context.mock.timers.enable({ apis: ['Date'], now });
  for (const handler of [POST, legacyPost]) {
    reset();
    const response = await ask('How many leads are Won this month?', { organizationId: otherTenant, mode: 'workflow_status' }, handler);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const body = await response.json();
    assert.equal(body.metrics.count, 2);
    assert.match(body.answer, /2 first recorded sales wins · Current month \(Asia\/Kolkata\)/);
    assert.match(body.actionHref, /^\/reports\?biPeriod=this_month&.*biMetric=salesWon/);
    assert.deepEqual(body.rows, []);
    assert.ok(!reads.some(row => ['leads','calendar_events','quotes','lead_intake_staging','lead_intake_inquiries'].includes(row.table)));
    const history = reads.filter(row => row.table === 'lead_stage_history');
    assert.ok(history.length >= 2);
    for (const row of history) {
      assert.ok(row.filters.some(f => f[0] === 'eq' && f[1] === 'organization_id' && f[2] === tenant));
      assert.ok(row.filters.some(f => f[0] === 'lt' && f[1] === 'changed_at' && f[2] === now.toISOString()));
      assert.ok(row.signal instanceof AbortSignal);
    }
  }
});

test('dates with extra qualifiers fail closed with a useful link and no DB queries or numeric totals', async () => {
  reset();
  for (const q of [
    'How many leads were won this month for Anita?',
    'How many leads are Won this month and were created last quarter?',
    'How many inbound leads are won this month?',
    'How many leads were lost last month?',
    'Lead count from IndiaMART',
    'How many leads named Ayana?',
    'How many leads are not Won this year?',
  ]) {
    const { answer, actionHref, metrics } = await (await ask(q)).json();
    assert.match(answer, /couldn't verify a count with all those filters/i, q);
    assert.equal(metrics, undefined, q);
    assert.match(actionHref, /^\/(leads|reports)/, q);
  }
  assert.equal(reads.length, 0);
});

test('missing visibility, scope, entitlement, or complete fact source never becomes a numeric zero', async context => {
  context.mock.timers.enable({ apis: ['Date'], now });
  reset();
  activeWorkspace.membership = null;
  assert.equal((await ask('How many leads were won this month?')).status, 401);
  assert.equal(reads.length, 0);

  reset();
  activeWorkspace.currentRoles = ['sales'];
  activeWorkspace.membership.is_internal_support = true;
  const assigned = await (await ask('How many leads were won this month?')).json();
  assert.equal(assigned.metrics, undefined);
  assert.equal(reads.length, 0);

  reset();
  tables.org_module_grants = tables.org_module_grants.filter(row => row.module_key !== 'analytics');
  const unentitled = await (await ask('How many leads were won this month?')).json();
  assert.equal(unentitled.metrics, undefined);
  assert.equal(reads.some(row => row.table === 'lead_stage_history'), false);

  reset();
  failRead = 'lead_stage_history';
  const failed = await (await ask('How many leads were won this month?')).json();
  assert.equal(failed.metrics, undefined);
  assert.match(failed.answer, /couldn't verify/i);

  reset();
  infinitePages = 1;
  const budgetExceeded = await (await ask('How many leads were won this month?')).json();
  assert.equal(budgetExceeded.metrics, undefined);
  assert.equal(reads.filter(row => row.signal !== undefined).length, 24);
  assert.match(budgetExceeded.actionHref, /biMetric=salesWon/);

  reset();
  tables.lead_stage_history = [];
  const empty = await (await ask('How many leads were won this month?')).json();
  assert.equal(empty.metrics.count, 0);
  assert.match(empty.answer, /0 first recorded sales wins/);
});

test('valid unfiltered organization, buyer, and supplier queries retain the existing count and scope', async () => {
  for (const [q, expected] of [['How many leads are there?', 3], ['How many buyers do I have?', 2], ['What is our supplier count?', 1]]) {
    reset();
    const body = await (await ask(q)).json();
    assert.equal(body.metrics.count, expected);
    assert.ok(reads.every(row => row.table === 'leads'));
  }
  reset();
  const filterBody = await (await ask('How many leads are there?', { term: 'Anita' })).json();
  assert.match(filterBody.answer, /couldn't verify/i);
  assert.equal(reads.length, 0);
});

test('first-win grammar is constrained and does not intercept unrelated workflow questions', () => {
  assert.equal(classifyFilteredLeadCount('Please show me how many leads did we win last quarter')?.kind, 'first-wins');
  assert.equal(classifyFilteredLeadCount('Won leads count this month?')?.kind, 'first-wins');
  assert.equal(classifyFilteredLeadCount('How many leads are in my organization?'), null);
  assert.equal(classifyFilteredLeadCount('How many orders did this lead submit?'), null);
  assert.equal(classifyFilteredLeadCount('Check this order status for the buyer lead'), null);
  assert.equal(classifyFilteredLeadCount('How many products are missing HSN codes?'), null);
});
