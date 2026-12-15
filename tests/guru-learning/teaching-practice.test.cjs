const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { require: load } = require('tsx/cjs/api');
const support = {userId:'support', expertUserId:'expert', canPracticeTeaching:true, canPublish:false};
const expert = {userId:'expert', expertUserId:'expert', canPracticeTeaching:false, canPublish:true};
let access, calls=[];
const original = Module._load;
Module._load = function(name, ...args) {
  if (name === '@/lib/setu-guru/learning-access.server') return {
    guruRequestOriginOk: req => req.headers.get('origin') === 'https://fixture.invalid',
    getGuruLearningAccess: async ({reportUnavailable} = {}) => {
      if (access === 'offline') {
        if (reportUnavailable) throw new Error('fixture access unavailable');
        return null;
      }
      return access && ({...access, service:{rpc:async (...args) => {
      calls.push(args); return {data:[{id:'fixture',version:1}]};
      }}});
    },
    GURU_UUID: /^[a-f0-9-]{36}$/i,
  };
  return original.call(this,name,...args);
};
let route;
try { route=load('../../src/app/api/setu-guru/learning/route.ts',__filename); }
finally {Module._load=original;}
const lesson={question:'Can a transparent pouch have both options?',answer:'Use only one punch feature on this machine.',source:'text'};
function req(body, origin='https://fixture.invalid'){
 return new Request('https://fixture.invalid/api/setu-guru/learning',{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify(body)});
}
test('support can preview a validated lesson but cannot publish, revise, or retire',async()=>{
 access=support; calls=[];
 const caps=await (await route.GET(new Request('https://fixture.invalid/api/setu-guru/learning?manage=1'))).json();
 assert.equal(caps.canTeach,false);
 assert.equal(caps.canPracticeTeaching,true);
 const r=await route.POST(req({...lesson,practice:true}));
 assert.equal(r.status,200);
 assert.equal(r.headers.get('cache-control'),'private, no-store');
 assert.deepEqual(await r.json(),{practice:true,question:lesson.question,answer:lesson.answer});
 assert.equal((await route.POST(req(lesson))).status,403);
 assert.equal((await route.POST(req({...lesson,practice:true,replacesKnowledgeId:'fixture'}))).status,400);
 assert.equal((await route.POST(req({...lesson,practice:true,answer:'Contact test@example.com for the answer.'}))).status,400);
 assert.equal((await route.DELETE(new Request('https://fixture.invalid/api/setu-guru/learning?id=fixture',{method:'DELETE',headers:{origin:'https://fixture.invalid'}}))).status,403);
 assert.deepEqual(calls,[]);
});
test('practice is not public or granted to other members; the teacher still publishes',async()=>{
 calls=[]; access=null;
 assert.equal((await route.POST(req({...lesson,practice:true}))).status,403);
 access={...support,canPracticeTeaching:false};
 assert.equal((await route.POST(req({...lesson,practice:true}))).status,403);
 access=support;
 assert.equal((await route.POST(req({...lesson,practice:true},'https://wrong.invalid'))).status,403);
 access=expert;
 assert.equal((await route.POST(req(lesson))).status,201);
 assert.equal(calls.length,1);
 assert.equal(calls[0][0],'app_s52_guru_pilot_publish');
 assert.equal(calls[0][1].p_actor,'expert');
});

test('capabilities distinguish explicit denial from lookup failure and neither can publish',async()=>{
 const capRequest = new Request('https://fixture.invalid/api/setu-guru/learning');
 calls=[];
 access=null;
 let response=await route.GET(capRequest);
 assert.equal(response.status,200);
 assert.equal((await response.json()).enabled,false);
 access='offline';
 response=await route.GET(capRequest);
 assert.equal(response.status,503);
 assert.equal(response.headers.get('cache-control'),'private, no-store');
 assert.deepEqual(await response.json(),{error:'Guru learning is temporarily unavailable.'});
 assert.equal((await route.POST(req(lesson))).status,403);
 assert.deepEqual(calls,[]);
 access=expert;
 assert.deepEqual(await (await route.GET(capRequest)).json(),{
   enabled:true,canTeach:true,canPracticeTeaching:false,expertAvailable:false,canReviewExpert:true,
 });
});
