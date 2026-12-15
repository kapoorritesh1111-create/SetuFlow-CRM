const assert = require('node:assert/strict');
const {test,before,after,beforeEach}=require('node:test');
const Module=require('node:module');
const {require:loadTs}=require('tsx/cjs/api');

const origin='https://setuflow.example';
const stark='b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const teacher='141bbb55-b6a4-4401-a11c-491bff71067c';
const projectStaff='d617291c-2476-4551-bba6-dd5cfb0cc3d9';
const voice=Uint8Array.from([0x1a,0x45,0xdf,0xa3,1,2,3,4,5,6,7,8,9,10]);
const teacherScope={organizationId:stark,userId:teacher,expertUserId:teacher,canPublish:true,service:{rpc:(...args)=>validateRpc(...args)}};
const MAX=3*1024*1024;
let route, state;
const previous={ fetch:global.fetch, key:process.env.OPENAI_API_KEY };
const validateRpc=(name,params)=>{
  assert.equal(name,'reserve_stark_guru_voice_attempt');
  assert.equal(params.p_organization_id,stark);
  assert.equal(params.p_user_id,teacher);
  assert.match(params.p_audio_hash,/^[a-f0-9]{64}$/);
  assert.deepEqual(Object.keys(params).sort(),['p_audio_hash','p_organization_id','p_user_id']);
  state.calls.push({name,hash:params.p_audio_hash});
  return {data:state.reservation,error:null};
};

before(()=>{
  const realLoad=Module._load;
  Module._load=function (specifier,...args) {
    if (specifier==='@/lib/setu-guru/learning-access.server') return {getGuruLearningAccess:async()=>state.scope, GURU_STARK_ORG:stark, guruRequestOriginOk:request=>request.headers.get('origin')===null || request.headers.get('origin')===new URL(request.url).origin};
    return realLoad.call(this,specifier,...args);
  };
  try { route=loadTs('../src/app/api/setu-guru/learning/voice/route.ts',__filename); }
  finally { Module._load=realLoad; }

  process.env.OPENAI_API_KEY='fixture-not-a-credential';
  global.fetch=async(url,request)=>{
    assert.equal(url,'https://api.openai.com/v1/audio/transcriptions');
    assert.equal(request.headers.Authorization,'Bearer fixture-not-a-credential');
    assert.equal(request.cache,'no-store');
    assert.equal(request.redirect,'error');
    assert(request.signal instanceof AbortSignal);
    assert.deepEqual([...request.body.keys()].sort(),['file','model']);
    assert.equal(request.body.get('model'),'gpt-transcribe');
    const recording=request.body.get('file');
    assert.match(recording.name,/^guru-voice\.(webm|mp4)$/);
    assert(!recording.name.includes('customer'));
    assert.deepEqual(new Uint8Array(await recording.arrayBuffer()),state.expectAudio);
    state.calls.push({name:'provider'});
    return Response.json(state.answer,{status:state.status});
  };
});

after(()=>{
  global.fetch=previous.fetch;
  if (previous.key===undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY=previous.key;
});

beforeEach(()=>{
  state={scope:teacherScope,reservation:'reserved',calls:[],status:200,answer:{text:'  Test lesson: review MOQ for roll form.  '},expectAudio:voice};
});

const upload=(overrides={})=>{
  const form=new FormData();
  form.append('audio',new Blob([overrides.bytes??voice],{type:overrides.mime??'audio/webm'}),'customer-full-name.webm');
  if (overrides.duplicateAudio) form.append('audio',new Blob([voice],{type:'audio/webm'}),'duplicate.webm');
  if (overrides.consent!==false) form.set('consent','true');
  return new Request(origin+'/api/setu-guru/learning/voice',{
    method:'POST',body:form,headers:{Origin:overrides.origin??origin,...overrides.headers},
  });
};

test('Android WebM voice → private editable transcript, without publication or storage',async()=>{
  const response=await route.POST(upload());
  assert.equal(response.status,200);
  assert.equal(response.headers.get('Cache-Control'),'private, no-store');
  assert.deepEqual(await response.json(),{transcript:'Test lesson: review MOQ for roll form.'});
  assert.deepEqual(state.calls.map(c=>c.name),['reserve_stark_guru_voice_attempt','provider']);
});

test('iPhone MP4 recorder voice uses normalized content type and unnamed private upload',async()=>{
  state.expectAudio=Uint8Array.from([0,0,0,24,102,116,121,112,77,52,65,32,0,0,0,0]);
  const response=await route.POST(upload({mime:'audio/mp4;codecs=mp4a.40.2',bytes:state.expectAudio}));
  assert.equal(response.status,200);
  assert.equal(state.calls.at(-1).name,'provider');
});

test('authorization, same-origin checks and explicit consent happen before reservation and provider',async()=>{
  assert.equal((await route.POST(upload({origin:'https://outside.example'}))).status,403);
  state.scope=null;
  assert.equal((await route.POST(upload())).status,403);
  state.scope={...teacherScope,userId:projectStaff,canPublish:false};
  assert.equal((await route.POST(upload())).status,403);
  state.scope={...teacherScope,organizationId:'d29ecc10-61e9-4188-b74e-4d5f9b4ebe32'};
  assert.equal((await route.POST(upload())).status,403);
  state.scope=teacherScope;
  assert.equal((await route.POST(upload({consent:false}))).status,400);
  assert.deepEqual(state.calls,[]);
});

test('content checks and request-byte limits block bad uploads without charging a provider attempt',async()=>{
  assert.equal((await route.POST(upload({mime:'text/plain'}))).status,415);
  assert.equal((await route.POST(upload({mime:'audio/webm',bytes:new Uint8Array(25)}))).status,415);
  assert.equal((await route.POST(upload({duplicateAudio:true}))).status,400);
  assert.equal((await route.POST(upload({bytes:new Uint8Array(MAX+1)}))).status,413);
  assert.equal((await route.POST(upload({headers:{'content-length':String(MAX+20_000)}}))).status,413);
  assert.equal((await route.POST(upload({bytes:new Uint8Array(MAX+20_000)}))).status,413);
  assert.deepEqual(state.calls,[]);
});

test('duplicate and quota responses never call provider; database errors fail closed',async()=>{
  state.reservation='duplicate';
  const duplicate=await route.POST(upload());
  assert.equal(duplicate.status,409);
  assert.equal(duplicate.headers.get('Retry-After'),'90');
  state.reservation='limited';
  assert.equal((await route.POST(upload())).status,429);
  state.reservation='not_allowed';
  assert.equal((await route.POST(upload())).status,403);
  state.reservation='unknown';
  assert.equal((await route.POST(upload())).status,503);
  assert.equal(new Set(state.calls.map(c=>c.hash)).size,1,'same user and bytes reserve under same fingerprint');
  assert(state.calls.every(c=>c.name==='reserve_stark_guru_voice_attempt'));
});

test('no-speech, oversized transcript and upstream provider failure do not leak raw details',async()=>{
  state.answer={text:''};
  assert.equal((await route.POST(upload())).status,422);
  state.answer={text:'x'.repeat(12_001)};
  assert.equal((await route.POST(upload())).status,422);
  state.status=403;
  state.answer={internalProviderDetail:'PRIVATE_KEY_SECRET'};
  const response=await route.POST(upload());
  assert.equal(response.status,502);
  assert(!((await response.text()).includes('PRIVATE_KEY_SECRET')));
});
