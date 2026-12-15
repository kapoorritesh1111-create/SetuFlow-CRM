import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatGuruAnswerText, guruAnswerActions, guruLegacyActionIds, inferGuruAnswerActions } from '../src/lib/setu-guru/answer-actions';
import { findSprint52WorkflowGuide } from '../src/lib/setu-guru/s52-workflow-guide';
import { readGuruLearningAnswer } from '../src/features/setu-guru/guru-learning-client';

test('actionable FAQs have short answers and working-route destinations', () => {
  for (const [question, href, match] of [
    ['Where do I schedule a meeting?', '/leads/inbound', /Schedule meeting/],
    ['How do I log a call?', '/leads/inbound', /Log call/],
    ['How do I use Quick Quote?', '/quick-quote', /estimate/],
    ['How do I check if a quote was sent?', '/quotes', /confirmed email or WhatsApp/],
    ['When is an order ready for dispatch?', '/dispatch-board', /payment and documents cleared/],
    ['What does the quote QR do?', '/quotes', /TEST records only/],
    ['How do I revise a quote after a customer rejects it?', '/quotes', /share the current version/],
    ['How can I compare last month with last year in Reports?', '/reports', /Year over year/],
  ] as const) {
    const guide = findSprint52WorkflowGuide(question);
    assert.ok(guide, question);
    assert.match(guide.answer, match, question);
    assert.ok(guide.answer.split(/\s+/).length <= 60, question);
    assert.equal(guruAnswerActions(readGuruLearningAnswer(guide)?.actions)[0]?.href, href, question);
  }
});

test('link targets are allowlisted; published prose can name a known screen but not a URL', () => {
  assert.deepEqual(guruAnswerActions(['https://example.org', '/quick-quote', '__proto__', 'reports', 'reports']), [
    { href: '/reports', label: 'Open Reports' },
  ]);
  assert.deepEqual(guruAnswerActions(['owner'], true), [{ href: '/mobile/owner#owner-review', label:'Open Owner Review' }]);
  assert.deepEqual(guruLegacyActionIds(['Open Quick Quote','Open Leads','send quote now']), ['quickQuote','leads']);
  assert.deepEqual(inferGuruAnswerActions('This order already exists. Open Orders to verify it. Go to Dispatch Board for packing status.'), ['orders','dispatch']);
  assert.deepEqual(inferGuruAnswerActions('Reports were updated.'), []);
  assert.deepEqual(inferGuruAnswerActions('Open https://example.org.'), []);
  assert.equal(readGuruLearningAnswer({answer:'Use Quick Quote.',citation:{title:'Original',version:2,source:'stark_commercial'},href:'//test.invalid'})?.actions.length,0);
});

test('retrieval narration drops out; actual facts and safety constraints remain', () => {
  const text = 'I checked live workflow state for Q-123.\n\nOrder state: ready.\n\nEvidence checked: documents.\n\nA supervisor must confirm dispatch.';
  assert.equal(formatGuruAnswerText(text),'Order state: ready.\n\nA supervisor must confirm dispatch.');
});
