import test from 'node:test';
import assert from 'node:assert/strict';
import { findSprint52WorkflowGuide } from '../../src/lib/setu-guru/s52-workflow-guide';
import { readGuruLearningAnswer } from '../../src/features/setu-guru/guru-learning-client';

test('Sprint 52 workflow help covers the six procedures with a versioned source', () => {
  for (const [question, expected] of [
    ['How do I create a lead from an inbound conversation?', 'Create Lead'],
    ['Where do I see messages after conversion?', 'Communications'],
    ['How do I schedule a meeting?', 'Schedule meeting'],
    ['How can I start a Quick Quote?', 'Quotes tab'],
    ['Where can I download a quote PDF with a QR code?', 'secure online quotation'],
    ['When is a lead Won?', 'linked order'],
    ['How do I filter reports by date?', 'Report period'],
  ]) {
    const result = findSprint52WorkflowGuide(question);
    assert.ok(result?.answer.includes(expected), question);
    assert.deepEqual(readGuruLearningAnswer(result), result, question);
  }
});
test('workflow guidance never claims live state, prices, tax, approval, or executes actions', () => {
  for (const question of ['What is the current quote status?', 'Send Q-20969', 'What HSN do I use?', 'What is the unit price?', 'How many leads are Won?', 'How do I export all reports?', '@Support', '@Akshay', 'What is GST?', 'Follow up with this lead']) {
    assert.equal(findSprint52WorkflowGuide(question), null, question);
  }
});
