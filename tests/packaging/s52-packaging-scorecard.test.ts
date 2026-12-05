import assert from 'node:assert/strict';
import test from 'node:test';
import { createPackagingIdentityLookup } from '../../src/lib/reporting/packaging-attribution';
import { summarizePackagingScorecard, type PackagingScorecardInput, type PackagingScorecardObservation } from '../../src/lib/reporting/packaging-scorecard';

const org = 'fictional-packaging-org';
const member = (user_id: string, display_name: string | null = null) => ({ organization_id: org, user_id, display_name, is_active: true });
const resolveIdentity = createPackagingIdentityLookup(org, [
  member('person-a', 'Avery Example'),
  member('person-b'),
  member('support', 'Casey Example'),
], [{ id: 'person-b', full_name: 'Blair Example' }]);
const at = '2026-11-16T08:00:00Z';
const period = { startUtc: '2026-11-05T18:30:00Z', endUtc: '2026-12-03T18:30:00Z' };
const event = (id: string, userId: string | null, overrides: Partial<PackagingScorecardObservation> = {}): PackagingScorecardObservation => ({
  organizationId: org, id, userId, origin: 'inbound', occurredAt: at, ...overrides,
});
const score = (events: PackagingScorecardInput['events'], population: PackagingScorecardInput['population'] = 'all') => summarizePackagingScorecard({
  organizationId: org, period, population, events, resolveIdentity, supportUserIds: new Set(['support']),
});

test('qualifier, converter, CRM creator, quote creator and recorded closer keep distinct lanes', () => {
  const result = score({
    inquiryAssigned: [event('assign-1', 'person-b')],
    inquiryQualified: [event('qualify-1', 'person-a', { subjectId: 'lead-1' })],
    inquiryConverted: [event('conversion-1', 'person-a', { subjectId: 'lead-1' })],
    crmCreated: [event('lead-1', 'person-b')],
    quoteCreated: [event('quote-1', 'person-b')],
    firstWin: [event('transition-1', 'person-a', { subjectId: 'lead-1' })],
  });
  const [avery, blair] = result.rows;
  assert.equal(avery.label, 'Avery Example');
  assert.equal(blair.label, 'Blair Example');
  assert.equal(avery.counts.inquiryQualified, 1);
  assert.equal(avery.counts.inquiryConverted, 1);
  assert.equal(avery.counts.firstWin, 1);
  assert.equal(avery.counts.inquiryAssigned, 0);
  assert.equal(blair.counts.firstWin, 0);
  assert.equal(blair.counts.quoteCreated, 1);
  assert.equal(blair.counts.crmCreated, 1);
  assert.equal(blair.counts.inquiryAssigned, 1);
});

test('distinct named actors across days, internal support separate, passive assignment is not usage', () => {
  const result = score({
    inquiryAssigned: [event('assign-1', 'person-b')],
    inquiryWorked: [event('work-1', 'person-a'), event('work-2', 'person-a', { occurredAt: '2026-11-29T08:00:00Z' })],
    quoteCreated: [event('quote-1', 'person-a'), event('quote-2', 'support')],
  });
  assert.equal(result.activeUsers, 1);
  assert.equal(result.internalSupportActiveUsers, 1);
  assert.deepEqual(result.activeSources, ['inquiryWorked', 'quoteCreated']);
  assert.equal(result.rows.find(row => row.userId === 'person-b')?.observedActive, false);
  assert.equal(result.supportRows[0]?.userId, 'support');
  assert.equal(result.rows.some(row => row.userId === 'support'), false);
  assert.deepEqual(result.loginCounts, { status: 'unavailable', reason: 'not_recorded' });
});

test('missing sources are distinct from observed zero and never infer call outcomes', () => {
  const activeMissing = score({ inquiryAssigned: [event('assign-1', 'person-b')] });
  assert.equal(activeMissing.activeUsers, null);
  const result = score({ callAttempted: [event('call-1', 'person-a')], callConnected: null, callUnanswered: [] });
  assert.equal(result.totals.callAttempted, 1);
  assert.equal(result.totals.callConnected, null);
  assert.equal(result.totals.callUnanswered, 0);
  assert.equal(result.rows[0]?.counts.callConnected, null);
  assert.equal(result.activeUsers, 1);
});

test('inbound-only excludes other, unknown and cross-tenant evidence; stay half-open', () => {
  const result = score({
    quoteCreated: [
      event('include-start', 'person-a', { occurredAt: period.startUtc }),
      event('exclude-end', 'person-a', { occurredAt: period.endUtc }),
      event('field', 'person-a', { origin: 'other' }),
      event('unknown', 'person-a', { origin: null }),
      event('outside', 'person-a', { organizationId: 'fictional-other-org' }),
      event('at-no-zone', 'person-a', { occurredAt: '2026-11-06T00:00:00' }),
    ],
  }, 'inbound');
  assert.equal(result.totals.quoteCreated, 1);
  assert.equal(result.unknownOrigin.quoteCreated, 1);
  assert.equal(result.evidenceIssues.quoteCreated, 1);
  assert.equal(result.rows[0]?.counts.quoteCreated, 1);
});

test('first-ever win is selected before period and cohort filtering; duplicate actors are not credited', () => {
  const result = score({
    firstWin: [
      event('reopen-later', 'person-b', { subjectId: 'earlier-lead' }),
      event('earlier', 'person-a', { subjectId: 'earlier-lead', occurredAt: '2026-10-01T00:00:00Z', origin: 'other' }),
      event('same-win', 'person-a', { subjectId: 'period-lead' }),
      event('same-win', 'person-b', { subjectId: 'period-lead' }),
      event('another-recording', 'person-a', { subjectId: 'period-lead', occurredAt: '2026-11-18T00:00:00Z' }),
      event('missing-linked-lead', 'person-a', { subjectId: null }),
      event('different-lead', 'non-member', { subjectId: 'unknown-closer' }),
    ],
  }, 'inbound');
  assert.equal(result.totals.firstWin, 2);
  assert.equal(result.unattributed.firstWin, 2);
  assert.equal(result.evidenceIssues.firstWin, 2);
  assert.equal(result.activeUsers, 0);
});

test('event duplication cannot credit a different tenant member or manufacture additional conversions', () => {
  const result = score({
    inquiryConverted: [
      event('conversion-a', 'person-a', { subjectId: 'lead-1' }),
      event('conversion-a', 'person-b', { subjectId: 'lead-1', organizationId: 'fictional-other-org' }),
      event('conversion-b', 'person-b', { subjectId: 'lead-1', occurredAt: '2026-11-19T00:00:00Z' }),
    ],
    callAttempted: [
      event('duplicate-call', 'person-a'),
      event('duplicate-call', 'person-a'),
      event('conflicting-call', 'person-a'),
      event('conflicting-call', 'person-a', { occurredAt: '2026-12-01T00:00:00Z' }),
    ],
  });
  assert.equal(result.totals.inquiryConverted, 1);
  assert.equal(result.totals.callAttempted, 1);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0]?.userId, 'person-a');
});

test('work and contact count once per actor and inquiry, without hiding a second operator', () => {
  const repeated = [
    event('note-1','person-a',{subjectId:'inquiry-1'}),
    event('reply-1','person-a',{subjectId:'inquiry-1'}),
    event('reply-2','person-b',{subjectId:'inquiry-1'}),
  ];
  const data = score({inquiryWorked:repeated,inquiryContacted:repeated},'inbound');
  assert.equal(data.totals.inquiryWorked,2);
  assert.equal(data.totals.inquiryContacted,2);
  assert.deepEqual(data.rows.map(r=>r.counts.inquiryWorked),[1,1]);
});
