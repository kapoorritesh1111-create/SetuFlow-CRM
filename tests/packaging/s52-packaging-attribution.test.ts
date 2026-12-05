import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createPackagingIdentityLookup,
  normalizePackagingChannel,
  resolvePackagingAttribution,
  selectFirstPackagingWins,
  selectPackagingAssignmentAsOf,
} from '../../src/lib/reporting/packaging-attribution';
import type { PackagingWinTransition } from '../../src/lib/reporting/packaging-attribution';

test('conserves provider, acquisition, messaging channel, and ad platform as separate facts', () => {
  const source = normalizePackagingChannel({
    source_provider: 'Interakt', acquisition_type: 'Click-to-WhatsApp', channel_source: 'WhatsApp',
    ad_platform: 'Instagram', ad_network: 'Meta',
  });
  assert.deepEqual(Object.values(source).map(({ key }) => key), ['interakt', 'ctwa', 'whatsapp', 'instagram', 'meta']);
  assert.equal(normalizePackagingChannel({ source_provider: 'interakt' }).acquisition.key, 'unknown');
  assert.equal(normalizePackagingChannel({ source_provider: 'India MART' }).channel.key, 'unknown');
  assert.equal(normalizePackagingChannel({ acquisition_type: 'Marketplace' }).acquisition.key, 'marketplace_inbound');
  assert.equal(normalizePackagingChannel({ ad_platform: 'unspecified' }).platform.label, 'Unknown');
  assert.equal(normalizePackagingChannel({ source_provider: 'test-person@example.invalid' }).provider.label, 'Other');
  assert.equal(normalizePackagingChannel({ channel_source: 'constructor' }).channel.key, 'other');
});

test('names use organization membership first, then matching profiles; never use emails or foreign memberships', () => {
  const identity = createPackagingIdentityLookup('org-a', [
    { organization_id: 'org-a', user_id: 'u1', display_name: 'First   Agent', is_active: true },
    { organization_id: 'org-a', user_id: 'u2', display_name: 'agent@example.invalid', is_active: false },
    { organization_id: 'org-a', user_id: 'u3', display_name: '' },
    { organization_id: 'org-b', user_id: 'u4', display_name: 'Outside Org' },
  ], [
    { id: 'u1', full_name: 'Different Profile Name' },
    { id: 'u2', full_name: 'Former Agent' },
    { id: 'u3', full_name: '+1 (123) 123-1234' },
    { id: 'u4', full_name: 'Outside Profile' },
  ]);
  assert.deepEqual(identity('u1'), { userId: 'u1', label: 'First Agent', labelSource: 'member', memberActive: true });
  assert.deepEqual(identity('u2'), { userId: 'u2', label: 'Former Agent', labelSource: 'profile', memberActive: false });
  assert.deepEqual(identity('u3'), { userId: 'u3', label: 'Unnamed user', labelSource: 'unknown', memberActive: null });
  for (const userId of ['u4', null, 'unknown-id']) {
    assert.deepEqual(identity(userId), { userId: null, label: 'Unknown user', labelSource: 'unknown', memberActive: null });
  }
});

test('current owner and historical owner do not replace the recorded creator, converter, or closer', () => {
  const identity = createPackagingIdentityLookup('scope', ['owner', 'coord', 'creator', 'conv', 'former'].map(user_id => ({
    organization_id: 'scope', user_id, display_name: user_id,
  })));
  const lanes = resolvePackagingAttribution(identity, {
    ownerUserId: 'owner', coordinatorUserId: 'coord', creatorUserId: 'creator', converterUserId: 'conv',
    historicalOwner: { evidence: 'assignment_history', userId: 'former' },
  });
  assert.equal(lanes.owner.evidence, 'current_only');
  assert.equal(lanes.coordinator.userId, 'coord');
  assert.equal(lanes.creator.evidence, 'event_actor');
  assert.equal(lanes.creator.userId, 'creator');
  assert.equal(lanes.converter.userId, 'conv');
  assert.equal(lanes.closer.userId, null);
  assert.equal(lanes.closer.evidence, 'unknown');
  assert.equal(lanes.historicalOwner.userId, 'former');
  assert.equal(resolvePackagingAttribution(identity, { ownerUserId: 'owner' }).historicalOwner.userId, null);
});

test('assignment history is scoped and as-of; missing, conflicting, and explicit unassignment are distinguished', () => {
  const history = [
    { organization_id: 'org-a', lead_id: 'one', assigned_at: '2026-11-03T04:00:00+05:30', to_user_id: 'first' },
    { organization_id: 'org-a', lead_id: 'one', assigned_at: '2026-11-05T10:00:00Z', to_user_id: 'next' },
    { organization_id: 'org-a', lead_id: 'one', assigned_at: '2026-11-06T10:00:00Z', to_user_id: null },
    { organization_id: 'org-b', lead_id: 'one', assigned_at: '2026-11-04T10:00:00Z', to_user_id: 'foreign' },
    { organization_id: 'org-a', lead_id: 'two', assigned_at: '2026-11-04T10:00:00Z', to_user_id: 'different' },
    { organization_id: 'org-a', lead_id: 'one', assigned_at: '2026-11-04T10:00:00', to_user_id: 'invalid timestamp' },
  ];
  assert.deepEqual(selectPackagingAssignmentAsOf('org-a', 'one', '2026-11-04T10:00:00Z', history), { evidence: 'assignment_history', userId: 'first' });
  assert.deepEqual(selectPackagingAssignmentAsOf('org-a', 'one', '2026-11-05T10:00:00Z', history), { evidence: 'assignment_history', userId: 'next' });
  assert.deepEqual(selectPackagingAssignmentAsOf('org-a', 'one', '2026-11-07T10:00:00Z', history), { evidence: 'assignment_history', userId: null });
  assert.deepEqual(selectPackagingAssignmentAsOf('org-a', 'one', '2026-11-01T10:00:00Z', history), { evidence: 'unknown', userId: null });
  assert.deepEqual(selectPackagingAssignmentAsOf('org-a', 'one', '2026-11-05T10:00:00Z', [
    ...history, { organization_id: 'org-a', lead_id: 'one', assigned_at: '2026-11-05T12:00:00+02:00', to_user_id: 'conflict' },
  ]), { evidence: 'unknown', userId: null });
});

test('first-ever win survives later re-entry and reporting-period filters; duplicates and other orgs are excluded', () => {
  const event = (id: string, lead_id: string, changed_at: string, extras: Partial<PackagingWinTransition> = {}): PackagingWinTransition => ({
    organization_id: 'org-a', id, lead_id, changed_at, changed_by: 'fixture-closer', is_won: true, ...extras,
  });
  const old = event('first-one', 'lead1', '2026-10-01T10:00:00Z');
  const tieA = event('a', 'lead2', '2026-11-02T10:00:00Z', { changed_by: 'original' });
  const tieB = event('b', 'lead2', '2026-11-02T12:00:00+02:00', { changed_by: 'not counted' });
  const input = [
    event('second-one', 'lead1', '2026-11-02T10:00:00Z'),
    tieB,
    old,
    old,
    event('same-stage', 'lead1', '2026-08-01T10:00:00Z', { from_is_won: true }),
    event('same-cluster-unknown', 'lead3', '2026-11-04T10:00:00Z', { from_is_won: true }),
    event('foreign', 'lead2', '2026-06-01T10:00:00Z', { organization_id: 'org-b' }),
    event('malformed', 'lead2', '2026-07-01T10:00:00'),
    event('lost', 'lead2', '2026-09-01T10:00:00Z', { is_won: false }),
    tieA,
  ];
  const firstWins = selectFirstPackagingWins('org-a', input);
  assert.deepEqual(firstWins.map(x => x.id), ['first-one', 'a']);
  assert.deepEqual(firstWins.filter(x => Date.parse(x.changed_at) >= Date.UTC(2026, 10, 1)).map(x => x.changed_by), ['original']);
  assert.deepEqual(selectFirstPackagingWins('org-a', input.slice().reverse()), firstWins);
});
