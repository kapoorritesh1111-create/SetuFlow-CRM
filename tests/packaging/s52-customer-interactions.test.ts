import assert from 'node:assert/strict';
import test from 'node:test';
import { resolvePackagingDateRange } from '../../src/lib/reporting/packaging-dates';
import { buildPackagingTrendBuckets } from '../../src/lib/reporting/packaging-trends';
import { summarizeCustomerInteractions } from '../../src/lib/reporting/packaging-interactions';
import { mergeInteraktOutboundEvidence } from '../../src/features/integrations/interakt/outbound-message-evidence';
import type { InboundActionMessage } from '../../src/features/integrations/interakt/actionable-queue';

const org = 'stark';
const before = '2026-12-05T18:29:00.000Z';
const after = '2026-12-05T18:32:00.000Z';
const { current } = resolvePackagingDateRange({ preset:'custom', customStart:'2026-12-05', customEnd:'2026-12-06', timeZone:'Asia/Kolkata', comparison:'none', now: new Date('2026-12-10Z') });
const buckets = buildPackagingTrendBuckets(current, null, 'Asia/Kolkata');
const incoming: InboundActionMessage = { id:'i', organization_id:org, intake_id:'linked', provider:'interakt', direction:'inbound', actor_type:'customer', event_type:'message_received', message_type:'text', status:'received', received_at:before, external_message_id:'customer' };
const outbound: InboundActionMessage = { id:'o', organization_id:org, intake_id:'linked', provider:'interakt', direction:'outbound', actor_type:'agent', event_type:'message_api_send_requested', status:'sent', sent_at:before, external_message_id:'team-inbound', callback_data:{ source:'setu_flow_inbound_sales', intake_id:'linked', actor_user_id:'agent' } };

test('genuine customer receipts and confirmed replies before and after conversion are counted once', () => {
  const leadReply = { ...outbound, id:'lead', external_message_id:'team-lead', sent_at:after, callback_data:{ source:'setu_flow_lead_detail', intake_id:'linked', actor_user_id:'agent' } };
  const result = summarizeCustomerInteractions(org,buckets, [incoming, { ...incoming, id:'duplicate' },
    { ...incoming, id:'workflow', external_message_id:'workflow', message_type:'InteractiveButtonReply' },
    { ...incoming, id:'other', external_message_id:'other', organization_id:'not-stark' }],
    [outbound, { ...outbound, id:'repeat', status:'read', sent_at:after }, leadReply,
      { ...leadReply, external_message_id:'failed', status:'failed' },
      { ...leadReply, external_message_id:'unverified', callback_data:null }], []);
  assert.deepEqual(result.points.map(x => [x.received,x.sent]), [[1,1],[0,1]]);
  assert.deepEqual(result.totals, {received:1,sent:2,attempts:0,connected:0,unanswered:0});
});

test('real delivery merge retains the original send date across India midnight', () => {
  const merged = mergeInteraktOutboundEvidence(
    {...outbound,id:'o',intake_id:'linked',direction:'outbound',updated_at:before},
    {id:'receipt',organization_id:org,provider:'interakt',external_message_id:'team-inbound',intake_id:'linked',direction:'outbound',
      event_type:'message_api_read',status:'read',updated_at:after,sent_at:after},false);
  assert.equal(merged.sent_at,before);
  assert.deepEqual(summarizeCustomerInteractions(org,buckets,[],[{...outbound,...merged}],[]).points.map(x => x.sent),[1,0]);
});

test('missing source is not zero; logged calls keep their separate outcomes', () => {
  const calls = [
    { id:'a',organization_id:org,sent_at:before,disposition:'Connected' },
    { id:'b',organization_id:org,sent_at:after,disposition:' No Answer ' },
    { id:'c',organization_id:org,sent_at:after,disposition:'Busy' },
    { id:'d',organization_id:'other',sent_at:after,disposition:'Connected' },
  ];
  assert.deepEqual(summarizeCustomerInteractions(org,buckets,null,[],calls).totals,
    {received:null,sent:0,attempts:3,connected:1,unanswered:1});
});
