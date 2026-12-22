import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { canOpenStarkOwnerBrief } from '../../src/features/packaging-intelligence/owner-brief';
import { resolveOwnerDashboardQuery } from '../../src/features/packaging-intelligence/owner-dashboard-query';
import { OwnerApprovalMix, OwnerOverview, OwnerTrend, OwnerQueues, OwnerInbound, OwnerPeople, OwnerProducts, OwnerRatings } from '../../src/features/packaging-intelligence/components/packaging-owner-dashboard-view';
import { PackagingOwnerDashboardPeriod } from '../../src/features/packaging-intelligence/components/packaging-owner-dashboard-period';
import { resolvePackagingVisibility } from '../../src/lib/reporting/packaging-record-scope';
import { summarizePackagingCurrentRoleActivity } from '../../src/lib/reporting/packaging-scorecard';
import { canViewStarkSalesRatings } from '../../src/lib/reporting/stark-sales-ratings';

const stark = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const other = '3327b9a7-aadb-44b0-9793-30c4045d3c92';
const user = 'd38fcabd-d08f-4241-8e1a-6dc3e064a75f';
const id = (label: string) => label;
const query = 'biPeriod=custom&biCompare=previous&biStart=2026-12-01&biEnd=2026-12-14';

test('Stark owner and corporate admin gates preserve assigned/no-access, never expose ratings to admin or Support', () => {
  const scope = (organizationId: string, roles: string[], support: boolean, active = true) => resolvePackagingVisibility({
    organizationId, userId: user, configuredOrganizationIds: [stark, other], roles,
    membership: { organization_id: organizationId, user_id: user, is_active: active, is_internal_support: support },
  });
  assert.equal(canOpenStarkOwnerBrief(stark, true), true);
  assert.equal(canOpenStarkOwnerBrief(other, true), false);
  assert.equal(canOpenStarkOwnerBrief(stark, false), false);
  assert.equal(scope(stark, ['owner'], false)?.tier, 'corporate');
  assert.equal(scope(stark, ['admin'], true)?.tier, 'corporate');
  assert.equal(scope(stark, ['support'], true)?.tier, 'assigned');
  assert.equal(scope(stark, ['sales'], false), null);
  assert.equal(scope(stark, ['field_sales'], false), null);
  assert.equal(scope(stark, ['owner'], false, false), null);
  assert.equal(canViewStarkSalesRatings(stark, ['owner'], true, false), true);
  assert.equal(canViewStarkSalesRatings(stark, ['admin'], true, false), false);
  assert.equal(canViewStarkSalesRatings(stark, ['owner'], true, true), false);
  assert.equal(canViewStarkSalesRatings(other, ['owner'], true, false), false);
});

test('only verified active Stark Support may use the Owner dashboard read scope', () => {
  const base = {
    organizationId: stark, userId: user, configuredOrganizationIds: [stark, other], roles: ['support'],
    membership: { organization_id: stark, user_id: user, is_active: true, is_internal_support: true },
  };
  assert.equal(resolvePackagingVisibility(base)?.tier, 'assigned');
  assert.equal(resolvePackagingVisibility({...base, verifiedStarkOwnerDashboardSupport:true})?.tier, 'corporate');
  assert.equal(resolvePackagingVisibility({...base, verifiedStarkOwnerDashboardSupport:false})?.tier, 'assigned');
  assert.equal(resolvePackagingVisibility({...base, verifiedStarkOwnerDashboardSupport:true,
    organizationId:other,membership:{...base.membership,organization_id:other}})?.tier, 'assigned');
  for (const membership of [{...base.membership,is_active:false},{...base.membership,is_internal_support:false},{...base.membership,user_id:other}]) {
    assert.equal(resolvePackagingVisibility({...base,membership,verifiedStarkOwnerDashboardSupport:true}),null);
  }
  assert.equal(canViewStarkSalesRatings(stark, ['owner'], true, true), false);
  const loader=readFileSync('src/lib/reporting/packaging-kpi-source.ts','utf-8');
  assert.match(loader,/await isVerifiedPlatformSupport\(workspace.user.id\)/);
  assert.match(loader,/purpose === 'view' \? access : undefined/);
  assert.match(loader,/allowExports: !verifiedStarkOwnerDashboardSupport/);
});

test('desktop home, direct owner brief and the mobile owner route wire to the same focused view', () => {
  for (const [file, route] of [
    ['src/app/(app)/dashboard/page.tsx', '/dashboard'],
    ['src/app/(app)/dashboard/owner-brief/page.tsx', '/dashboard/owner-brief'],
    ['src/app/(mobile)/mobile/owner/page.tsx', '/mobile/owner'],
  ]) {
    const source = readFileSync(file, 'utf-8');
    assert.match(source, new RegExp(`renderPackagingOwnerDashboard\\(workspace, searchParams, '${route}'\\)`));
    assert.match(source, /canOpenStarkOwnerBrief\(/);
  }
});

test('filters preserve civil dates without importing a record filter or tenant from the URL', () => {
  const result = resolveOwnerDashboardQuery({
    ownerView: 'people', ownerPerson: ['one', 'two'], biPeriod: 'custom', biCompare: 'previous', biStart: '2026-12-01', biEnd: '2026-12-14',
    organizationId: other, biEmployee: user, biPriorStart: ['2026-11-01'],
  }, true);
  assert.equal(result.view, 'people');
  assert.deepEqual(result.requestedPeople, ['one', 'two']);
  assert.equal(result.dateParams.toString(), query);
  assert.equal(resolveOwnerDashboardQuery({ ownerView: 'ratings' }, false).view, 'overview');
  assert.equal(resolveOwnerDashboardQuery({ ownerView: 'ratings' }, true).view, 'ratings');
});

test('report controls have visible From/To and optional custom comparison on the mobile entry', () => {
  const props = { action: '/mobile/owner' as const, view: 'people' as const,
    start: '2026-12-01', end: '2026-12-14', priorStart: '2026-11-01', priorEnd: '2026-11-14', selectedPeople: [user] };
  const custom = renderToStaticMarkup(<PackagingOwnerDashboardPeriod {...props} preset="custom" comparison="custom" />);
  for (const name of ['biStart', 'biEnd', 'biPriorStart', 'biPriorEnd', 'ownerPerson']) assert.match(custom, new RegExp(`name="${name}"`));
  assert.match(custom, /action="\/mobile\/owner"/);
  assert.doesNotMatch(renderToStaticMarkup(<PackagingOwnerDashboardPeriod {...props} preset="rolling_28" comparison="none" />), /name="biPriorStart"/);
});

test('owner opens on Last 7 Days with no comparison, and common presets stay available on desktop and mobile', () => {
  const defaults = resolveOwnerDashboardQuery(undefined, true).dateParams;
  assert.equal(defaults.get('biPeriod'), 'rolling_7');
  assert.equal(defaults.get('biCompare'), 'none');
  assert.equal(resolveOwnerDashboardQuery({ biPeriod: 'last_quarter' }, true).dateParams.get('biPeriod'), 'last_quarter');
  for (const action of ['/dashboard', '/mobile/owner'] as const) {
    const html = renderToStaticMarkup(<PackagingOwnerDashboardPeriod action={action} view="overview" preset="rolling_7"
      comparison="none" start={null} end={null} priorStart={null} priorEnd={null} selectedPeople={[]} />);
    assert.match(html, /value="rolling_7" selected="">Last 7 days/);
    for (const option of ['this_month', 'last_month', 'today', 'yesterday', 'this_week', 'last_week', 'rolling_28', 'this_quarter', 'last_quarter', 'ytd', 'custom']) {
      assert.match(html, new RegExp(`value="${option}"`));
    }
    assert.doesNotMatch(html, /name="bi(Start|End|PriorStart|PriorEnd)"/);
  }
});

const current = {
  inquiriesStarted: { status: 'available', count: 27 },
  inboundQualified: { status: 'available', count: 0 },
  salesWon: { status: 'unavailable', reason: 'source' },
  inboundSalesWon: { status: 'available', count: 0 },
};
const actorCounts = { inquiryQualified: 0, quoteCreated: 1, firstWin: null };
const report = {
  summary: {
    current, comparison: { ...current, inquiriesStarted: { status: 'available', count: 7 } },
    providers: [{ label: 'Interakt', count: 27 }],
    scorecard: { rows: ['Person One', 'Person Two', 'Person Three'].map(label => ({ label, userId: id(label), counts: actorCounts })), unattributed: actorCounts },
  },
  commercial: { confirmedSendFacts: [], previousConfirmedSendCount: 0, products: { status: 'partial', rows: [{ familyId: 'fixture-family', name: 'Three-side seal', quotedQuotes: 4 }] } },
};

test('company figures use real fact statuses, not fake revenue; send comparisons distinguish zero', () => {
  const html = renderToStaticMarkup(<OwnerOverview report={report as never} dateQuery={query} />);
  for (const value of ['Company at a glance', 'Inbound inquiries', 'Inbound leads qualified', 'Quotes sent', 'First sales wins', 'Prior: 7', 'Prior: 0', 'biEvidence=quoteSends', 'Unavailable', '27']) assert.ok(html.includes(value), value);
  assert.match(html, />0<\/strong>/);
  assert.doesNotMatch(html, /Quotations created/);
});

test('inbound/source and product drilldowns keep the reporting period and disclose what is measured', () => {
  const inbound = renderToStaticMarkup(<OwnerInbound report={report as never} dateQuery={query} />);
  const products = renderToStaticMarkup(<OwnerProducts report={report as never} dateQuery={query} />);
  assert.match(inbound, /Interakt/);
  assert.match(inbound, /recorded intake provider/);
  assert.match(inbound, /biStart=2026-12-01/);
  assert.match(products, /Three-side seal/);
  assert.match(products, /biProductFamily=fixture-family/);
  assert.match(products, /Partial coverage/);
});

test('people multi-select shows only selected data rows and never falls back on a bad selection', () => {
  const people = (selected: string[], staleSelection: boolean) => renderToStaticMarkup(
    <OwnerPeople report={report as never} dateQuery={query} path="/dashboard" selected={selected} staleSelection={staleSelection} />);
  const filtered = people([id('Person One'), id('Person Two')], false);
  assert.match(filtered, /<th[^>]+>Person One<\/th>/);
  assert.match(filtered, /<th[^>]+>Person Two<\/th>/);
  assert.doesNotMatch(filtered, /<th[^>]+>Person Three<\/th>/);
  assert.doesNotMatch(filtered, /Actor not identified/);
  assert.match(people([], true), /role="alert"/);
  assert.doesNotMatch(people([], true), /<table/);
  assert.match(people([], false), /Actor not identified/);
});

test('roles have disjoint approval counts including dual-role staff; unknown discount is not zero', async () => {
  const rows = [
    { userId: 'a', label: 'Test Sales', roleLabel: 'Sales', approved: 0, withoutDiscount: 0, withDiscount: 0, unknownDiscount: 0, withoutDiscountRate: null },
    { userId: 'b', label: 'Test Dual', roleLabel: 'Sales · Field Sales', approved: 1, withoutDiscount: 0, withDiscount: 0, unknownDiscount: 1, withoutDiscountRate: null },
  ];
  const html = renderToStaticMarkup(await OwnerRatings({ ratingRows: Promise.resolve(rows) }));
  assert.match(html, /0 approved/);
  assert.match(html, /1 approved/);
  assert.match(html, /1 unknown/);
  assert.match(html, /shown separately/);
  assert.match(renderToStaticMarkup(await OwnerRatings({ ratingRows: Promise.resolve(null) })), /Role totals unavailable/);
});

test('staff role activity uses current membership, does not infer historical roles, and keeps true zero separate from missing', async () => {
  const activity = summarizePackagingCurrentRoleActivity({
    rows: [
      { userId: 'a', counts: { inquiryQualified: 1, quoteCreated: 3, firstWin: null } },
      { userId: 'b', counts: { inquiryQualified: 0, quoteCreated: 4, firstWin: null } },
      { userId: 'c', counts: { inquiryQualified: 0, quoteCreated: 1, firstWin: null } },
    ],
    supportRows: [{ userId: 's', counts: { inquiryQualified: 9, quoteCreated: 9, firstWin: null } }],
    totals: { inquiryQualified: 10, quoteCreated: 18, firstWin: null },
    unattributed: { inquiryQualified: 0, quoteCreated: 1, firstWin: null },
  } as never, [
    { userId: 'a', roles: ['sales', 'sales'] }, { userId: 'b', roles: ['field sales', 'sales'] }, { userId: 'd', roles: ['design'] },
  ]);
  assert.deepEqual(activity, [
    { role: 'Actor not identified', counts: { inquiryQualified: 0, quoteCreated: 1, firstWin: null } },
    { role: 'Design', counts: { inquiryQualified: 0, quoteCreated: 0, firstWin: null } },
    { role: 'Field Sales + Sales', counts: { inquiryQualified: 0, quoteCreated: 4, firstWin: null } },
    { role: 'Role not verified', counts: { inquiryQualified: 0, quoteCreated: 1, firstWin: null } },
    { role: 'Sales', counts: { inquiryQualified: 1, quoteCreated: 3, firstWin: null } },
  ]);
});

test('trend does not connect across missing days, distinguishes zero from unknown, and includes accessible values', () => {
  const html = renderToStaticMarkup(<OwnerTrend label="Inquiries" comparison={false} trend={{metric:'inquiriesStarted',points:[
    {label:'Monday',current:1,comparison:null},{label:'Tuesday',current:null,comparison:null},{label:'Wednesday',current:0,comparison:null},
  ]}} />);
  assert.ok(/d=" M42,29 M592,157"/.test(html));
  assert.match(html, /Tuesday<\/th><td>Unavailable<\/td>/);
  assert.match(html, /Wednesday<\/th><td>0<\/td>/);
  assert.doesNotMatch(html, /Comparison period/);
});

test('unassigned inbox has a link without a fabricated total; quote follow-up does not masquerade as a buyer count', async () => {
  const html = renderToStaticMarkup(await OwnerQueues({report:report as never,counts:Promise.resolve(null)}));
  assert.match(html,/href="\/leads\/inbound\?inbox=unassigned"/);
  assert.match(html,/Unassigned inbound<\/span><span[^>]+>Open inbox/);
  assert.doesNotMatch(html,/waiting on buyer/i);
  const unavailable = renderToStaticMarkup(await OwnerApprovalMix({ratingRows:Promise.resolve(null),ratingsHref:'/dashboard?ownerView=ratings'}));
  assert.match(unavailable,/Signed approval evidence unavailable/);
});
