import assert from 'node:assert/strict';
import test from 'node:test';
import { assignedPackagingRestriction, resolvePackagingVisibility, type PackagingAssignedScope } from '../../src/lib/reporting/packaging-record-scope';

const org = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const user = '33333333-3333-4333-8333-333333333333';
const intake = '44444444-4444-4444-8444-444444444444';
const lead = '55555555-5555-4555-8555-555555555555';
const member = { organization_id: org, user_id: user, is_active: true, is_internal_support: false };
const base = { organizationId: org, userId: user, configuredOrganizationIds: [org], membership: member };
const assigned: PackagingAssignedScope = { tier: 'assigned', organizationId: org, userId: user, intakeIds: [intake, intake], leadIds: [lead] };

test('corporate requires exact server membership, rollout organization and canonical owner/admin role', () => {
  for (const roles of [['owner'], ['admin'], ['sales', 'owner']]) {
    assert.deepEqual(resolvePackagingVisibility({ ...base, roles }), { tier: 'corporate', organizationId: org, userId: user });
  }
  for (const input of [
    { ...base, roles: ['manager'] },
    { ...base, roles: ['admin-permissions'] },
    { ...base, roles: ['Owner'] },
    { ...base, roles: ['admin'], organizationId: other, configuredOrganizationIds: [other] },
    { ...base, roles: ['admin'], userId: other },
    { ...base, roles: ['admin'], organizationId: 'invalid' },
    { ...base, roles: ['admin'], userId: '' },
    { ...base, roles: ['admin'], configuredOrganizationIds: ['*'] },
    { ...base, roles: ['admin'], configuredOrganizationIds: undefined },
    { ...base, roles: ['admin'], membership: undefined },
    { ...base, roles: ['admin'], membership: { ...member, is_active: false } },
  ]) assert.equal(resolvePackagingVisibility(input), null);
});

test('active same-org support is assigned only with the explicit flag; entitled owner/admin remains corporate', () => {
  const activeSupport = { ...member, is_internal_support: true };
  assert.deepEqual(resolvePackagingVisibility({ ...base, roles: ['support'], membership: activeSupport }), {
    tier: 'assigned', organizationId: org, userId: user,
  });
  assert.equal(resolvePackagingVisibility({ ...base, roles: ['support'] }), null);
  assert.equal(resolvePackagingVisibility({ ...base, membership: { ...activeSupport, is_active: false } }), null);
  assert.equal(resolvePackagingVisibility({ ...base, membership: { ...activeSupport, organization_id: other } }), null);
  assert.equal(resolvePackagingVisibility({ ...base, membership: { ...activeSupport, user_id: other } }), null);
  assert.equal(resolvePackagingVisibility({ ...base, roles: ['owner'], membership: activeSupport })?.tier, 'corporate');
});

test('only the explicitly allowed record relations receive predicates, including the exact tenant ID', () => {
  const expected = [
    ['lead_intake_inquiries', 'intake_id', intake],
    ['lead_intake_staging', 'id', intake],
    ['lead_intake_messages', 'intake_id', intake],
    ['inbound_follow_ups', 'inbound_staging_id', intake],
    ['leads', 'id', lead],
    ['quotes', 'lead_id', lead],
    ['lead_stage_history', 'lead_id', lead],
    ['lead_follow_ups', 'lead_id', lead],
  ];
  for (const [table, column, id] of expected) {
    assert.deepEqual(assignedPackagingRestriction(table, assigned), { kind: 'in', organizationId: org, column, values: [id] });
  }
  assert.deepEqual(assignedPackagingRestriction('calendar_events', assigned), {
    kind: 'eq', organizationId: org, column: 'owner_user_id', value: user,
  });
});

test('unsupported, unbound, invalid and empty assignment scopes fail closed', () => {
  for (const table of ['contacts', 'profiles', 'pipeline_stages', 'calendar_event_links', 'toString', 'constructor', 'public.leads', '', 'lead_assignment_history']) {
    assert.deepEqual(assignedPackagingRestriction(table, assigned), { kind: 'deny', reason: 'unsupported_table' });
  }
  for (const scope of [null, { ...assigned, tier: 'corporate' as const }, { ...assigned, userId: 'invalid' }, { ...assigned, organizationId: 'invalid' }]) {
    assert.deepEqual(assignedPackagingRestriction('calendar_events', scope), { kind: 'deny', reason: 'invalid_scope' });
  }
  for (const scope of [{ ...assigned, leadIds: null }, { ...assigned, leadIds: [lead, 'invalid'] }, { ...assigned, leadIds: new Array<string>(2) }]) {
    assert.deepEqual(assignedPackagingRestriction('quotes', scope), { kind: 'deny', reason: 'missing_scope' });
  }
  assert.deepEqual(assignedPackagingRestriction('leads', { ...assigned, leadIds: [] }), { kind: 'deny', reason: 'no_assigned_records' });
  assert.deepEqual(assignedPackagingRestriction('lead_intake_messages', { ...assigned, intakeIds: [] }), { kind: 'deny', reason: 'no_assigned_records' });
});
