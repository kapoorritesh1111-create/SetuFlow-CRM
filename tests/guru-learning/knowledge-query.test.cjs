const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { require: load } = require('tsx/cjs/api');

const matched = {
  knowledge_id: 'ab9ce2ce-612b-472c-9f9c-9c8476f56875',
  title: 'How do I schedule a meeting?',
  answer: 'Confirm who should attend and select Schedule meeting on the customer inquiry.',
  version: 2,
};
let mode;
const calls = [];
process.env.VERCEL_ENV = 'preview';
function rpc(name, args) {
  calls.push({ name, args });
  return { async abortSignal(signal) {
  assert.ok(signal instanceof AbortSignal);
  if (mode === 'exception') throw new Error('synthetic failure');
  if (mode === 'error') return { error: { code: '57014' } };
  return { data: mode === 'match' ? [matched] : [] };
  } };
}
const originalLoad = Module._load;
Module._load = function(name, ...args) {
  if (name === '@/lib/setu-guru/learning-access.server') return {
    guruRequestOriginOk: req => req.headers.get('origin') === 'https://fixture.invalid',
    getGuruLearningAccess: async () => mode === 'denied' ? null : { userId: 'fixture-teammate', service: { rpc } },
  };
  if (name === '@/lib/setu-guru/guru-record-faq.server') return {
    getGuruRecordFaqAnswer: async intent => {
      calls.push({ record: intent });
      if (intent.kind === 'next_meeting') return { answer: 'No matching contact or upcoming meeting in this workspace.', recordHref: '/leads/meetings' };
      return { answer: 'Confirmed version total: INR 13,000.', recordHref: '/quotes?quoteId=ab9ce2ce-612b-472c-9f9c-9c8476f56875' };
    },
  };
  if (name === '@/lib/setu-guru/stark-commercial-answer.server') return {
    getStarkCommercialAnswer: async (_access, question) => {
      calls.push({ commercial: question }); return { answer: 'Reviewed commercial fixture' };
    },
  };
  return originalLoad.call(this, name, ...args);
};
let POST;
try { ({ POST } = load('../../src/app/api/setu-guru/learning/query/route.ts', __filename)); }
finally { Module._load = originalLoad; }

async function ask(question, origin = 'https://fixture.invalid') {
  const r = await POST(new Request('https://fixture.invalid/api/setu-guru/learning/query', {
    method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ question }),
  }));
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  return { status: r.status, body: await r.json() };
}

test('a reviewed answer wins over generic procedural help and cites the version', async () => {
  calls.length = 0; mode = 'match';
  const { body } = await ask('How can I log a customer meeting?');
  assert.deepEqual(body, {
    answer: matched.answer,
    citation: { title: matched.title, version: 2, knowledgeId: matched.knowledge_id },
  });
  assert.deepEqual(calls, [{
    name: 'app_s52_guru_pilot_answer',
    args: { p_actor: 'fixture-teammate', p_question: 'How can I log a customer meeting?', p_topic:'inbound' },
  }]);
});

test('a missing, timed out or failed approved-answer lookup uses the existing workflow guide', async () => {
  for (mode of ['none', 'error', 'exception']) {
    const { body } = await ask('How can I log a customer meeting?');
    assert.match(body.answer, /Schedule meeting/);
    assert.equal(body.citation.source, 'sprint52_workflow');
  }
});

test('private access and authoritative paths still precede lesson retrieval', async () => {
  calls.length = 0; mode = 'match';
  assert.deepEqual(await ask('How do I schedule a meeting?', 'https://outsider.invalid'), { status: 403, body: {} });
  mode = 'denied';
  assert.deepEqual((await ask('How do I schedule a meeting?')).body, {});
  mode = 'match';
  assert.deepEqual((await ask('How many leads did we win this week?')).body, {});
  assert.deepEqual((await ask('What is the HSN for a pouch?')).body, {});
  assert.deepEqual((await ask('What is the status of order SF-O-260701-001?')).body, {});
  assert.equal(calls.length, 0);
  const commercial = 'What is the MOQ for a 145 × 120 mm Three Side Seal roll?';
  assert.equal((await ask(commercial)).body.answer, 'Reviewed commercial fixture');
  assert.deepEqual(calls, [{ commercial }]);
});

test('meeting and Quick Quote directions do not read the lesson RPC', async () => {
  calls.length = 0; mode = 'match';
  const meet = (await ask('How do I create a meeting?')).body;
  const quote = (await ask('Where do I create a quick quote?')).body;
  assert.deepEqual(meet.actions, ['inbound','leads']);
  assert.match(meet.answer, /Schedule meeting/);
  assert.deepEqual(quote.actions, ['quickQuote']);
  assert.match(quote.answer, /Open Quick Quote/);
  assert.deepEqual(calls, []);
});

test('a named sent-quote request is read-only and does not consult published lessons or catalog help', async () => {
  calls.length = 0; mode = 'match';
  const body = (await ask('What is the total amount of the quote sent to Test Sample Packaging?')).body;
  assert.equal(body.citation.source, 'crm_record');
  assert.match(body.answer, /INR 13,000/);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].record);
});

test('the named next meeting goes to scoped records, never generic user guidance', async () => {
  calls.length = 0; mode = 'match';
  const {body} = await ask('When is the next meeting for Mayank Kumar?');
  assert.equal(body.recordHref, '/leads/meetings');
  assert.equal(body.citation.source, 'crm_record');
  assert.equal(calls[0]?.record?.kind, 'next_meeting');
  assert.equal(calls.length, 1);
});

const applicationQuestions = [
  'Can a transparent center seal pouch for an air freshener have both a Euro hole and a tear notch?',
  'What laminate structure do you recommend for a stand up zipper pouch for hygroscopic powder?',
  'What material do you recommend for a pouch with a clear window, gloss versus matte?',
  'Can I get a custom 100 mm bottom gusset on a 140 mm wide stand up zipper pouch?',
  'Glossy clear-window pouch versus frosted-window pouch',
];

test('packaging application questions and terse window comparisons can reach tenant lessons', async () => {
  mode = 'match';
  for (const question of applicationQuestions) {
    calls.length = 0;
    const { body } = await ask(question);
    assert.equal(body.citation?.knowledgeId, matched.knowledge_id, question);
    assert.equal(calls[0]?.args?.p_topic, 'packaging', question);
    assert.equal(calls.length, 1, question);
  }
});

test('application lessons cannot take over pricing, MOQ or current size limits', async () => {
  mode = 'match';
  for (const question of [
    'What is the price of a custom 100 mm bottom gusset on a stand up zipper pouch?',
    'What is the MOQ for a stand up zipper pouch for hygroscopic powder?',
    'What is the largest size for a stand up zipper pouch with a custom gusset?',
    'What is the biggest size of a glossy-window stand-up pouch?',
    'What is the price of a glossy-window stand-up pouch?',
  ]) {
    calls.length = 0;
    const { body } = await ask(question);
    assert.equal(body.answer, 'Reviewed commercial fixture');
    assert.deepEqual(calls, [{ commercial: question }]);
  }
});

test('when no lesson matches, the existing governed packaging guidance still answers', async () => {
  mode = 'none';
  calls.length = 0;
  const question = applicationQuestions[1];
  assert.equal((await ask(question)).body.answer, 'Reviewed commercial fixture');
  assert.equal(calls[0].name, 'app_s52_guru_pilot_answer');
  assert.deepEqual(calls[1], { commercial: question });
});

test('the reported due-meetings question returns the actual Today and Awaiting outcome screens', async () => {
  calls.length = 0; mode = 'match';
  for (const question of ['Where can I find meetings due', 'Where do I see meetings due today?', 'How do I find today’s meetings?', 'Where can I see meetings scheduled for today?']) {
    const {body} = await ask(question);
    assert.deepEqual(body.actions, ['meetingsToday','meetingsAwaiting'], question);
    assert.match(body.answer, /Customer Meetings → Today/);
  }
  assert.deepEqual((await ask('Where can I see overdue meetings?')).body.actions, ['meetingsAwaiting']);
  assert.deepEqual((await ask('Where are my upcoming meetings?')).body.actions, ['meetings']);
  const {guruAnswerActions} = load('../../src/lib/setu-guru/answer-actions.ts', __filename);
  assert.deepEqual(guruAnswerActions(['meetingsToday','meetingsAwaiting'], true).map(a => a.href),
    ['/leads/meetings?view=today', '/leads/meetings?view=awaiting']);
  assert.deepEqual(calls, []);
  mode = 'denied';
  assert.deepEqual((await ask('Where can I find meetings due')).body, {});
});
