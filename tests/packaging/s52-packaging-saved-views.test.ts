import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PACKAGING_COMPARISONS, PACKAGING_DATE_PRESETS } from '../../src/lib/reporting/packaging-dates';
import { PACKAGING_KPI_KEYS } from '../../src/lib/reporting/packaging-kpis';
import {
  PACKAGING_SAVED_VIEW_LABELS, canUsePackagingSavedView, displayPackagingSavedView,
  packagingSavedViewHref, parseNewPackagingSavedView, parsePackagingSavedViewHref,
} from '../../src/lib/reporting/packaging-saved-views';

test('only stable, allowlisted aggregate controls become persisted columns or canonical links', () => {
  const view = parseNewPackagingSavedView({
    labelKey: 'weekly_review', visibility: 'private', organization_id: 'ignored-client-organization',
    owner_user_id: 'ignored-client-owner',
    href: '/reports?biPeriod=rolling_7&biCompare=wow&biSection=evidence&biEvidence=quotes&biMetric=salesWon&biEvidencePage=8&customer=someone%40example.test&leadId=abcd&biStart=2024-01-01',
  });
  assert.deepEqual(view, {
    route: '/reports', period_key: 'rolling_7', comparison_key: 'wow', metric_key: 'salesWon',
    section_key: 'evidence', evidence_key: 'quotes', custom_start: null, custom_end: null,
    prior_start: null, prior_end: null, visibility: 'private', label_key: 'weekly_review',
  });
  assert.equal(packagingSavedViewHref(view!), '/reports?biPeriod=rolling_7&biCompare=wow&biMetric=salesWon&biSection=evidence&biEvidence=quotes');
  assert.deepEqual(Object.keys(displayPackagingSavedView({ ...view!, id: 'fixture-id' })).sort(), [
    'canDelete', 'href', 'id', 'labelKey', 'title', 'visibility',
  ]);
});

test('reject external and record links, duplicate approved keys, forged labels and invalid filter enums', () => {
  for (const value of [
    '//example.test/reports', 'https://example.test/reports', '/leads/00000001', '/reports/../dashboard',
    '/reports#record', '/reports?biPeriod=today&%62iPeriod=yesterday', '/reports?biMetric=employee@example.test',
    '/reports?biSection=people', '/reports?biEvidence=quotes', '/dashboard?biSection=evidence',
  ]) assert.equal(parsePackagingSavedViewHref(value), null, value);
  for (const labelKey of ['Name From CRM', 'customer@example.test', '__proto__', 'constructor', null]) {
    assert.equal(parseNewPackagingSavedView({ labelKey, visibility: 'private', href: '/reports' }), null);
  }
});

test('require valid ordered date pairs only when their corresponding mode is custom', () => {
  const view = parsePackagingSavedViewHref(
    '/reports?biPeriod=custom&biStart=2024-02-29&biEnd=2024-03-01&biCompare=custom&biPriorStart=2024-02-15&biPriorEnd=2024-02-17',
  );
  assert.equal(view?.custom_start, '2024-02-29');
  assert.equal(view?.prior_end, '2024-02-17');
  for (const query of [
    'biPeriod=custom&biStart=2023-02-29&biEnd=2023-03-01',
    'biPeriod=custom&biStart=0000-01-01&biEnd=0001-03-01',
    'biPeriod=custom&biStart=2024-04-05&biEnd=2024-04-01',
    'biCompare=custom&biPriorStart=2024-01-01',
  ]) assert.equal(parsePackagingSavedViewHref('/reports?' + query), null);
});

test('assigned readers may save their own aggregate views but not share or save corporate sections', () => {
  const simple = parseNewPackagingSavedView({ labelKey: 'weekly_review', visibility: 'private', href: '/reports' })!;
  const org = { ...simple, visibility: 'organization' as const };
  const details = { ...simple, section_key: 'evidence' as const };
  const ops = { ...org, section_key: 'operations' as const };
  assert.equal(canUsePackagingSavedView(simple, { tier: 'assigned', canViewOperations: false }), true);
  assert.equal(canUsePackagingSavedView(org, { tier: 'assigned', canViewOperations: false }), false);
  assert.equal(canUsePackagingSavedView(details, { tier: 'assigned', canViewOperations: false }), false);
  assert.equal(canUsePackagingSavedView(org, { tier: 'corporate', canViewOperations: false }), true);
  assert.equal(canUsePackagingSavedView(ops, { tier: 'corporate', canViewOperations: false }), false);
  assert.equal(canUsePackagingSavedView(ops, { tier: 'corporate', canViewOperations: true }), true);
});

test('migration enumerates all supported presets and never grants raw owner, UPDATE, or service-role access', () => {
  const sql = readFileSync('supabase/migrations/20261205065415_s52_pbi_014_packaging_saved_views.sql', 'utf8');
  for (const value of [
    ...PACKAGING_DATE_PRESETS, ...PACKAGING_COMPARISONS, ...PACKAGING_KPI_KEYS, ...Object.keys(PACKAGING_SAVED_VIEW_LABELS),
  ]) assert.ok(sql.includes("'" + value + "'"), value);
  assert.match(sql, /force row level security/);
  assert.match(sql, /security invoker/);
  assert.match(sql, /revoke all on public\.packaging_report_saved_views from public, anon, authenticated, service_role/i);
  assert.doesNotMatch(sql, /grant\s+update|security definer/i);
  const columnGrants = [...sql.matchAll(/grant\s+(?:select|insert)\s*\(([^)]+)\)/g)];
  assert.equal(columnGrants.length, 2);
  assert.doesNotMatch(columnGrants[0][1], /owner_user_id/i);
  for (const match of columnGrants) assert.doesNotMatch(match[1], /name|href|json|record_id|email/i);
  assert.match(sql, /owner_user_id = \(select auth\.uid\(\)\)/i);
  assert.match(sql, /visibility = 'organization' and owner_user_id is null/i);
});

test('shareable filters use only provider and known status enums', () => {
  const view = parseNewPackagingSavedView({labelKey:'weekly_review',visibility:'organization',
    href:'/reports?biProvider=indiamart&biStage=inquiry:qualified&biCustomer=not-persisted'});
  assert.equal(view?.provider_key,'indiamart');
  assert.equal(view?.report_status_key,'inquiry:qualified');
  assert.match(packagingSavedViewHref(view!),/biProvider=indiamart&biStage=inquiry%3Aqualified$/);
  assert.equal(parsePackagingSavedViewHref('/reports?biStage=crm:33333333-3333-4333-8333-333333333333'),null);
  assert.equal(parsePackagingSavedViewHref('/reports?biProvider=invalid-provider'),null);
  const sql = readFileSync('supabase/migrations/20261205144936_s52_packaging_saved_view_safe_filters.sql','utf8');
  assert.doesNotMatch(sql,/grant\s+update|security definer|customer_id|employee_id/i);
});
