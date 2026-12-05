import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyInboundAction } from '../../src/features/integrations/interakt/actionable-queue';
import { activeInboundQueue, inboundActionQueueHref } from '../../src/features/integrations/interakt/inbound-action-page';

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
