import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  summarizePackagingMeetings,
  type PackagingMeetingInput,
  type PackagingMeetingMetadata,
  type PackagingMeetingRow,
} from '../../src/lib/reporting/packaging-meetings';

const ORG = 'fixture-org';
const NOW = '2026-12-04T12:00:00Z';
const PERIOD = { startUtc: '2026-11-06T00:00:00+05:30', endUtc: '2026-12-04T00:00:00+05:30' };

const fixture = (
  id: string, row: Partial<PackagingMeetingRow> = {}, metadata: Partial<PackagingMeetingMetadata> = {},
): PackagingMeetingRow => ({
  id, organization_id: ORG, created_at: '2026-11-13T10:00:00Z', status: 'confirmed',
  starts_at: '2026-11-15T10:00:00Z', ends_at: '2026-11-15T11:00:00Z',
  ...row, meeting_metadata: { sales_meeting: true, meeting_status: 'scheduled', booking_type: 'scheduled', ...metadata },
});

const run = (events: PackagingMeetingRow[], overrides: Partial<PackagingMeetingInput> = {}) =>
  summarizePackagingMeetings({ organizationId: ORG, events, links: [], period: PERIOD, nowUtc: NOW, ...overrides });

test('reconciles the 18/14/4 meeting shape without treating old scheduled rows as upcoming', () => {
  const scheduled = Array.from({ length: 14 }, (_, i) => fixture(`pending-${i}`));
  const completed = Array.from({ length: 4 }, (_, i) => fixture(`complete-${i}`, {}, {
    meeting_status: 'completed', completed_at: '2026-11-15T11:10:00Z',
  }));
  const { all, inbound } = run([...scheduled, ...completed, scheduled[0], completed[0]]);
  assert.deepEqual(all.queue, {
    total: 18, upcoming: 0, upcomingToday: null, upcomingNext7Days: null, outcomeOverdue: 14,
    underway: 0, completed: 4, cancelled: 0, noShow: 0, missing: 0,
  });
  assert.equal(all.period.completed, 4);
  assert.equal(inbound?.queue.total, 0);
});

test('future horizons are half-open and independent of the selected report dates', () => {
  const row = (id: string, starts_at: string, ends_at: string) => fixture(id, { starts_at, ends_at });
  const { all } = run([
    row('underway', NOW, '2026-12-04T13:00:00Z'),
    row('already-ended', '2026-12-04T11:00:00Z', NOW),
    row('today', '2026-12-04T13:00:00Z', '2026-12-04T14:00:00Z'),
    row('tomorrow-just-at-midnight', '2026-12-04T18:30:00Z', '2026-12-04T19:30:00Z'),
    row('just-before-week-end', '2026-12-11T18:29:59Z', '2026-12-11T19:30:00Z'),
    row('exact-week-end', '2026-12-11T18:30:00Z', '2026-12-11T19:30:00Z'),
    fixture('future-but-missing-end', { starts_at: '2026-12-04T13:00:00Z', ends_at: null }),
  ], { todayEndUtc: '2026-12-05T00:00:00+05:30', nextSevenEndUtc: '2026-12-12T00:00:00+05:30' });
  assert.equal(all.queue.upcoming, 4);
  assert.equal(all.queue.upcomingToday, 1);
  assert.equal(all.queue.upcomingNext7Days, 3);
  assert.equal(all.queue.underway, 1);
  assert.equal(all.queue.outcomeOverdue, 1);
  assert.equal(all.queue.missing, 1);
  assert.equal(all.period.scheduledStart, 0);
});

test('outcome date is not created/start/updated date; boundaries and undated outcomes are explicit', () => {
  const { all } = run([
    fixture('booked'),
    fixture('walk-in', {}, {
      booking_type: 'walk_in', meeting_status: 'completed', completed_at: '2026-11-06T00:00:00+05:30',
    }),
    fixture('completed-at-exclusive-end', {}, {
      meeting_status: 'completed', completed_at: '2026-12-04T00:00:00+05:30',
    }),
    fixture('canceled-from-calendar', { status: 'cancelled', cancelled_at: '2026-11-18T12:00:00Z' }),
    fixture('no-show', {}, { meeting_status: 'no show', status_updated_at: '2026-11-18T12:00:00Z' }),
    fixture('no-show-history', {}, { meeting_status: 'no_show', history: [{ action: 'no_show', at: '2026-11-20T10:00:00Z' }] }),
    fixture('undated', { updated_at: '2026-11-18T12:00:00Z' }, { meeting_status: 'completed' }),
    fixture('not-explicitly-scheduled', {}, { booking_type: null, meeting_status: null }),
  ]);
  assert.equal(all.period.created, 8);
  assert.equal(all.period.booked, 6);
  assert.equal(all.period.walkIn, 1);
  assert.equal(all.period.unknownBookingType, 1);
  assert.equal(all.period.completed, 1);
  assert.equal(all.period.cancelled, 1);
  assert.equal(all.period.noShow, 2);
  assert.equal(all.queue.completed, 3);
  assert.equal(all.queue.missing, 1);
  assert.equal(all.evidence.undatedTerminalOutcome, 1);
});

test('scopes inbound links and sales markers; unresolved link source is unavailable, not zero', () => {
  const rows = [
    fixture('inbound'), fixture('crm'),
    fixture('foreign-event', { organization_id: 'different' }),
    fixture('ops-calendar', {}, { sales_meeting: false }),
  ];
  const { all, inbound } = run(rows, {
    links: [
      { organization_id: ORG, event_id: 'inbound', entity_type: 'inbound_lead' },
      { organization_id: ORG, event_id: 'inbound', entity_type: 'inbound_lead' },
      { organization_id: 'different', event_id: 'crm', entity_type: 'inbound_lead' },
      { organization_id: ORG, event_id: 'crm', entity_type: 'lead' },
      { organization_id: ORG, event_id: 'foreign-event', entity_type: 'inbound_lead' },
    ],
  });
  assert.equal(all.queue.total, 2);
  assert.equal(inbound?.queue.total, 1);
  assert.equal(run(rows, { links: null }).inbound, null);
});

test('reschedules are dated distinct events and do not replace the current appointment or outcome', () => {
  const changed = fixture('rescheduled', {
    starts_at: '2026-12-04T19:30:00Z', ends_at: '2026-12-04T20:30:00Z',
  }, {
    reschedule_count: 4,
    history: [
      { action: 'rescheduled', at: '2026-11-20T20:00:00Z', previous_starts_at: '2026-11-20T21:00:00Z' },
      { action: 'rescheduled', at: '2026-11-21T01:30:00+05:30', previous_starts_at: '2026-11-21T02:30:00+05:30' },
      { action: 'rescheduled', at: '2026-11-25T20:00:00Z', previous_starts_at: '2026-11-25T21:00:00Z' },
      { action: 'rescheduled', at: '2026-12-04T10:00:00Z', previous_starts_at: '2026-12-04T11:00:00Z' },
      { action: 'rescheduled', at: '2026-12-04T13:00:00Z' },
    ],
  });
  const { all } = run([changed]);
  assert.equal(all.period.booked, 1);
  assert.equal(all.period.scheduledStart, 0);
  assert.equal(all.period.rescheduled, 1);
  assert.equal(all.period.rescheduleActions, 2);
  assert.equal(all.queue.upcoming, 1);
  assert.equal(all.queue.outcomeOverdue, 0);
  assert.equal(all.evidence.incompleteRescheduleHistory, 1);
});

test('newer duplicate wins; conflicting same-time data remains unknown instead of double counting', () => {
  const stale = fixture('update', { updated_at: '2026-11-13T10:00:00Z' });
  const fresh = fixture('update', { updated_at: '2026-11-14T10:00:00Z' }, {
    meeting_status: 'completed', completed_at: '2026-11-14T10:00:00Z',
  });
  const other = fixture('conflict', { updated_at: '2026-11-14T10:00:00Z' });
  const otherDuplicate = fixture('conflict', { updated_at: '2026-11-14T10:00:00Z' }, { meeting_status: 'no_show' });
  const rows = [stale, fresh, other, otherDuplicate];
  const { all } = run(rows);
  assert.equal(all.queue.total, 2);
  assert.equal(all.queue.completed, 1);
  assert.equal(all.queue.missing, 1);
  assert.equal(all.queue.outcomeOverdue, 0);
  assert.equal(all.evidence.conflictingRows, 1);
  assert.deepEqual(run(rows.slice().reverse()).all, all);
});

test('report and queue dates reject missing timezone or invalid horizon', () => {
  assert.throws(() => run([], { nowUtc: '2026-12-04T12:00:00' }), /invalid meeting report period/i);
  assert.throws(() => run([], { todayEndUtc: '2026-11-01T12:00:00Z' }), /invalid meeting queue horizon/i);
  assert.throws(() => run([], {
    todayEndUtc: '2026-12-06T00:00:00Z', nextSevenEndUtc: '2026-12-05T00:00:00Z',
  }), /invalid meeting queue horizon/i);
});
