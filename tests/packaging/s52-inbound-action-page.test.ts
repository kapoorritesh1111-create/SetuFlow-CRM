import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyInboundAction } from '../../src/features/integrations/interakt/actionable-queue';
import { activeInboundQueue, hasCompleteInboundQueuePage, inboundActionQueueHref, inboundScopeMetricHref } from '../../src/features/integrations/interakt/inbound-action-page';

test('Owner and Inbound share a strict allowlist and canonical drilldown', () => {
  assert.equal(activeInboundQueue('reply_now'), 'reply_now');
  assert.equal(inboundActionQueueHref('reply_now'), '/leads/inbound?queue=reply_now');
  for (const value of ['__proto__','excluded','linked_converted',undefined]) assert.equal(activeInboundQueue(value),null);
});

test('manual review persists above missing transcript evidence, but never reopens an excluded record', () => {
  const input = {nowUtc:'2026-12-05T09:00:00Z',organizationId:'fictional-org',coverage:'unavailable' as const,messages:[],
    intake:{id:'fictional-inquiry',organization_id:'fictional-org',intake_status:'reviewing'},
    manualReview:{active:true,reason:'Check qualification evidence',markedAt:'2026-12-05T08:00:00Z'}};
  assert.equal(classifyInboundAction(input).reason,'manual_review');
  assert.equal(classifyInboundAction({...input, intake:{...input.intake,qualified_lead_id:'converted-fixture'}}).queue,'linked_converted');
  assert.equal(classifyInboundAction({...input, manualReview:null}).reason,'conversation_evidence_incomplete');
});

test('inbound action drills distinguish a verified zero from unavailable or partial rows', () => {
  const reply = { next_action: { queue: 'reply_now' } };
  const waiting = { next_action: { queue: 'waiting' } };
  assert.equal(hasCompleteInboundQueuePage('reply_now', 0, 0, [], 15, 0), true);
  assert.equal(hasCompleteInboundQueuePage('reply_now', 2, 2, [], 15, 15), true);
  assert.equal(hasCompleteInboundQueuePage('reply_now', 2, 2, [reply], 15, 1), true);
  assert.equal(hasCompleteInboundQueuePage('reply_now', undefined, undefined, [], 15, 0), false);
  assert.equal(hasCompleteInboundQueuePage('reply_now', 0, undefined, [], 15, 0), false);
  assert.equal(hasCompleteInboundQueuePage('reply_now', 2, 2, [reply], 15, 0), false);
  assert.equal(hasCompleteInboundQueuePage('reply_now', 1, 1, [waiting], 15, 0), false);
});


test('scope KPI links select the counted segment and drop incompatible list filters', () => {
  const inbox = { view: 'list', inbox: 'mine', provider: 'interakt', source: 'whatsapp', owner: 'Sales', q: 'Before',
    status: 'new', guru: 'pending', queue: 'reply_now', page: '4', review: 'synthetic-inquiry', columns: 'contact,owner' };
  const params = new URL(inboundScopeMetricHref(inbox, 'inquiries'), 'https://example.test').searchParams;
  assert.deepEqual(Object.fromEntries(params), { view: 'list', inbox: 'mine', provider: 'interakt', owner: 'Sales', columns: 'contact,owner', status: 'inquiries' });
  const legacyProvider = new URL(inboundScopeMetricHref({ source: 'indiamart' }, 'evaluated'), 'https://example.test').searchParams;
  assert.deepEqual(Object.fromEntries(legacyProvider), { source: 'indiamart', guru: 'evaluated' });
  assert.equal(inboundScopeMetricHref({}, 'active'), '/leads/inbound');
});
