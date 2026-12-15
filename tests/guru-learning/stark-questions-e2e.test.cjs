const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const Module = require('node:module');
const test = require('node:test');
const { require: load } = require('tsx/cjs/api');

const pglite = process.env.S52_PGLITE_MODULE;
const org = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const otherOrg = '3327b9a7-aadb-44b0-9793-30c4045d3c92';
const teacher = 'aaaaaaaa-1111-4111-8111-111111111111';
const sales = 'bbbbbbbb-1111-4111-8111-111111111111';
const outsider = 'cccccccc-1111-4111-8111-111111111111';
const origin = 'https://guru-e2e.invalid';

// The wording exercises the recorded topics. Answers are deliberately synthetic,
// not assertions of packaging specs, prices, or tenant publication state.
const examples = [
  ['Can a transparent center seal pouch for an air freshener have both a Euro hole and a tear notch?',
    'Fixture: check the approved setup for the two opening features.',
    'Air freshener: can the center seal pouch have a tear notch and Euro hole?'],
  ['What laminate structure do you recommend for a stand up zipper pouch for hygroscopic powder?',
    'Fixture: verify the powder application against the approved barrier selection.',
    'Stand-up zipper pouch laminate for hygroscopic powder?',
    'What is the ideal structure of a stand-up zipper pouch for a powder that attracts moisture?'],
  ['What material do you recommend for a pouch with a clear or transparent window, gloss versus matte?',
    'Fixture: compare the approved constructions for both window finishes.',
    'Glossy clear-window pouch versus frosted-window pouch',
    'Transparent window in a matte pouch'],
  ['Can I get a custom 100 mm bottom gusset on a 140 mm wide stand up zipper pouch?',
    'Fixture: confirm the custom gusset tooling request with production.',
    'Custom bottom gusset: 100 mm for a 140 mm stand-up zipper pouch?'],
];

function req(path, method = 'GET', payload) {
  return new Request(origin + '/api/setu-guru/learning' + path, {
    method, headers: { origin, 'content-type':'application/json' },
    ...(payload ? { body:JSON.stringify(payload) } : {}),
  });
}

test('Teach Guru, versioned answers to the four packaging questions, and role boundaries use the actual routes and migrated database', {skip:!pglite}, async () => {
  const { PGlite } = await import(pglite);
  const db = new PGlite();
  let current = teacher;
  let currentOrg = org;
  const calls = [];
  const commercialQuestions = [];
  const original = Module._load;
  const previousVercel = process.env.VERCEL_ENV;
  process.env.VERCEL_ENV = 'preview';
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create table public.organizations(id uuid primary key);
      create table public.organization_members(organization_id uuid,user_id uuid,is_active boolean);
      create table public.packaging_intelligence_events(organization_id uuid,event_type text,created_at timestamptz default now());
      insert into organizations values('${org}'),('${otherOrg}');
      insert into organization_members values('${org}','${teacher}',true),('${org}','${sales}',true),('${otherOrg}','${outsider}',true);`);
    await db.exec(readFileSync('supabase/migrations/20261208141541_s52_guru_learning_pilot.sql','utf8'));
    await db.query('insert into setu_guru_learning_private.pilot_config values($1,$2,true)',[org,teacher]);
    await db.exec('set role service_role');
    const rpc = (name, args) => {
      calls.push({name,args});
      const input = {
        app_s52_guru_pilot_access: [args.p_actor],
        app_s52_guru_pilot_publish: [args.p_actor,args.p_question,args.p_answer,args.p_source,args.p_replaces,args.p_source_case],
        app_s52_guru_pilot_answer: [args.p_actor,args.p_question,args.p_topic],
        app_s52_guru_pilot_summary: [args.p_actor],
        app_s52_guru_pilot_retire: [args.p_actor,args.p_id],
      }[name];
      assert.ok(input, name);
      const placeholder = input.map((_, i) => '$'+(i+1)).join(',');
      // PostgREST shapes scalar and table-valued RPC results differently.
      const scalar = ['app_s52_guru_pilot_summary','app_s52_guru_pilot_retire'].includes(name);
      const pending = db.query(scalar ? `select public.${name}(${placeholder}) as value` : `select * from public.${name}(${placeholder})`, input)
        .then(({ rows }) => ({data:scalar ? rows[0].value : rows}), error => ({error:{code:error.code}}));
      return Object.assign(pending,{abortSignal:() => pending});
    };
    Module._load = function(name, ...args) {
      if (name === '@/lib/workspace/auth') return {getWorkspaceAccess:async()=>({
        user:{id:current},organization:{id:currentOrg},membership:{is_active:true},
      })};
      if (name === '@/lib/supabase/server') return {createClient:async()=>({})};
      if (name === '@/lib/supabase/admin') return {createAdminSupabaseClient:()=>({rpc})};
      if (name === '@/lib/setu-guru/guru-record-faq.server') return {getGuruRecordFaqAnswer:async()=>({answer:'Authorized CRM fixture.'})};
      if (name === '@/lib/setu-guru/stark-commercial-answer.server') return {
        getStarkCommercialAnswer:async(_,question)=>{
          commercialQuestions.push(question);
          return {answer:'Governed commercial fixture.'};
        },
      };
      return original.call(this,name,...args);
    };
    const learning = load('../../src/app/api/setu-guru/learning/route.ts',__filename);
    const query = load('../../src/app/api/setu-guru/learning/query/route.ts',__filename);
    Module._load = original;

    const teacherCaps = await learning.GET(req(''));
    assert.equal(teacherCaps.headers.get('cache-control'),'private, no-store');
    assert.deepEqual(await teacherCaps.json(),{
      enabled:true,canTeach:true,canPracticeTeaching:false,expertAvailable:false,canReviewExpert:true,
    });
    const lessons = new Map();
    for (const [question, answer] of examples) {
      const response = await learning.POST(req('','POST',{question,answer,source:'text'}));
      assert.equal(response.status,201,question);
      lessons.set(question,await response.json());
    }
    current = sales;
    assert.deepEqual(await (await learning.GET(req('?manage=1'))).json(),{
      enabled:true,canTeach:false,canPracticeTeaching:false,expertAvailable:true,canReviewExpert:false,
    });
    assert.equal((await learning.POST(req('','POST',{
      question:examples[0][0],answer:'Attempt to publish from a sales account.',source:'text',
    }))).status,403);
    for (const [question, answer, ...phrased] of examples) {
      for (const q of [question,...phrased]) {
        const response = await query.POST(req('/query','POST',{question:q,route:'/quick-quote'}));
        assert.equal(response.status,200);
        assert.deepEqual(await response.json(),{
          answer,citation:{title:question,version:1,knowledgeId:lessons.get(question).id},
        },q);
      }
    }
    const before = calls.filter(c=>c.name==='app_s52_guru_pilot_answer').length;
    for (const question of [
      'What is the MOQ for a stand up zipper pouch for hygroscopic powder?',
      'What is the price of a glossy-window stand-up pouch?',
      'What is the biggest size of a glossy-window stand-up pouch?',
    ]) assert.deepEqual(await (await query.POST(req('/query','POST',{question}))).json(),{answer:'Governed commercial fixture.'});
    assert.equal(commercialQuestions.length,3);
    assert.equal(calls.filter(c=>c.name==='app_s52_guru_pilot_answer').length,before);
    current = outsider;
    currentOrg = otherOrg;
    assert.equal((await (await learning.GET(req(''))).json()).enabled,false);
    assert.deepEqual(await (await query.POST(req('/query','POST',{question:examples[2][0]}))).json(),{});

    current = teacher;
    currentOrg = org;
    const [question,,windowQuestion] = examples[2];
    const id = lessons.get(question).id;
    const retired = await learning.DELETE(req('?id='+id,'DELETE'));
    assert.equal(retired.status,200);
    assert.deepEqual(await retired.json(),{retired:true});
    current = sales;
    const response = await query.POST(req('/query','POST',{question:windowQuestion}));
    assert.equal((await response.json()).citation?.knowledgeId,undefined);
  } finally {
    Module._load = original;
    if (previousVercel === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previousVercel;
    await db.close();
  }
});
