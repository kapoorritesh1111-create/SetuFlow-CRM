import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guruNavigationFaq } from '../src/lib/setu-guru/navigation-faq';
import { guruRecordAnswerLinks } from '../src/lib/setu-guru/record-answer-link';

test('answers the screenshot wording directly without falling back to another screen', () => {
  for (const q of ['How do I create a meeting?', 'Where do I schedule a meeting?', 'Book a meeting'])
    assert.deepEqual(guruNavigationFaq(q)?.actions,['inbound'],q);
  for (const q of ['Where do I create a quick quote?', 'How do I create a Quick Quote?', 'Open Quick Quote'])
    assert.deepEqual(guruNavigationFaq(q)?.actions,['quickQuote'],q);
  for (const q of ['What is the total of the quote sent to Test?', 'Where do I find approval status for a Quick Quote?', 'When did I schedule a meeting?', 'How can I see meetings I scheduled last week?'])
    assert.equal(guruNavigationFaq(q),null,q);
});
test('record cards accept only supported quote and lead detail paths', () => {
  const id='ab9ce2ce-612b-472c-9f9c-9c8476f56875';
  const href='/quotes?quoteId='+id;
  const issued='/api/quotes/'+id+'/pdf?issuance='+id;
  assert.deepEqual(guruRecordAnswerLinks([{href:issued}],undefined),[{href:issued,label:'Open sent PDF'}]);
  assert.deepEqual(guruRecordAnswerLinks([{href:issued+'&extra=https://other.invalid'}],undefined),[]);
  assert.deepEqual(guruRecordAnswerLinks([{href,label:'Open Q-101 · v2'},{href:'/leads/'+id}], 'https://example.invalid', 'bad'), [
    {href,label:'Open Q-101 · v2'},{href:'/leads/'+id,label:'Open lead'},
  ]);
  assert.deepEqual(guruRecordAnswerLinks([{href:'/quotes?quoteId='+id+'&next=//other.invalid'},{href:'/leads/../../admin'}], '//other.invalid'), []);
});
