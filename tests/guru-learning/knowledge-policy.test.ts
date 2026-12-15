import test from 'node:test';
import assert from 'node:assert/strict';
import { approvedGuruText, canUseLearnedGuruAnswer, guruLearningTopic } from '../../src/lib/setu-guru/learning-knowledge';

test('current commercial and workflow answers keep existing authoritative paths',()=>{
 for(const q of ['HSN code for pouch','standup pouch MOQ','order status for a roll','price per piece','What about GST?', 'check the margin benchmark','find lead', 'quote blockers','what can you do on this page']) assert.equal(canUseLearnedGuruAnswer(q),false,q);
 assert.equal(canUseLearnedGuruAnswer('When should a gusset be added to a stand-up pouch?'),true);
 assert.equal(guruLearningTopic('When should a gusset be added?'),'packaging');
 assert.equal(guruLearningTopic('Can you help with inbound lead assignment?'),'inbound');
});
test('a published reusable answer is bounded and excludes obvious customer identifiers',()=>{
 const input={question:'When is a gusset useful?', answer:'Use it when the packaging specification calls for more depth.',source:'voice'};
 assert.ok(approvedGuruText(input));
 for(const answer of ['Email buyer@test.com for information', 'Use quote Q-20969 as reference', 'Phone +91 98111 11111 for next steps', 'Review https://example.com for next steps']) assert.equal(approvedGuruText({...input,answer}),null);
});
