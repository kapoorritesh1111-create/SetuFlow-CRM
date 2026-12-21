import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePricingHelpCases } from '../../src/features/setu-chat/pricing-help-contract';

const caseId = '018a0984-eb34-4d04-9126-9a39874c8881';
const conversationId = '018a0984-eb34-4d04-9126-9a39874c8882';

test('only private server-returned UUID conversation paths are shown', () => {
  const valid = { caseId, conversationId, question: 'How do we quote roll form?', status: 'sent' };
  assert.deepEqual(parsePricingHelpCases([valid, null, {
    ...valid, conversationId: 'https://example.com',
  }, {
    ...valid, status: 'auto-answered',
  }]), [valid]);
  assert.deepEqual(parsePricingHelpCases({ cases: [valid] }), []);
});

test('rendered case projection does not expose private context fields', () => {
  const valid = { caseId, conversationId, question: 'General question', status: 'answered', answer: 'Expert answer' };
  assert.deepEqual(parsePricingHelpCases([{ ...valid, expertId: 'x', context_path: '/private' }]), [valid]);
  const sent = { ...valid, status: 'sent' };
  const [parsed] = parsePricingHelpCases([sent]);
  assert.ok(parsed && !Object.hasOwn(parsed, 'answer'));
});
