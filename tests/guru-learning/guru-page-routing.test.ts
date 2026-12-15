import test from 'node:test';
import assert from 'node:assert/strict';
import { getSetuGuruPageContext, routeMatchesSetuGuruPath } from '../../src/lib/setu-guru/page-context';
import { shouldUseGuruLearning, readGuruLearningAnswer } from '../../src/features/setu-guru/guru-learning-client';

test('specific Guru contexts and unknown routes no longer fall into Design Queue', () => {
  const pathToKey = {
    '/quick-quote': 'quick-quote', '/leads/inbound': 'inbound',
    '/mobile/guru': 'setu-guru', '/reports': 'reporting', '/analytics': 'reporting',
    '/leads/abc/quote?quoteId=def': 'quotes', '/leads/abc/communications': 'leads',
    '/not-a-known-route': 'setu-guru', '/design-queue': 'packaging-design',
  };
  for (const [path, context] of Object.entries(pathToKey)) assert.equal(getSetuGuruPageContext(path).routeKey, context, path);
  assert.equal(routeMatchesSetuGuruPath('/leads/abc/more/quote','/leads/*/quote'),false);
});
test('both clients can request gated operational guidance; only the allowed Quick Quote link survives parsing', () => {
  for (const question of ['How do I tag @Support?', 'Can I auto-price Spout Pouches?', 'What is the MOQ for a 145 × 120 mm Three Side Seal roll?']) {
    assert.ok(shouldUseGuruLearning(question), question);
  }
  const payload={answer:'Use Quick Quote.',citation:{title:'Source',version:1,source:'stark_commercial'}};
  assert.equal(readGuruLearningAnswer({...payload,href:'/quick-quote'})?.href,'/quick-quote');
  assert.equal(readGuruLearningAnswer({...payload,href:'https://untrusted.invalid/quick-quote'})?.href,undefined);
});
