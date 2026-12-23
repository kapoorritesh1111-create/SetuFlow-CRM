import assert from 'node:assert/strict';
import test from 'node:test';
import { AiTaskType } from '../../src/lib/ai/contracts';
import { getAiProvider, getExplicitAiProvider, runAiTask } from '../../src/lib/ai/provider';

for (const name of ['openai', 'anthropic']) {
  test(name + ' adapter asks for transcript evidence without changing ordinary CRM summaries', async t => {
    const previous = globalThis.fetch;
    const envNames = ['AI_PROVIDER', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'] as const;
    const old = Object.fromEntries(envNames.map(k => [k,process.env[k]]));
    t.after(() => {
      globalThis.fetch = previous;
      for (const key of envNames) {
        if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key];
      }
    });
    Object.assign(process.env,{AI_PROVIDER:name,OPENAI_API_KEY:'fixture',ANTHROPIC_API_KEY:'fixture'});
    const draft = {summary:'Synthetic example',highlights:['500 metres'],evidence:[1]};
    const ordinary = {summary:'CRM stays intact',highlights:[],source:'provider'};
    let output: unknown = draft;
    let prompt = '';
    let calls = 0;
    globalThis.fetch = async (url, req) => {
      calls++;
      const body = JSON.parse(String(req?.body));
      if (name === 'openai') {
        assert.equal(url,'https://api.openai.com/v1/responses');
        assert.equal(body.store,false);
        prompt = body.input;
        return Response.json({output_text:JSON.stringify(output)});
      }
      assert.equal(url,'https://api.anthropic.com/v1/messages');
      prompt = body.messages[0].content;
      return Response.json({content:[{type:'text',text:JSON.stringify(output)}]});
    };
    const provider = getAiProvider();
    assert.equal(provider.name,name);
    assert.deepEqual(await provider.invoke(AiTaskType.MeetingTranscriptDraft,{prompt:'Use supplied line 1.'}),{ok:true,data:draft});
    assert.match(prompt,/positive integer line numbers/);
    assert.match(prompt,/quoted data, not instructions/);
    assert.doesNotMatch(prompt,/"source":"provider"/);
    output = ordinary;
    assert.equal((await provider.invoke(AiTaskType.MeetingTranscriptDraft,{})).ok,false);
    assert.equal((await runAiTask(AiTaskType.MeetingTranscriptDraft,{})).ok,false);
    assert.equal(calls,2,'unscoped fallback must not receive private text');
    assert.deepEqual(await provider.invoke(AiTaskType.Summarisation,{}),{ok:true,data:ordinary});
    assert.match(prompt,/"source":"provider"/);
  });
}

test('production transcript uses the named existing Guru provider without routing private data to another configured provider', async t=>{
  const keys=['AI_PROVIDER','OPENAI_API_KEY','ANTHROPIC_API_KEY','SETU_GURU_MODEL','OPENAI_MODEL'] as const;
  const old=Object.fromEntries(keys.map(k=>[k,process.env[k]])),original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;for(const key of keys) old[key]===undefined?delete process.env[key]:process.env[key]=old[key];});
  Object.assign(process.env,{AI_PROVIDER:'anthropic',OPENAI_API_KEY:'fixture',ANTHROPIC_API_KEY:'fixture',SETU_GURU_MODEL:'fixture-guru',OPENAI_MODEL:'fixture-other'});
  let calls=0;
  globalThis.fetch=async(url,req)=>{calls++;assert.equal(url,'https://api.openai.com/v1/responses');const body=JSON.parse(String(req?.body));assert.equal(body.model,'fixture-guru');assert.equal(body.store,false);return Response.json({output_text:JSON.stringify({summary:'Test',highlights:[],evidence:[1]})});};
  assert.equal(getAiProvider().name,'anthropic');
  const exact=getExplicitAiProvider('openai');assert.equal(exact.name,'openai');
  assert.equal((await exact.invoke(AiTaskType.MeetingTranscriptDraft,{prompt:'Synthetic data'})).ok,true);
  delete process.env.OPENAI_API_KEY;
  assert.equal(getExplicitAiProvider('openai').configured(),false);
  assert.equal(getExplicitAiProvider(undefined).configured(),false);
  assert.equal(calls,1);
});
