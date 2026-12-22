const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const Module = require('node:module');
const { require: loadTs } = require('tsx/cjs/api');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const stark = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const quoteId = '7b637134-9563-4988-a46c-f0a139417636';
const leadId = 'b7b40722-7f2a-45f9-9dec-eb1be28307aa';
const issuedToken = 'starkq1_' + 'a'.repeat(43);
const pdfBytes = Buffer.from('%PDF-1.4\nexact stored customer artifact\n%%EOF');
const issued = {
  token: issuedToken, reviewUrl: `https://quote-preview.example/public/quote-review/${issuedToken}`,
  bytes: Uint8Array.from(pdfBytes), issuanceId: '31ea71ba-57a0-466e-9fd5-de5f42513baa', quoteVersionId: 'version-fixture',
};
const scopedAdmin = { admin: 'mock', from(table) {
  assert.equal(table, 'platform_support_users');
  return { select() { return this; }, eq() { return this; }, async maybeSingle() {
    return { data: platformSupport ? { user_id: 'actor-fixture' } : null, error: null };
  } };
} };
const persisted = { quote: {
  id: quoteId, quote_number: 'STARK/FIXTURE', status: 'draft', current_version_id: 'version-fixture',
  approval_required: false, industry_metadata: {},
}, lead: { id: leadId, company_name: 'TEST | Quote fixture', contact_name: '<QA>', email: 'tester@example.com' } };
const state = {
  workspace: { organization: { id: stark }, user: { id: 'actor-fixture' }, currentRoles: ['sales'], membership: { organization_id: stark, user_id: 'actor-fixture', is_active: true } },
  events: [], reviewState: 'open',
};
const quoteInput = { quoteId, leadId };
const missing = new Error('notFound fixture');
let actions, publicPdf, buyerPage, realFetch, savedReact;
let leadVisible = true, platformSupport = false;
const envKeys = ['VERCEL_ENV', 'VERCEL_GIT_COMMIT_REF', 'RESEND_API_KEY', 'RESEND_FROM_EMAIL', 'STARK_QUOTE_PREVIEW_EMAIL_ALLOWLIST'];
const oldEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

function mockFrom(table) {
  const filters = {};
  const source = {
    quotes: persisted.quote, leads: persisted.lead,
    quote_line_items: [{ id: 'line-fixture', quantity: 100, unit_price: 2, input_snapshot_json: {} }],
  };
  const query = {
    select: () => query,
    eq: (key, value) => { filters[key] = value; return query; },
    maybeSingle: async () => {
      assert.equal(filters.organization_id, stark, 'look up the quote and lead inside Stark tenant');
      if (table === 'quotes') assert.equal(filters.lead_id, leadId, 'look up the quote against its lead');
      return { data: table === 'leads' && !leadVisible ? null : source[table], error: null };
    },
    then: (resolve) => resolve({ data: source[table], error: null }),
    insert: async (row) => { assert.equal(table, 'communications'); state.events.push(['communication', row]); return { error: null }; },
    update: () => { throw new Error('Stark flow must not replace editable quote metadata'); },
  };
  return query;
}

before(() => {
  realFetch = global.fetch;
  savedReact = global.React;
  global.React = React;
  global.fetch = async (url, request) => {
    assert.equal(url, 'https://api.resend.com/emails', 'do not perform other outbound requests');
    state.events.push(['provider', JSON.parse(request.body)]);
    return Response.json({ id: 'fixture-no-delivery' });
  };
  process.env.VERCEL_ENV = 'preview';
  process.env.RESEND_API_KEY = 'fixture-not-a-credential';
  process.env.RESEND_FROM_EMAIL = 'fixture@example.com';
  process.env.STARK_QUOTE_PREVIEW_EMAIL_ALLOWLIST = 'tester@example.com';
  const realLoad = Module._load;
  Module._load = function (specifier, ...args) {
    switch (specifier) {
      case 'next/cache': return { revalidatePath: () => {} };
      case 'next/navigation': return { notFound() { throw missing; } };
      case '@/lib/supabase/server': return { createClient: async () => ({ from: mockFrom }) };
      case '@/lib/supabase/admin': return { createAdminSupabaseClient: () => scopedAdmin };
      case '@/lib/workspace/auth': return { requireWorkspace: async () => state.workspace };
      case '@/lib/verticals/capability': return { isPackagingOrganization: async () => true };
      case '@/lib/quotes/stark-quote-package.server': return { issueStarkQuoteCustomerPackage: async (input) => {
        assert.deepEqual(input, { admin: scopedAdmin, quoteId, leadId, organizationId: stark, actorId: 'actor-fixture', buyer: persisted.lead });
        state.events.push(['issue', input]); return issued;
      } };
      case '@/lib/quotes/stark-quote-issuance': {
        const real = loadTs('../../src/lib/quotes/stark-quote-issuance.ts', __filename);
        return {
          isStarkQuoteIssuanceToken: real.isStarkQuoteIssuanceToken,
          readStarkIssuedQuoteReview: async (_admin, { token }) => token !== issuedToken ? null : ({
            quoteId, quoteNumber: 'STARK/FIXTURE', quoteVersionId: issued.quoteVersionId, versionNo: 2,
            validUntil: '2026-12-20', state: state.reviewState, decisionAt: null, signerName: null,
          }),
          recordStarkIssuedQuoteEmail: async (admin, evidence) => {
            assert.equal(admin, scopedAdmin);
            state.events.push(['evidence', evidence]);
          },
        };
      }
      case '@/app/api/quotes/[quoteId]/pdf/route': return { GET: async (request, { params }) => {
        state.events.push(['public-pdf']);
        const query = new URL(request.url).searchParams;
        return params.quoteId === quoteId && query.get('token') === issuedToken
          ? new Response(pdfBytes, { headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': query.get('download') === '1' ? 'attachment' : 'inline',
          } })
          : Response.json({error: 'Quote link not found.'}, {status: 404});
      } };
      default: return realLoad.call(this, specifier, ...args);
    }
  };
  try {
    actions = loadTs('../../src/features/packaging/server/customer-review-actions.ts', __filename);
    publicPdf = loadTs('../../src/app/api/public/stark-quote-pdf/[quoteId]/route.ts', __filename);
    buyerPage = loadTs('../../src/app/quote-review/[token]/page.tsx', __filename).default;
  } finally {
    Module._load = realLoad;
  }
});

after(() => {
  global.fetch = realFetch;
  global.React = savedReact;
  for (const key of envKeys) {
    if (oldEnv[key] === undefined) delete process.env[key];
    else process.env[key] = oldEnv[key];
  }
});

test('preparing a TEST package never marks a communication sent or calls the provider', async () => {
  state.events = [];
  assert.deepEqual(await actions.preparePackagingQuoteCustomerShare(quoteInput), {
    ok: true, reviewUrl: issued.reviewUrl, testOnly: true,
    pdfUrl: `/api/quotes/${quoteId}/pdf?issuance=${issued.issuanceId}&download=1`,
  });
  assert.deepEqual(state.events.map(([name]) => name), ['issue']);
  assert.equal(persisted.quote.status, 'draft');
});

test('preview cannot issue real quotes or send to non-allowlisted addresses', async () => {
  state.events = [];
  const name = persisted.lead.company_name;
  const address = persisted.lead.email;
  try {
    persisted.lead.company_name = 'Live customer';
    assert.match((await actions.preparePackagingQuoteCustomerShare(quoteInput)).error, /TEST-prefixed/);
    assert.match((await actions.sendPackagingQuoteCustomerPackage(quoteInput)).error, /TEST-prefixed/);
    persisted.lead.company_name = name;
    persisted.lead.email = 'live@example.com';
    assert.match((await actions.sendPackagingQuoteCustomerPackage(quoteInput)).error, /internal test recipients/);
    assert.equal(state.events.length, 0);
  } finally {
    persisted.lead.company_name = name;
    persisted.lead.email = address;
  }
});

test('preview email attaches identical issued bytes and records exact provider evidence without revealing the bearer link', async () => {
  state.events = [];
  const response = await actions.sendPackagingQuoteCustomerPackage(quoteInput);
  assert.equal(response.ok, true);
  assert.equal(response.reviewUrl, issued.reviewUrl);
  const provider = state.events.find(([name]) => name === 'provider')[1];
  assert.deepEqual(provider.to, [persisted.lead.email]);
  assert.match(provider.subject, /^TEST: /);
  assert.ok(provider.html.includes(issued.reviewUrl));
  assert.ok(provider.html.includes('&lt;QA&gt;'));
  assert.equal(provider.attachments.length, 1);
  assert.equal(provider.attachments[0].filename, 'Stark-Packmate-STARK-FIXTURE.pdf');
  assert.deepEqual(Buffer.from(provider.attachments[0].content, 'base64'), pdfBytes);
  const evidence = state.events.find(([name]) => name === 'evidence')[1];
  assert.equal(evidence.issuanceId, issued.issuanceId);
  assert.equal(evidence.providerId, 'fixture-no-delivery');
  const activity = state.events.find(([name]) => name === 'communication')[1];
  assert.equal(activity.metadata.quote_version_id, issued.quoteVersionId);
  assert.ok(!JSON.stringify(activity).includes(issuedToken));
  assert.equal(persisted.quote.status, 'draft');
});

test('Stark commercial send does not accept legacy packages or non-sales roles', async () => {
  state.events = [];
  try {
    persisted.quote.industry_metadata.customer_review_token = 'legacy-fixture';
    assert.match((await actions.preparePackagingQuoteCustomerShare(quoteInput)).error, /legacy customer link/);
    assert.match((await actions.sendPackagingQuoteCustomerPackage(quoteInput)).error, /legacy customer link/);
    delete persisted.quote.industry_metadata.customer_review_token;
    state.workspace.currentRoles = ['viewer'];
    assert.match((await actions.preparePackagingQuoteCustomerShare(quoteInput)).error, /role cannot share/);
    assert.match((await actions.sendPackagingQuoteCustomerPackage(quoteInput)).error, /role cannot share/);
    assert.equal(state.events.length, 0);
  } finally {
    delete persisted.quote.industry_metadata.customer_review_token;
    state.workspace.currentRoles = ['sales'];
  }
});

test('Stark Field Sales can send and share only for a lead their session can see', async () => {
  state.events = [];
  state.workspace.currentRoles = ['field_sales'];
  try {
    assert.equal((await actions.preparePackagingQuoteCustomerShare(quoteInput)).ok, true);
    assert.equal((await actions.sendPackagingQuoteCustomerPackage(quoteInput)).ok, true);
    assert.ok(state.events.some(([kind]) => kind === 'provider'));
    state.events = [];
    leadVisible = false;
    assert.equal((await actions.preparePackagingQuoteCustomerShare(quoteInput)).ok, false);
    assert.equal((await actions.sendPackagingQuoteCustomerPackage(quoteInput)).ok, false);
    assert.deepEqual(state.events, []);
    leadVisible = true;
    platformSupport = true;
    assert.match((await actions.preparePackagingQuoteCustomerShare(quoteInput)).error, /Platform Support cannot share/);
    assert.match((await actions.sendPackagingQuoteCustomerPackage(quoteInput)).error, /Platform Support cannot share/);
    assert.deepEqual(state.events, []);
  } finally {
    leadVisible = true;
    platformSupport = false;
    state.workspace.currentRoles = ['sales'];
  }
});

test('active Support can prepare and email TEST quotes only on the Sprint 52 protected branch', async () => {
  const previous = [process.env.VERCEL_ENV, process.env.VERCEL_GIT_COMMIT_REF, persisted.lead.email,
    persisted.lead.company_name, state.workspace.currentRoles, platformSupport, state.workspace.membership];
  const branch = 'feature/s52-packaging-business-intelligence';
  try {
    platformSupport = true;
    state.workspace.currentRoles = ['support'];
    process.env.VERCEL_ENV = 'preview';
    process.env.VERCEL_GIT_COMMIT_REF = branch;
    state.events = [];
    assert.equal((await actions.preparePackagingQuoteCustomerShare(quoteInput)).ok, true);
    assert.equal((await actions.sendPackagingQuoteCustomerPackage(quoteInput)).ok, true);
    assert.deepEqual(state.events.map(([kind]) => kind).sort(), ['communication','evidence','issue','issue','provider']);
    state.events = [];
    persisted.lead.company_name = 'Not a test company';
    assert.match((await actions.preparePackagingQuoteCustomerShare(quoteInput)).error, /TEST-prefixed/);
    assert.match((await actions.sendPackagingQuoteCustomerPackage(quoteInput)).error, /TEST-prefixed/);
    persisted.lead.company_name = previous[3];
    persisted.lead.email = 'real-customer@example.com';
    assert.match((await actions.sendPackagingQuoteCustomerPackage(quoteInput)).error, /internal test recipients/);
    persisted.lead.email = previous[2];

    state.workspace.currentRoles = ['sales']; // Even an eligible role cannot override Support outside the pilot.
    for (const [environment, ref] of [['production', branch], ['preview', 'different-branch'], ['development', branch]]) {
      process.env.VERCEL_ENV = environment;
      process.env.VERCEL_GIT_COMMIT_REF = ref;
      assert.match((await actions.preparePackagingQuoteCustomerShare(quoteInput)).error, /Platform Support cannot share/);
      assert.match((await actions.sendPackagingQuoteCustomerPackage(quoteInput)).error, /Platform Support cannot share/);
    }
    process.env.VERCEL_ENV = 'preview'; process.env.VERCEL_GIT_COMMIT_REF = branch;
    state.workspace.membership = {...state.workspace.membership, is_active:false};
    assert.match((await actions.preparePackagingQuoteCustomerShare(quoteInput)).error, /role cannot share/);
    assert.deepEqual(state.events, []);
  } finally {
    const [env, ref, email, company, roles, support, membership] = previous;
    process.env.VERCEL_ENV = env;
    if (ref === undefined) delete process.env.VERCEL_GIT_COMMIT_REF;
    else process.env.VERCEL_GIT_COMMIT_REF = ref;
    persisted.lead.email=email; persisted.lead.company_name=company;
    state.workspace.currentRoles=roles; platformSupport=support; state.workspace.membership=membership;
  }
});

test('anonymous issued PDF route rejects unrelated credentials, and returns the pinned PDF bytes', async () => {
  state.events = [];
  const origin = `https://quote-preview.example/api/public/stark-quote-pdf/${quoteId}`;
  for (const query of ['', '?issuance=example', '?token=legacy', `?token=${issuedToken}&token=other`]) {
    const res = await publicPdf.GET(new Request(origin + query), { params: { quoteId } });
    assert.equal(res.status, 404);
  }
  assert.equal(state.events.length, 0);
  const response = await publicPdf.GET(new Request(`${origin}?token=${issuedToken}&download=1`), { params: { quoteId } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-disposition'), 'attachment');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), pdfBytes);
  const wrongQuote = await publicPdf.GET(new Request(`${origin}?token=${issuedToken}`), { params: { quoteId: leadId } });
  assert.equal(wrongQuote.status, 404);
});

test('buyer page uses only the pinned PDF and hides decision buttons for versions no longer open', async () => {
  state.reviewState = 'open';
  const props = { params: { token: issuedToken } };
  const current = renderToStaticMarkup(await buyerPage(props));
  assert.ok(current.includes(`/api/public/stark-quote-pdf/${quoteId}?token=${issuedToken}`));
  assert.match(current, /Approve &amp; Sign Quote/);
  assert.doesNotMatch(current, /Artwork &amp; Files|Packaging &amp; Pricing/);
  try {
    for (const [stateName, text] of [['expired', /quotation has expired/], ['superseded', /no longer open/], ['revision_requested', /revision request was recorded/]]) {
      state.reviewState = stateName;
      const archived = renderToStaticMarkup(await buyerPage(props));
      assert.match(archived, text);
      assert.doesNotMatch(archived, /Approve &amp; Sign Quote|Change my response/);
      assert.match(archived, /Download PDF/);
    }
    await assert.rejects(buyerPage({ params: { token: 'starkq1_' + 'b'.repeat(43) } }), missing);
  } finally {
    state.reviewState = 'open';
  }
});
