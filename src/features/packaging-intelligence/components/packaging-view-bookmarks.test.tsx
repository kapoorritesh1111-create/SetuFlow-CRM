import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { normalizePackagingBookmarkName, PackagingViewBookmarks, packagingViewStorageKey, parseStoredPackagingBookmarks, sanitizePackagingBookmarkHref } from './packaging-view-bookmarks';

const app = 'https://app.example.test';
const report = '/reports?biCompare=previous&biPeriod=rolling_28';

test('only exact app routes survive; origin bypass attempts and non-app URLs are denied', () => {
  for (const path of ['/dashboard/analytics', '/reports', '/dashboard', '/mobile/owner']) {
    assert.equal(sanitizePackagingBookmarkHref(path, app), path);
    assert.equal(sanitizePackagingBookmarkHref(app + path, app), path);
  }
  for (const path of [
    '/reports/suppliers', '/reports/', '/api/reports/packaging', '//other.test/reports', 'https://other.test/reports',
    'https://app.example.test.other.test/reports', 'https://app.example.test@other.test/reports',
    'https://other.test@app.example.test/reports', 'javascript:alert(1)', '/\\other.test/reports',
    '/%2Freports', ' /reports', 'https://app.example.test:81/reports',
  ]) assert.equal(sanitizePackagingBookmarkHref(path, app), null, path);
});

test('valid date controls are canonicalized and arbitrary queries or fragments are not stored', () => {
  assert.equal(sanitizePackagingBookmarkHref(report + '&orgId=example&lead=example#private', app), '/reports?biPeriod=rolling_28&biCompare=previous');
  assert.equal(sanitizePackagingBookmarkHref('/mobile/owner?biStart=2024-02-29&biPeriod=custom&biEnd=2024-03-05', app), '/mobile/owner?biPeriod=custom&biStart=2024-02-29&biEnd=2024-03-05');
  for (const path of [
    '/reports?biPeriod=rolling_29', '/reports?biCompare=month_before',
    '/reports?biStart=2026-02-29', '/reports?biEnd=2026-04-31',
    '/reports?biPeriod=rolling_28&biPeriod=custom', '/reports?biStart=employee%40example.test',
  ]) assert.equal(sanitizePackagingBookmarkHref(path, app), null, path);
});

test('bookmarks retain approved sections and evidence kinds but never persist a source record or page offset', () => {
  assert.equal(sanitizePackagingBookmarkHref('/reports?biPeriod=last_month&biSection=commercial', app),
    '/reports?biPeriod=last_month&biSection=commercial');
  assert.equal(sanitizePackagingBookmarkHref('/reports?biSection=evidence&biEvidence=quotes&biEvidencePage=4&record=123', app),
    '/reports?biSection=evidence&biEvidence=quotes');
  assert.equal(sanitizePackagingBookmarkHref('/dashboard?biSection=evidence&biEvidence=quotes&biMetric=quotesCreated', app),
    '/dashboard?biMetric=quotesCreated');
  assert.equal(sanitizePackagingBookmarkHref('/reports?biSection=pipeline&biEvidence=quotes', app), '/reports?biSection=pipeline');
  assert.equal(sanitizePackagingBookmarkHref('/reports?biSection=evidence&biEvidence=employee', app), null);
  assert.equal(sanitizePackagingBookmarkHref('/reports?biSection=commercial&biSection=operations', app), null);
});

test('storage sanitizes locally read records, deduplicates safe names and enforces a cap', () => {
  const safe = { name: '  Weekly   review  ', href: report };
  const invalid = [
    { name: '<script>', href: report }, { name: 'contact@example.test', href: report },
    { name: 'Call 555 555 5555', href: report }, { name: 'External', href: '//other.test/reports' },
    { name: 'Outside', href: 'https://other.test/reports' }, { name: 'Nested', href: '/reports/suppliers' },
    null, {}, { name: 'Controlled\u202e', href: report },
  ];
  const raw = JSON.stringify([...invalid, safe, { name: 'weekly review', href: '/dashboard' },
    ...Array.from({ length: 20 }, (_, n) => ({ name: `Preset ${n}`, href: '/reports?phone=5555' }))]);
  const views = parseStoredPackagingBookmarks(raw);
  assert.deepEqual(views[0], { name: 'Weekly review', href: '/reports?biPeriod=rolling_28&biCompare=previous' });
  assert.equal(views.length, 12);
  assert.equal(views[1].href, '/reports');
  assert.deepEqual(parseStoredPackagingBookmarks('bad JSON'), []);
  assert.equal(normalizePackagingBookmarkName('Création – Q4'), 'Création – Q4');
  assert.equal(normalizePackagingBookmarkName('Z'.repeat(49)), null);
});

test('account namespaces are deterministic, distinct and never written as raw keys', async () => {
  const a = await packagingViewStorageKey('opaque-tenant-1:user-1');
  const b = await packagingViewStorageKey('opaque-tenant-1:user-2');
  assert.ok(a?.startsWith('setuflow.packaging.saved-views.v1:'));
  assert.ok(!a?.includes('opaque-tenant-1:user-1'));
  assert.notEqual(a, b);
  assert.equal(a, await packagingViewStorageKey('opaque-tenant-1:user-1'));
  assert.equal(await packagingViewStorageKey(''), null);
});

test('first server render never opens browser storage or reveals account state', () => {
  assert.equal(renderToStaticMarkup(createElement(PackagingViewBookmarks, { ownerKey: 'opaque-scope', currentHref: report })), '');
});
