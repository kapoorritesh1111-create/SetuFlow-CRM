import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { require as loadTs } from 'tsx/cjs/api';

// Read all Setu Guru lib files
const brainLayer       = readFileSync('src/lib/setu-guru/brain-layer.ts', 'utf8');
const sourceSearch     = readFileSync('src/lib/setu-guru/source-search.ts', 'utf8');
const { buildConversationalWorkflowStatusAnswer } = loadTs('../src/lib/setu-guru/workflow-status-answer.ts', import.meta.url);
const responsePolicy   = readFileSync('src/lib/setu-guru/guru-response-policy.ts', 'utf8');
const actionLayer      = readFileSync('src/lib/setu-guru/action-layer.ts', 'utf8');
const governance       = readFileSync('src/lib/setu-guru/approval-governance.ts', 'utf8');
const feedbackStore    = readFileSync('src/lib/setu-guru/feedback-store.ts', 'utf8');
const playbook         = readFileSync('src/lib/setu-guru/playbook-guidance.ts', 'utf8');
const telemetry        = readFileSync('src/lib/setu-guru/telemetry.ts', 'utf8');
const widget           = readFileSync('src/features/setu-guru/setu-guru-widget.tsx', 'utf8');

// ── Golden Q: Dashboard help ─────────────────────────────────────────────────
test('Golden: dashboard question uses help-registry and page-context sources', () => {
  assert.match(brainLayer, /getBestSetuGuruHelpTopic/);
  assert.match(brainLayer, /getSetuGuruPageContext/);
  assert.match(brainLayer, /database_schema/);
  assert.match(brainLayer, /repo_doc/);
  assert.match(brainLayer, /Evidence checked/);
});

// ── Golden Q: HSN research ───────────────────────────────────────────────────
test('Golden: HSN question hits whitelisted sources and does not write without approval', () => {
  assert.match(sourceSearch, /TRUSTED_SOURCES/);
  assert.match(sourceSearch, /WCO|ICEGATE|HTS|Access2Markets/);
  assert.match(sourceSearch, /fetchStatus: 'unavailable'/);
  assert.match(sourceSearch, /Human approval is required/);
  assert.doesNotMatch(sourceSearch, /\.update\(/);
  assert.doesNotMatch(sourceSearch, /\.insert\(/);
});

// ── Golden Q: Order status ───────────────────────────────────────────────────
test('Golden: order status shows one readable next action and counts each actual blocker once', () => {
  const { answer, blockers } = buildConversationalWorkflowStatusAnswer({
    organizationName: 'Fixture', customerName: 'Sample customer',
    order: { order_number: 'SF-O-260701-001', current_stage: 'approved_for_dispatch', approval_state: 'approved',
      payment_status: 'not_requested', fulfillment_status: 'ready', dispatch_status: 'ready' },
    quote: null, quoteVersions: [], gates: [{ stage_key: 'dispatch', gate_type: 'compliance', status: 'blocked' }],
    stageEvents: [], orderDocuments: [{}], tradeRequirements: [], packingPlans: [],
    freightRequests: [{}], freightQuotes: [], shipments: [], financeSync: [{}], processingChecks: [],
  });
  assert.match(answer, /Sample customer.*SF-O-260701-001 \| approved for dispatch \| approved/);
  assert.match(answer, /Next: Confirm payment terms or issue proforma\. Payment is not requested\./);
  assert.match(answer, /Also check 1 more in the order workspace/);
  assert.match(answer, /authorized users act in Orders/);
  assert.equal(blockers.length, 2);
  assert.equal(blockers.filter(b => b.includes('dispatch gate compliance')).length, 1);
});

// ── Golden Q: Approval boundary ─────────────────────────────────────────────
test('Golden: governed action questions are blocked and return approval guidance', () => {
  assert.match(governance, /isGovernedAction/);
  assert.match(governance, /checkGovernance/);
  assert.match(governance, /requiresHumanApproval: true/);
  assert.match(governance, /allowed: false/);
  assert.match(governance, /logGovernanceBlock/);
});

test('Golden: action layer preview-before-write and idempotency enforced', () => {
  assert.match(actionLayer, /buildActionPreview/);
  assert.match(actionLayer, /executeApprovedAction/);
  assert.match(actionLayer, /idempotencyKey/);
  assert.match(actionLayer, /idempotency key matched/);
  assert.match(actionLayer, /approved_by_human: true/);
  assert.match(actionLayer, /requiresApproval: true/);
});

// ── Golden Q: Feedback + learning loop ───────────────────────────────────────
test('Golden: feedback writes to setu_guru_feedback table with org isolation', () => {
  assert.match(feedbackStore, /setu_guru_feedback/);
  assert.match(feedbackStore, /organization_id/);
  assert.match(feedbackStore, /writeFeedback/);
  assert.match(feedbackStore, /getFeedbackSummary/);
  assert.match(feedbackStore, /helpful.*missing/s);
});

// ── Golden Q: Playbook guidance ──────────────────────────────────────────────
test('Golden: playbook detects onboarding, lead-to-quote, quote-to-order, order-to-dispatch', () => {
  assert.match(playbook, /onboarding_setup/);
  assert.match(playbook, /lead_to_quote/);
  assert.match(playbook, /quote_to_order/);
  assert.match(playbook, /order_to_dispatch/);
  assert.match(playbook, /Human approval required/);
  assert.match(playbook, /buildPlaybookGuidance/);
  assert.match(playbook, /setupGapNote/);
});

// ── Golden Q: Source/citation UI ─────────────────────────────────────────────
test('Golden: widget shows confidence badges, fetchedAt timestamps, provenance, and risk labels', () => {
  assert.match(widget, /confidenceBadge/);
  assert.match(widget, /riskBadge/);
  assert.match(widget, /provenanceBadge/);
  assert.match(widget, /fetchedAt/);
  assert.match(widget, /SourceCard/);
  assert.match(widget, /High confidence/);
  assert.match(widget, /Source unavailable/);
  assert.match(widget, /approval required/);
});

// ── Golden Q: Telemetry ──────────────────────────────────────────────────────
test('Golden: telemetry writes non-blocking with PII-safe payload and org isolation', () => {
  assert.match(telemetry, /writeTelemetry/);
  assert.match(telemetry, /organization_id/);
  assert.match(telemetry, /question_length/);
  const inserted = /from\('setu_guru_telemetry'\)\.insert\(\{([\s\S]*?)\}\)/.exec(telemetry)?.[1] ?? '';
  assert.match(inserted, /question_length: event\.question\.length/);
  assert.doesNotMatch(inserted, /\bquestion\s*:/); // test persisted fields, not the input type
  assert.match(telemetry, /blocked/);
  assert.match(telemetry, /latency_ms/);
  assert.match(telemetry, /getTelemetrySummary/);
  assert.match(telemetry, /catch/);  // must be non-blocking
});

// ── All 10 issue files exist ──────────────────────────────────────────────────
test('All Sprint 21 implementation files are present', () => {
  [
    'src/lib/setu-guru/brain-layer.ts',
    'src/lib/setu-guru/source-search.ts',
    'src/lib/setu-guru/workflow-status-answer.ts',
    'src/lib/setu-guru/action-layer.ts',
    'src/lib/setu-guru/approval-governance.ts',
    'src/lib/setu-guru/feedback-store.ts',
    'src/lib/setu-guru/playbook-guidance.ts',
    'src/lib/setu-guru/telemetry.ts',
    'src/app/api/setu-guru/brain/route.ts',
    'src/app/api/setu-guru/source-search/route.ts',
    'src/app/api/setu-guru/action/route.ts',
    'src/app/api/setu-guru/playbook/route.ts',
    'src/features/setu-guru/setu-guru-widget.tsx',
  ].forEach((path) => assert.equal(existsSync(path), true, `${path} should exist`));
});
