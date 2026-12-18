const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const ts = require('typescript');
const { STARK_PACKMATE_ID } = require('../../src/lib/quotes/stark-label-gst.ts');

function load(path, modules) {
  const code = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const exports = {};
  vm.runInThisContext('(function(require,exports){' + code + '})', { filename: path })(name => {
    if (name in modules) return modules[name];
    if (name === 'react/jsx-runtime') return require(name);
    throw new Error('Unexpected dependency in synthetic admin route: ' + name);
  }, exports);
  return exports;
}

const fakeUserId = 'TEST-USER';
const block = ({ children }) => React.createElement('div', null, children);
const blank = () => null;
function entry({
  orgId = STARK_PACKMATE_ID, memberOrgId = orgId, role = 'owner', support = false,
  active = true, memberUser = fakeUserId, verified = false, adminAccess = role === 'owner' || role === 'admin',
} = {}) {
  const context = {
    user: { id: fakeUserId }, organization: { id: orgId, name: 'TEST tenant' }, currentRoles: [role],
    canAccessAdmin: adminAccess,
    membership: { user_id: memberUser, organization_id: memberOrgId, is_active: active, is_internal_support: support },
  };
  let supportVerified = verified;
  const verificationChecks = [];
  const modules = { '@/lib/workspace/auth': { requireAdminWorkspace: async () => context },
    '@/lib/quotes/stark-label-gst': { STARK_PACKMATE_ID },
    '@/lib/workspace/platform-support': { isVerifiedPlatformSupport: async userId => {
      verificationChecks.push(userId);
      if (supportVerified instanceof Error) throw supportVerified;
      return supportVerified;
    } } };
  let record;
  const writes = [];
  const audit = [];
  const reads = [];
  const admin = { from(name) {
    assert.equal(name, 'stark_quote_document_settings');
    return {
      select(columns) { return { eq(key, value) {
        assert.equal(key, 'organization_id'); assert.equal(value, STARK_PACKMATE_ID);
        return { async maybeSingle() { reads.push(columns); return { data: record, error: null }; } };
      } }; },
      insert(row) { return { select() { return { async maybeSingle() {
        if (record) return { data: null, error: { code: '23505' } };
        assert.equal(row.organization_id, STARK_PACKMATE_ID);
        record = row; writes.push(row);
        return { data: { updated_at: record.updated_at }, error: null };
      } }; } }; },
      update(row) {
        const filters = {};
        const chain = { eq(key, val) { filters[key] = val; return chain; }, select() { return chain; },
          async maybeSingle() {
            assert.equal(filters.organization_id, STARK_PACKMATE_ID);
            if (record?.updated_at !== filters.updated_at) return { data: null, error: null };
            record = {...record, ...row}; writes.push(row);
            return { data: { updated_at: record.updated_at }, error: null };
          },
        };
        return chain;
      },
    };
  } };
  const actions = load('src/features/admin/server/stark-quote-settings-actions.ts', {
    ...modules, 'next/cache': { revalidatePath() {} }, '@/lib/auditLog': { writeAuditLog: async entry => audit.push(entry) },
    '@/lib/supabase/admin': { createAdminSupabaseClient: () => admin },
  });
  const form = load('src/features/admin/components/stark-quote-settings-form.tsx', {
    'react-dom': { useFormState: () => [{}, '#synthetic-save'], useFormStatus: () => ({ pending: false }) },
    '@/features/admin/server/stark-quote-settings-actions': actions,
  });
  const query = {
    select() { return this; }, eq() { return this; }, or() { return this; }, order() { return this; },
    maybeSingle() { return this; }, then(resolve) { resolve({ data: [], count: 0, error: null }); },
  };
  const { default: page } = load('src/app/(app)/admin/organization/page.tsx', {
    ...modules, '@/lib/env': { hasSupabaseEnv: true }, '@/lib/supabase/server': { createClient: async () => ({ from: () => query }) },
    '@/components/ui/fa-icon': { FaIcon: blank }, '@/components/ui/state-message': { StateMessage: blank },
    '@/components/ui/country-flag-pill': { CountryFlagPill: blank },
    '@/features/admin/components/admin-settings-shell': { AdminSettingsShell: block },
    '@/features/admin/components/admin-ui-kit': {
      KitNextStep: blank, KitSectionCard: ({ id, title, children }) => React.createElement('section', { id }, title, children),
    },
    '@/features/admin/components/brand-color-controls': { BrandColorControls: blank },
    '@/features/admin/components/country-flag-select': { CountryFlagSelect: blank },
    '@/features/admin/components/stark-quote-settings-form': form,
    '@/features/admin/server/nav-signals': { getAdminNavSignals: async () => ({ dots: {} }) },
    '@/features/admin/server/organization-profile-actions': { updateOrganizationProfileV2: '#synthetic-save-organization' },
    '@/features/admin/server/stark-quote-settings-actions': actions,
    '@/features/admin/view-model': { buildAdminUsersViewModel: () => ({ summary: { totalUsers: 0 } }) },
  });
  return { actions, page: async () => renderToStaticMarkup(await page({})), writes, reads, audit, verificationChecks, setVerification: value => { supportVerified = value; } };
}

const quoteSettings = (confirmed = true) => {
  const data = new FormData();
  data.set('bank_name','TEST BANK');
  data.set('account_name','TEST BUSINESS');
  data.set('account_number','TEST-0000');
  data.set('currency','INR');
  if (confirmed) data.set('bank_publication_confirmed','on');
  return data;
};

test('organization entry shows a matching shortcut and explains bank text disclosure versus approval QR', async () => {
  const h = entry();
  const html = await h.page();
  assert.match(html, /href="#stark-quote-settings"[^>]*>Quotation bank details/);
  assert.match(html, /id="stark-quote-settings"/);
  assert.match(html, /name="account_number"/);
  assert.match(html, /appear as text on quotation PDFs that use this currency/);
  assert.match(html, /does not create a payment QR/);
  assert.doesNotMatch(html, /name="(?:upi_id|payment_qr)"/);
  assert.equal((await h.actions.saveStarkQuoteSettings({}, quoteSettings(false))).status, 'error');
  assert.equal(h.writes.length, 0);
  assert.equal((await h.actions.saveStarkQuoteSettings({}, quoteSettings())).status, 'saved');
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].config.bank.currency, 'INR');
  assert.equal(h.writes[0].config.bank.account_number, 'TEST-0000');
  assert.match(await h.page(), /TEST-0000/);
  assert.deepEqual(h.audit[0].payload, { source: 'stark_quote_document_settings' });
  assert.doesNotMatch(JSON.stringify(h.audit), /TEST-0000|TEST BANK/);
  const stale = quoteSettings();
  stale.set('revision', '2000-01-01T00:00:00.000Z');
  assert.match((await h.actions.saveStarkQuoteSettings({}, stale)).message, /Reload/);
  const invalid = quoteSettings();
  invalid.set('ifsc', 'invalid');
  assert.match((await h.actions.saveStarkQuoteSettings({}, invalid)).message, /Check the format/);
  assert.equal(h.writes.length, 1);
});

test('private settings and write stay inaccessible to support, sales, inactive, mismatched and other tenant sessions', async () => {
  for (const scenario of [
    {support:true}, {support:true, verified:new Error('Registry unavailable')}, {role:'sales', verified:true},
    {support:true, verified:true, adminAccess:false}, {orgId:'other-tenant', support:true, verified:true},
    {memberOrgId:'other-tenant', support:true, verified:true}, {active:false, support:true, verified:true},
    {memberUser:'other-user', support:true, verified:true},
  ]) {
    const h = entry(scenario);
    assert.doesNotMatch(await h.page(), /name="account_number"|href="#stark-quote-settings"/);
    assert.equal(await h.actions.getStarkQuoteSettings(), null);
    assert.equal((await h.actions.saveStarkQuoteSettings({}, quoteSettings())).status, 'error');
    assert.equal(h.reads.length, 0);
    assert.equal(h.writes.length, 0);
  }
  assert.equal((await entry({role:'admin'}).actions.saveStarkQuoteSettings({}, quoteSettings())).status, 'saved');
});

test('verified Stark support with admin access can edit dispatch and bank settings; save rechecks access and audits the actual actor', async () => {
  const h = entry({ role:'admin', support:true, verified:true });
  const html = await h.page();
  assert.match(html, /name="dispatch_lines"/);
  assert.match(html, /name="account_number"/);
  assert.match(html, /verified support working in Stark Packmate/);
  const data = quoteSettings();
  data.set('dispatch_lines', 'TEST Dispatch Address');
  assert.equal((await h.actions.saveStarkQuoteSettings({}, quoteSettings(false))).status, 'error');
  assert.equal((await h.actions.saveStarkQuoteSettings({}, data)).status, 'saved');
  assert.deepEqual(h.writes[0].config.dispatch_lines, ['TEST Dispatch Address']);
  assert.equal(h.writes[0].updated_by, fakeUserId);
  assert.equal(h.audit[0].actorUserId, fakeUserId);
  assert.deepEqual(h.audit[0].payload, {source:'stark_quote_document_settings'});
  assert.ok(h.verificationChecks.length >= 3);
  assert.ok(h.verificationChecks.every(id => id === fakeUserId));
  h.setVerification(false);
  data.set('revision', h.writes[0].updated_at);
  assert.equal((await h.actions.saveStarkQuoteSettings({}, data)).status, 'error');
  assert.doesNotMatch(await h.page(), /name="account_number"|href="#stark-quote-settings"/);
  assert.equal(h.writes.length, 1);
});
