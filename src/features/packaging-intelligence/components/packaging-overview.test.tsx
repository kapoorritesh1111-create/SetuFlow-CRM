import assert from 'node:assert/strict';
import test from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PackagingKpiKey, PackagingKpiValue } from '@/lib/reporting/packaging-kpis';
import { PackagingOverview } from './packaging-overview';

// tsx preserves the repo JSX mode; Next injects the automatic runtime in application builds.
Object.defineProperty(globalThis, 'React', { value: React, configurable: true });

const good = (count: number): PackagingKpiValue => ({ status: 'available', count });
const fixture: Record<PackagingKpiKey, PackagingKpiValue> = {
  inquiriesStarted: good(23),
  opportunitiesCreated: good(0),
  quotesCreated: { status: 'unavailable', reason: 'source' },
  salesWon: good(1),
  inboundQualified: good(3),
  inboundSalesWon: good(0),
};

function render(surface: 'home' | 'analytics' | 'reports', comparison = false, exportHref?: string) {
  return renderToStaticMarkup(createElement(PackagingOverview, {
    surface, exportHref, current: fixture, periodLabel: 'June 1–7',
    comparison: comparison ? { ...fixture, salesWon: good(0) } : null,
    comparisonLabel: comparison ? 'May 25–31' : undefined,
  }));
}

test('Home renders unavailable and zero as distinct values without invented meeting counts', () => {
  const html = render('home');
  assert.match(html, /Business command center/);
  assert.match(html, /<h3[^>]*>CRM opportunities created<\/h3><\/div><p[^>]*>0<\/p>/);
  assert.match(html, /<h3[^>]*>Quotations created<\/h3><\/div><p[^>]*><span[^>]*>Unavailable<\/span>/);
  assert.match(html, /href="\/leads\/meetings"/);
  assert.doesNotMatch(html, /Awaiting outcome/);
});

test('Analytics uses separate event-date counts and an explicit zero-based comparison', () => {
  const html = render('analytics', true);
  assert.match(html, /Business performance/);
  assert.match(html, /June 1–7 vs\. May 25–31/);
  assert.match(html, /↑ 1 from zero/);
  assert.match(html, /These are not a conversion funnel/);
  assert.match(html, /<caption[^>]*>Selected and comparison period metrics<\/caption>/);
  assert.doesNotMatch(html, /Infinity|NaN/);
});

test('Reports only links to existing source workflows and does not promise an export', () => {
  const html = render('reports');
  assert.match(html, /Report workspaces/);
  for (const href of ['/leads/inbound', '/pipeline', '/quotes', '/leads/meetings']) assert.ok(html.includes(`href="${href}"`));
  assert.doesNotMatch(html, /Export CSV|Schedule report|Custom report builder|<button/);
});

test('Report library displays server-authorized report links and the reporting timezone', () => {
  const html = renderToStaticMarkup(createElement(PackagingOverview, {
    surface: 'reports', current: fixture, periodLabel: 'June 1–7', reportingTimeZone: 'Asia/Kolkata',
    reportLibrary: [{ title: 'CRM & pipeline', description: 'Recorded stages', icon: 'pipeline',
      href: '/reports?biSection=pipeline&biPeriod=last_week#report-detail' }],
  }));
  assert.match(html, /Report library/);
  assert.match(html, /June 1–7 · Asia\/Kolkata/);
  assert.match(html, /href="\/reports\?biSection=pipeline&amp;biPeriod=last_week#report-detail"/);
  assert.doesNotMatch(html, /Trade events|Schedule report|Custom report builder/);
});

test('Export CSV requires a server-supplied link and only appears on Analytics and Reports', () => {
  const href = '/api/reports/packaging/export?range=rolling_28';
  for (const surface of ['analytics', 'reports'] as const) {
    const html = render(surface, false, href);
    assert.ok(html.includes(`href="${href}"`));
    assert.match(html, /Export CSV/);
    assert.doesNotMatch(html, /Export (PDF|Excel)/);
  }
  assert.doesNotMatch(render('home', false, href), /Export CSV/);
});

test('Mobile owner keeps readable two-column metric tiles in the narrow shell at any viewport', () => {
  const compact = renderToStaticMarkup(createElement(PackagingOverview, {
    surface: 'home', current: fixture, periodLabel: 'June 1–7', compact: true,
    meetings: { upcoming: 1, awaitingOutcome: 2 },
  }));
  assert.match(compact, /aria-label="Key business measures" class="grid gap-3 grid-cols-2"/);
  assert.equal(compact.match(/flex min-w-0 flex-col items-start gap-2/g)?.length, 4);
  assert.doesNotMatch(compact, /xl:grid-cols-4|xl:grid-cols-3|sm:grid-cols-2/);
  assert.match(compact, /CRM opportunities created/);
  assert.match(compact, /Awaiting outcome/);
  assert.match(render('home'), /aria-label="Key business measures" class="grid gap-3 grid-cols-1 sm:grid-cols-2 xl:grid-cols-4"/);
});
