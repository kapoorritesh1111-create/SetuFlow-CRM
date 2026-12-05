import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyInboundAction, type InboundActionQueue } from '../../src/features/integrations/interakt/actionable-queue';
import { activeInboundQueue, inboundActionQueueHref, projectInboundActionPage } from '../../src/features/integrations/interakt/inbound-action-page';

test('Owner and Inbound share the queue semantic and only count the authorized visible page', () => {
  const items = (['reply_now','waiting','follow_up','review','linked_converted','excluded','reply_now'] as InboundActionQueue[])
    .map((queue,id)=>({id,next_action:{queue}}));
  const page = projectInboundActionPage(items, 'reply_now');
  assert.deepEqual(page.counts, {reply_now:2,waiting:1,follow_up:1,review:1});
  assert.deepEqual(page.rows.map(row=>row.id),[0,6]);
  assert.equal(page.sourceRows,5);
  assert.equal(inboundActionQueueHref('reply_now'),'/leads/inbound?queue=reply_now');
  assert.equal(activeInboundQueue('__proto__'),null);
  assert.deepEqual(projectInboundActionPage(items,'excluded').rows.map(x=>x.id),[0,1,2,3,6]);
});

test('manual review persists above missing transcript evidence, but never reopens an excluded record', () => {
  const input = {nowUtc:'2026-12-05T09:00:00Z',organizationId:'fictional-org',coverage:'unavailable' as const,messages:[],
    intake:{id:'fictional-inquiry',organization_id:'fictional-org',intake_status:'reviewing'},
    manualReview:{active:true,reason:'Check qualification evidence',markedAt:'2026-12-05T08:00:00Z'}};
  assert.equal(classifyInboundAction(input).reason,'manual_review');
  assert.equal(classifyInboundAction({...input, intake:{...input.intake,qualified_lead_id:'converted-fixture'}}).queue,'linked_converted');
  assert.equal(classifyInboundAction({...input, manualReview:null}).reason,'conversation_evidence_incomplete');
});
