import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { require as loadTs } from 'tsx/cjs/api';

const { buildConversationalWorkflowStatusAnswer } = loadTs('../src/lib/setu-guru/workflow-status-answer.ts', import.meta.url);
const wrapper   = readFileSync('src/app/api/setu-guru/org-search-v2/route.ts', 'utf8');
const config    = readFileSync('next.config.mjs', 'utf8');

const fixture = {
  organizationName: 'Fixture company', customerName: 'Test Buyer',
  order: { order_number: 'SF-O-260701-001', current_stage: 'packing_in_progress', approval_state: 'approved',
    payment_status: 'approved', fulfillment_status: 'ready', dispatch_status: 'ready' },
  quote: { quote_number: 'Q-100', status: 'accepted' }, quoteVersions: [], gates: [],
  stageEvents: [], orderDocuments: [{}], tradeRequirements: [], packingPlans: [{}], freightRequests: [{}],
  freightQuotes: [], shipments: [], financeSync: [{}], processingChecks: [],
};

test('workflow answer names the exact customer, order and quote using human-readable statuses', () => {
  const { answer, blockers } = buildConversationalWorkflowStatusAnswer(fixture);
  assert.match(answer, /Test Buyer.*SF-O-260701-001 \| packing in progress \| approved \| Q-100 accepted/);
  assert.match(answer, /No blocker found in the checked records/);
  assert.match(answer, /authorized users act in Orders/);
  assert.doesNotMatch(answer, /\.\./);
  assert.deepEqual(blockers, []);
});

test('workflow answer prioritizes payment, fulfillment, and dispatch before missing evidence and counts explicit gates once', () => {
  const { answer, blockers } = buildConversationalWorkflowStatusAnswer({
    ...fixture, order: { ...fixture.order, payment_status: 'not_requested', fulfillment_status: 'not_started', dispatch_status: 'not_ready' },
    orderDocuments: [], packingPlans: [], freightRequests: [], financeSync: [],
    gates: [{stage_key:'dispatch', gate_type:'documents', status:'blocked'}],
  });
  assert.match(answer, /Confirm payment terms or issue proforma/);
  assert.match(answer, /Also check 7 more/);
  assert.match(blockers[1], /processing evidence.*not started/);
  assert.match(blockers[2], /documents before dispatch.*not ready/);
  assert.equal(blockers.filter(b => b.includes('dispatch gate documents')).length, 1);
});

test('org-search-v2 upgrades order-status calls before delegating to org-search route', () => {
  assert.match(wrapper, /buildWorkflowStatusRequest/);
  assert.match(wrapper, /mode: 'workflow_status'/);
  assert.match(wrapper, /legacyOrgSearchPost\(buildWorkflowStatusRequest\(request, body\)\)/);
  assert.match(wrapper, /legacyOrgSearchPost\(request\)/);
  assert.doesNotMatch(wrapper, /answerOrderStatus/);
  assert.doesNotMatch(wrapper, /findOrder/);
  assert.doesNotMatch(wrapper, /createClient/);
});

test('org-search rewrite config includes org-search-v2', () => {
  assert.match(config, /org-search-v2/);
});
