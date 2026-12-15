import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readStarkCommercialIntent, resolveStarkFaqTurn } from '../src/lib/setu-guru/stark-commercial-intent';
import { findSprint52WorkflowGuide } from '../src/lib/setu-guru/s52-workflow-guide';

test('Center, Centre and Central Seal all identify the same family and pouch form', () => {
  for (const alias of ['Center Seal','Centre-Seal','Central seal','Center','Centre']) {
    const intent = readStarkCommercialIntent(`What is the MOQ for ${alias} pouch?`);
    assert.equal(intent?.center, true);
    assert.equal(intent?.scopes, 1);
    assert.equal(intent?.moq, true);
    assert.equal(intent?.dimensions, null);
  }
});

test('exact screenshot reply and size-only replies keep the MOQ intent', () => {
  const first = 'What is the MOQ for Center pouch?';
  for (const reply of ['120x150','120 × 150 mm','It’s 120 by 150 mm','I am looking for center seal pouch 120x150']) {
    const intent = readStarkCommercialIntent(resolveStarkFaqTurn(reply,first));
    assert.deepEqual(intent?.dimensions, {widthMm:120,heightMm:150});
    assert.equal(intent?.moq,true);
    assert.equal(intent?.center,true);
  }
});

test('no stale context across different topics; do not assume physical units or a different product', () => {
  const prev = 'What is the MOQ for Central seal pouch?';
  for (const q of ['What is the HSN for 120x150 Center Seal pouch?', 'What is my order status?', 'Where do I log a call?','12x15 cm','5x6 inches','120x150x40','120x150x0','-120x150']) {
    assert.equal(resolveStarkFaqTurn(q,prev),q);
  }
  for (const q of ['What is the HSN for 120x150 Center Seal pouch?', 'What is my order status?', 'What was the lead count yesterday?']) {
    assert.equal(readStarkCommercialIntent(q), null);
  }
  const changed = readStarkCommercialIntent(resolveStarkFaqTurn('MOQ for 3SS pouch 120x150',prev));
  assert.equal(changed?.three,true);
  assert.equal(changed?.center,false);
  assert.equal(readStarkCommercialIntent('Center Seal roll pricing per kg')?.moq,false);
});

test('procedural answers are answer-first, not a dump of route help', () => {
  const cases = [
    ['What is the difference between a lead and an inquiry?', /An inbound inquiry.*A CRM lead/],
    ['Why can’t I reply on WhatsApp?', /close 24 hours.*Restart with approved template/],
    ['How do I check if a quote was sent?', /send activity for the exact version/],
    ['When is an order ready for dispatch?', /dispatch readiness in Dispatch Board/],
    ['How does a lead become Won?', /linked order marks the lead Won/],
    ['Where do I schedule a meeting?', /Schedule meeting/],
    ['What does the quote QR do?', /secure online quotation, not a payment page/],
    ['What do I do when the WhatsApp reply window is closed?', /Restart with approved template/],
    ['How do I export the reports?', /Export CSV, Excel, or PDF/],
    ['Can I use Quick Quote from a lead?', /Quotes tab/],
    ['How can I find an already linked CRM lead?', /Open linked CRM lead/],
    ['How can I send a voice note to Teach Guru?', /record or upload a voice note/],
  ] as const;
  for (const [q, expected] of cases) assert.match(findSprint52WorkflowGuide(q)?.answer ?? '', expected,q);
});

test('generic dispatch and sent-quote help must not answer a specific record request', () => {
  for (const q of [
    'When is this order ready for dispatch?',
    'When is order SF-O-202605-004 ready for dispatch?',
    'How do I check if my latest quote was sent?',
    'How do I check if quote Q-20969 was sent?',
    'What is the current order status?',
  ]) assert.equal(findSprint52WorkflowGuide(q),null,q);
});
