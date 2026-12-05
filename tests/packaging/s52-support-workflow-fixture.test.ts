import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyInboundAction, type InboundActionMessage } from '../../src/features/integrations/interakt/actionable-queue';
import { assignedPackagingRestriction, resolvePackagingVisibility } from '../../src/lib/reporting/packaging-record-scope';
import { summarizePackagingFollowups } from '../../src/lib/reporting/packaging-followups';
import { summarizePackagingMeetings } from '../../src/lib/reporting/packaging-meetings';
import { applyPackagingFilters, parsePackagingFilters, type FilterableFacts } from '../../src/lib/reporting/packaging-filters';
import { countPackagingKpis } from '../../src/lib/reporting/packaging-kpis';
import { packagingKpiCsv } from '../../src/lib/reporting/packaging-csv';

test('one fictional Support inquiry stays linked through classification, follow-up, meeting, conversion, and the filtered KPI export', () => {
  const org = '10000000-0000-4000-8000-000000000001';
  const assigned = '10000000-0000-4000-8000-000000000002';
  const intake = '10000000-0000-4000-8000-000000000003';
  const lead = '10000000-0000-4000-8000-000000000004';
  const period = { startUtc: '2026-12-05T00:00:00Z', endUtc: '2026-12-06T00:00:00Z' };
  const received = '2026-12-05T05:00:00Z';
  const completed = '2026-12-05T09:00:00Z';
  const nowUtc = '2026-12-05T10:00:00Z';
  const visibility = resolvePackagingVisibility({ organizationId: org, userId: assigned,
    configuredOrganizationIds: [org], roles: ['support'], membership: { organization_id: org, user_id: assigned, is_active: true, is_internal_support: true } });
  assert.ok(visibility);
  assert.deepEqual(assignedPackagingRestriction('lead_intake_messages', { ...visibility, intakeIds: [intake] }),
    { kind: 'in', organizationId: org, column: 'intake_id', values: [intake] });
  assert.equal(assignedPackagingRestriction('lead_intake_messages', { ...visibility, intakeIds: [] }).kind, 'deny');

  const incoming: InboundActionMessage = { id: 'received', organization_id: org, intake_id: intake,
    provider: 'interakt', external_message_id: 'fixture-incoming', direction: 'inbound', event_type: 'message_received',
    actor_type: 'customer', message_type: 'Text', status: 'received', received_at: received };
  const response: InboundActionMessage = { id: 'sent', organization_id: org, intake_id: intake,
    provider: 'interakt', external_message_id: 'fixture-sent', direction: 'outbound', event_type: 'message_api_delivered',
    actor_type: 'agent', status: 'delivered', sent_at: '2026-12-05T07:00:00Z',
    callback_data: { source: 'setu_flow_inbound_sales', intake_id: intake, actor_user_id: assigned } };
  const base = { nowUtc, organizationId: org, intake: { id: intake, organization_id: org, intake_status: 'new' }, coverage: 'complete' as const };
  assert.equal(classifyInboundAction({ ...base, messages: [incoming] }).queue, 'reply_now');
  assert.equal(classifyInboundAction({ ...base, messages: [incoming, response] }).queue, 'waiting');
  assert.equal(classifyInboundAction({ ...base, messages: [incoming, response],
    followUp: { status: 'scheduled', scheduled_at: nowUtc } }).queue, 'follow_up');
  assert.equal(summarizePackagingFollowups([{ id: 'follow-up', organization_id: org, status: 'completed',
    scheduled_at: completed, completed_at: completed }], org, period, nowUtc)?.completedInPeriod, 1);

  const meeting = summarizePackagingMeetings({ organizationId: org, nowUtc, period,
    links: [{ organization_id: org, event_id: 'meeting', entity_type: 'inbound_lead' }],
    events: [{ id: 'meeting', organization_id: org, created_at: completed, starts_at: '2026-12-05T08:30:00Z', ends_at: completed,
      meeting_metadata: { sales_meeting: true, meeting_status: 'completed', booking_type: 'walk_in', completed_at: completed } }] });
  assert.equal(meeting.inbound?.period.completed, 1);
  assert.equal(classifyInboundAction({ ...base, messages: [incoming, response], intake: {
    ...base.intake, intake_status: 'qualified', qualified_lead_id: lead,
  } }).queue, 'linked_converted');

  const facts: FilterableFacts = {
    inquiriesStarted: [{ id: intake, occurredAt: received, provider: 'interakt', customerRecordId: lead, stage: { kind: 'inquiry', value: 'qualified' } },
      { id: 'different-provider', occurredAt: received, provider: 'indiamart' }],
    inboundQualified: [{ id: lead, occurredAt: completed, provider: 'interakt', customerRecordId: lead,
      actorId: assigned, stage: { kind: 'inquiry', value: 'qualified' } }],
    opportunitiesCreated: [{ id: lead, occurredAt: completed, customerRecordId: lead }], quotesCreated: [], salesWon: [], inboundSalesWon: [],
  };
  const filters = parsePackagingFilters({ biProvider: 'interakt', biCustomer: lead, biStage: 'inquiry:qualified' });
  assert.equal(filters.ok, true);
  const current = countPackagingKpis(applyPackagingFilters(facts, filters), period);
  assert.deepEqual(current.inquiriesStarted, { status: 'available', count: 1 });
  assert.deepEqual(current.inboundQualified, { status: 'available', count: 1 });
  assert.equal(current.opportunitiesCreated.status, 'unavailable');
  const csv = packagingKpiCsv({ current, comparison: null, periodLabel: '5 Dec 2026', comparisonLabel: null });
  assert.match(csv, /"Inbound inquiries","5 Dec 2026",1,"available"/);
  assert.doesNotMatch(csv, /fixture-incoming|10000000-/);
});
