import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizePackagingPipeline, type PackagingPipelineInput, type PackagingPipelineLead, type PackagingPipelineStage, type PackagingPipelineTransition } from '../../src/lib/reporting/packaging-pipeline';

const organization_id = 'fictional-packaging-org';
const startUtc = '2026-11-05T18:30:00Z';
const endUtc = '2026-12-03T18:30:00Z';
const asOfUtc = '2026-12-05T08:00:00Z';
const created_at = '2026-11-01T08:00:00Z';
const pipeline_id = 'pipeline-1';
const stage = (id: string, patch: Partial<PackagingPipelineStage> = {}): PackagingPipelineStage => ({
  id, pipeline_id, organization_id, name: id, is_closed: false, is_won: false, is_lost: false, ...patch,
});
const stages = [
  stage('open', { name: 'Discovery', sort_order: 1 }), stage('quote', { name: 'Quotation', sort_order: 2 }),
  stage('won', { is_closed: true, is_won: true }), stage('won-later', { is_won: true }),
  stage('lost', { is_closed: true, is_lost: true }), stage('lost-later', { is_lost: true }),
  stage('other', { is_closed: true }),
];
const lead = (id: string, patch: Partial<PackagingPipelineLead> = {}): PackagingPipelineLead => ({
  id, organization_id, pipeline_id, created_at, stage_id: 'open', ...patch,
});
const move = (id: string, lead_id: string, from_stage_id: string | null, to_stage_id: string, changed_at: string, patch: Partial<PackagingPipelineTransition> = {}): PackagingPipelineTransition => ({
  id, lead_id, organization_id, from_stage_id, to_stage_id, changed_at, ...patch,
});
const report = (overrides: Partial<PackagingPipelineInput> = {}) => summarizePackagingPipeline({
  organizationId: organization_id, period: { startUtc, endUtc }, asOfUtc, leads: [], stages, transitions: [], ...overrides,
});

test('snapshot keeps unknown and closed stages separate, with owner and coordinator lanes', () => {
  const result = report({ leads: [
    lead('a', { deal_value: '100.11', deal_currency: 'USD', owner_user_id: 'staff-a', coordinator_user_id: 'staff-b' }),
    lead('b', { stage_id: 'quote', deal_value: '0.09', deal_currency: 'usd', owner_user_id: 'staff-a', coordinator_user_id: 'staff-a' }),
    lead('c', { deal_value: '500', deal_currency: 'INR' }),
    lead('d', { deal_value: '123.00', deal_currency: 'XYZ' }),
    lead('e', { stage_id: 'not-loaded', deal_value: '60', deal_currency: 'USD' }),
    lead('f', { stage_id: 'won', deal_value: '10', deal_currency: 'USD' }),
    lead('g', { stage_id: 'lost' }),
    lead('h', { stage_id: 'other' }),
    lead('i', { pipeline_id: 'other-pipeline', stage_id: 'open' }),
    lead('j', { organization_id: 'foreign-org' }),
  ] }).snapshot;
  assert.ok(result);
  assert.deepEqual(result.states, { open: 4, won: 1, lost: 1, otherClosed: 1, unknown: 2 });
  assert.equal(result.total, 9);
  assert.deepEqual(result.openByStage, [
    { stageId: 'open', label: 'Discovery', count: 3 },
    { stageId: 'quote', label: 'Quotation', count: 1 },
  ]);
  assert.deepEqual(result.openCurrencyTotals, [
    { currency: 'INR', amount: '500', count: 1 }, { currency: 'USD', amount: '100.2', count: 2 },
  ]);
  assert.equal(result.unvaluedOpen, 1);
  assert.equal(result.openAgeSinceCreation.days30to59, 4);
  assert.equal(result.openByCurrentOwner.find(row => row.userId === 'staff-a')?.count, 2);
  assert.equal(result.openByCurrentCoordinator.find(row => row.userId === 'staff-a')?.count, 1);
});

test('reopened leads cannot re-win; period/cohort/actor do not fall back to the current snapshot', () => {
  const result = report({
    leads: [
      lead('previous-winner', { stage_id: 'won' }),
      lead('current-open', { created_at: startUtc, owner_user_id: 'current-owner' }),
      lead('direct', { created_at: startUtc, lead_origin: 'direct_created' }),
      lead('not-proven-direct', { created_at: startUtc }),
      lead('boundary-out', { created_at: endUtc }),
    ],
    inboundLinkedLeadIds: new Set(['current-open']),
    transitions: [
      move('win-past', 'previous-winner', 'open', 'won', '2026-11-03T00:00:00Z', { changed_by: 'old-actor' }),
      move('win-again', 'previous-winner', 'open', 'won', '2026-11-07T00:00:00Z', { changed_by: 'later-actor' }),
      move('win-new', 'current-open', 'open', 'won', startUtc, { changed_by: 'event-closer' }),
      move('won-to-won', 'current-open', 'won', 'won-later', '2026-11-08T00:00:00Z', { changed_by: 'later-actor' }),
      move('end-excluded', 'direct', 'open', 'won', endUtc),
    ],
  });
  assert.equal(result.snapshot?.states.won, 1);
  assert.equal(result.period.created, 3);
  assert.deepEqual(result.period.createdByOrigin, { inbound_linked: 1, direct_created: 1, unknown: 1 });
  assert.equal(result.period.firstWins, 1);
  assert.equal(result.period.createdAndFirstWon, 1);
  assert.deepEqual(result.period.firstWinsByOrigin, { inbound_linked: 1, direct_created: 0, unknown: 0 });
  assert.deepEqual(result.period.winsByRecordedActor, [{ userId: 'event-closer', count: 1 }]);
});

test('repeated losses remain transitions but count distinct opportunities once; raw reasons stay private', () => {
  const result = report({
    leads: [lead('reopened', { stage_id: 'open', owner_user_id: 'current-owner' })],
    transitions: [
      move('first', 'reopened', 'open', 'lost', '2026-11-15T00:00:00Z', { note: 'Lost reason: No answer to person@example.invalid' }),
      move('duplicate-id', 'reopened', 'open', 'lost', '2026-11-15T00:00:00Z', { note: 'Lost reason: No answer to person@example.invalid' }),
      move('same-outcome', 'reopened', 'lost', 'lost-later', '2026-11-15T01:00:00Z', { note: 'Lost reason: Competitor' }),
      move('again', 'reopened', 'quote', 'lost', '2026-11-16T00:00:00Z', { changed_by: 'event-actor', note: 'Lost reason: Budget' }),
      move('not-reason', 'reopened', 'open', 'lost', '2026-11-17T00:00:00Z', { note: 'Moved by agent' }),
    ],
  });
  assert.equal(result.snapshot?.states.lost, 0);
  assert.equal(result.period.lossTransitions, 3);
  assert.equal(result.period.distinctLostLeads, 1);
  assert.deepEqual(result.period.lossReasons, [
    { category: 'not_recorded', count: 1 },
    { category: 'other_recorded', count: 1 },
    { category: 'price_or_budget', count: 1 },
  ]);
  assert.equal(result.period.lossesByRecordedActor?.find(row => row.userId === 'current-owner'), undefined);
  assert.equal(JSON.stringify(result).includes('person@example.invalid'), false);
});

test('incomplete or conflicting inputs cannot create a win, stage or misleading zero', () => {
  const incomplete = report({ leads: [lead('known', { created_at: startUtc })], stages: null, transitions: null });
  assert.equal(incomplete.snapshot, null);
  assert.equal(incomplete.period.created, 1);
  assert.equal(incomplete.period.firstWins, null);
  assert.equal(incomplete.period.lossReasons, null);
  const result = report({
    leads: [lead('known'), lead('ambiguous'), lead('ambiguous', { stage_id: 'quote' })],
    stages: [...stages, stage('foreign', { is_won: true, organization_id: 'different-org' })],
    transitions: [
      move('foreign', 'known', 'open', 'foreign', startUtc),
      move('same-id', 'known', 'open', 'won', startUtc),
      move('same-id', 'known', 'open', 'won', '2026-11-18T00:00:00Z'),
      move('wrong-tenant', 'known', 'open', 'won', startUtc, { organization_id: 'different-org' }),
    ],
  });
  assert.equal(result.snapshot?.total, 1);
  assert.equal(result.period.firstWins, 0);
  assert.equal(result.diagnostics.conflictingLeadRows, 1);
  assert.equal(result.diagnostics.conflictingTransitionIds, 1);
  assert.equal(result.diagnostics.unknownTransitionStages, 1);
});
