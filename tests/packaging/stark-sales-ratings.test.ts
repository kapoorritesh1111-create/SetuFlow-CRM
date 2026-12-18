import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  canViewStarkSalesRatings, STARK_SALES_RATINGS_ORG_ID as org, summarizeStarkSalesRatings,
  type StarkRatingDecision, type StarkRatingLine,
} from '../../src/lib/reporting/stark-sales-ratings';

const occurredAt = '2026-12-16T12:00:00Z';
const period = { startUtc: '2026-12-16T00:00:00Z', endUtc: '2026-12-17T00:00:00Z' };
const event = (id: string): StarkRatingDecision => ({
  organizationId: org, quoteId: id, occurredAt, versionId: id + '/v1', eventType: 'quote_outcome',
  outcome: 'accepted_handoff', actorType: 'customer', source: 'public_stark_issued_quote_review', decision: 'approved',
});
const line = (id: string, option: Partial<StarkRatingLine> = {}): StarkRatingLine => ({
  id: id + '/l1', versionId: id + '/v1', finalUnitPrice: '10.00000000', kind: 'packaging', basis: 'unit',
  source: 'packaging_pricing_v5', originalUnitPrice: '10', adjustedBase: null, snapshotCurrency: 'INR',
  displayCurrency: 'INR', ...option,
});
const quote = (id: string, creatorId = 'rep') => ({
  id, organizationId: org, creatorId, acceptedVersionId: id + '/v1',
  quoteNumber: 'Q-' + id, companyName: 'Actual Example Buyer',
});
const version = (id: string, totalLines = 1) => ({
  id: id + '/v1', quoteId: id, status: 'accepted', createdAt: '2026-12-16T10:00:00Z', totalLines,
});
const members = [
  { userId: 'rep', label: 'Sales rep', roles: ['sales'] },
  { userId: 'field', label: 'Field rep', roles: ['field_sales'] },
  { userId: 'viewer', label: 'Not sales', roles: ['viewer'] },
];

test('only an active non-support Stark owner can read sales ratings', () => {
  assert.equal(canViewStarkSalesRatings(org, ['owner'], true, false), true);
  assert.equal(canViewStarkSalesRatings(org, ['admin'], true, false), false);
  assert.equal(canViewStarkSalesRatings(org, ['sales', 'field_sales'], true, false), false);
  assert.equal(canViewStarkSalesRatings(org, ['owner'], false, false), false);
  assert.equal(canViewStarkSalesRatings(org, ['owner'], true, true), false);
  assert.equal(canViewStarkSalesRatings('other-org', ['owner'], true, false), false);
});

test('classifies immutable prices, includes Field Sales, and excludes fees from discount evidence', () => {
  const rows = summarizeStarkSalesRatings({
    period, members,
    quotes: [quote('no'), quote('yes'), quote('unknown'), quote('field', 'field')],
    decisions: ['no', 'yes', 'unknown', 'field'].map(event),
    versions: [version('no', 2), version('yes'), version('unknown'), version('field')],
    lines: [
      line('no'), line('no', { id: 'freight', kind: 'charge', finalUnitPrice: '6' }),
      line('yes', { finalUnitPrice: '9.99999999', originalUnitPrice: '5', adjustedBase: '10' }),
      line('unknown', { adjustedBase: null, originalUnitPrice: null }),
      line('field', { finalUnitPrice: '9', adjustedBase: '10' }),
    ],
  });
  assert.deepEqual(rows.map(r => [r.userId, r.approved, r.withoutDiscount, r.withDiscount, r.unknownDiscount, r.withoutDiscountRate]),
    [['rep', 3, 1, 1, 1, 50], ['field', 1, 0, 1, 0, 0]]);
});

test('duplicate confirmations, test, internal, wrong version, stale and unsigned outcomes never count', () => {
  const quotes = [
    quote('real'), quote('sent'), quote('internal'), quote('source'), quote('stale'), quote('viewer', 'viewer'),
    { ...quote('test'), companyName: 'TEST-Do not count' }, { ...quote('test2'), quoteNumber: 'TEST worksheet' },
    { ...quote('other'), organizationId: 'other-org' }, quote('wrongversion'), quote('draft'), quote('missinglead'),
  ].map(q => q.id === 'missinglead' ? { ...q, companyName: '' } : q);
  const rows = summarizeStarkSalesRatings({
    period, members, quotes,
    decisions: [event('real'), { ...event('real') }, { ...event('sent'), outcome: 'sent' },
      { ...event('internal'), actorType: 'member' }, { ...event('source'), source: 'internal_workflow' },
      { ...event('stale'), occurredAt: period.endUtc }, event('viewer'), event('test'), event('test2'),
      event('other'), { ...event('wrongversion'), versionId: 'wrongversion/v2' },
      { ...event('draft'), decision: 'revision_requested' }, event('missinglead')],
    versions: quotes.map(q => version(q.id)),
    lines: quotes.map(q => line(q.id)),
  });
  assert.deepEqual(rows.map(r => [r.userId, r.approved, r.withoutDiscount, r.withoutDiscountRate]),
    [['rep', 1, 1, 100], ['field', 0, 0, null]]);
});

test('wrong parent or unverified historical currency never produces a no-discount score', () => {
  const rows = summarizeStarkSalesRatings({
    period, members,
    quotes: [quote('badparent'), quote('currency'), quote('missingline'), quote('notfrozen')],
    decisions: ['badparent', 'currency', 'missingline', 'notfrozen'].map(event),
    versions: [
      { ...version('badparent'), quoteId: 'other-parent' }, version('currency'),
      version('missingline', 2), { ...version('notfrozen'), status: 'sent' },
    ],
    lines: [
      line('badparent'), line('currency', { snapshotCurrency: 'USD' }), line('missingline'), line('notfrozen'),
    ],
  });
  assert.equal(rows[0].approved, 3);
  assert.equal(rows[0].unknownDiscount, 3);
  assert.equal(rows[0].withoutDiscountRate, null);
});
