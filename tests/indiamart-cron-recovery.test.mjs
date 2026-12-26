import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function load(file, dependencies, env = {}, fakeFetch = globalThis.fetch) {
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  });
  const module = { exports: {} };
  const require = (name) => {
    if (!(name in dependencies)) throw new Error('Unexpected test dependency: ' + name);
    return dependencies[name];
  };
  new Function('require', 'module', 'exports', 'process', 'fetch', outputText)(require, module, module.exports, { env }, fakeFetch);
  return module.exports;
}
const server = 'src/features/integrations/indiamart/server.ts';
const cron = 'src/app/api/cron/indiamart-sync/route.ts';
const fakeOrg = '00000000-0000-4000-8000-000000000001';
const fakeId = '00000000-0000-4000-8000-000000000002';
const day = 24 * 60 * 60_000;
const minute = 60_000;
const now = new Date('2026-05-03T10:30:00Z');

test('catch-up takes oldest bounded interval and advances by covered window, not wall time', () => {
  const { resolveWindow } = load(server, { 'server-only': {}, '@/lib/supabase/service-role': {} });
  const before = new Date(now - 28 * 60 * minute);
  const a = resolveWindow({ last_window_end: before, last_successful_sync_at: before }, now, 1440, true);
  assert.equal(a.start.getTime(), before.getTime() - 5 * minute);
  assert.equal(a.end - a.start, day);
  const b = resolveWindow({ last_window_end: a.end, last_successful_sync_at: now }, new Date(now.getTime() + 10*minute), 1440, true);
  assert.equal(b.start.getTime(), a.end.getTime() - 5 * minute);
  assert.equal(b.end.getTime(), now.getTime() + 10*minute);
  const c = resolveWindow({ last_window_end: b.end }, new Date(now.getTime() + 20*minute), 1440, true);
  assert.equal(c.end - c.start, 15*minute);
  assert.throws(() => resolveWindow({ last_window_end: 'bad' }, now, 1440, true), /invalid/);
  assert.throws(() => resolveWindow({ last_window_end: new Date(now-366*day) }, now, 1440, true), /retention/);
});

function cronFixture(rows, { error = null, expectedSecret = 'synthetic-cron-secret' } = {}) {
  const attempts = [];
  const db = {
    rpc: async (name) => { assert.equal(name, 'indiamart_cron_candidates'); return { data: rows, error }; },
    from: (table) => {
      assert.equal(table, 'integrations');
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { configuration: { preserved: true } } }) }) }),
        update: (patch) => ({ eq: async () => { attempts.push({ heartbeat: patch.configuration }); return {}; } })
      };
    }
  };
  const mod = load(cron, {
    'next/server': { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
    '@/lib/supabase/service-role': { createServiceRoleClient: (options) => { assert.equal(options.fresh, true); return db; } },
    '@/features/integrations/indiamart/server': { syncIndiaMartOrganization: async (org, options) => { attempts.push({ org, options }); return { fetched: 2, inserted: 1, updated: 1, windowStart:'2026-05-01', windowEnd:'2026-05-02' }; } }
  }, { CRON_SECRET: expectedSecret });
  const get = (secret) => mod.GET({ headers:{get:() => secret ? 'Bearer '+secret : ''},nextUrl:new URL('https://qa.invalid/api/cron/indiamart-sync') });
  return { get, attempts };
}

test('cron skips paused and cooldown rows, syncs enabled canonical row exactly once', async () => {
  const fixture = cronFixture([
    { id: fakeId, organization_id: fakeOrg, enabled: true, configuration: {} },
    { id: 'paused', organization_id: 'paused', enabled: false, configuration: {} },
    { id: 'cooldown', organization_id: 'cooldown', enabled: true, configuration:{ last_successful_sync_at: new Date().toISOString() } }
  ]);
  assert.equal((await fixture.get(null)).status, 401);
  const result = await fixture.get('synthetic-cron-secret');
  assert.equal(result.status, 200);
  assert.equal(result.body.providerRows, 3);
  assert.equal(result.body.organizations, 2);
  const calls=fixture.attempts.filter(x=>x.org);
  assert.deepEqual(calls,[{org:fakeOrg,options:{lookbackMinutes:1440,catchUp:true}}]);
  assert.equal(fixture.attempts[0].heartbeat.cron_last_status,'running');
  assert.equal(fixture.attempts.at(-1).heartbeat.cron_last_status,'success');
  assert.equal(fixture.attempts.at(-1).heartbeat.preserved,true);
});

test('cron fails explicitly if canonical DB query fails; no provider request', async () => {
  const f = cronFixture(null, {error:{message:'synthetic DB failure'}});
  assert.equal((await f.get('synthetic-cron-secret')).status,500);
  assert.deepEqual(f.attempts,[]);
});

function syncFixture({ payload, active = true, syncEnabled = true, existingIds = [], previousEnd = new Date(Date.now() - 28*60*minute).toISOString() }) {
  const calls = { provider:[], upserts:[], configUpdates:[], events:[], groups:0 };
  let configuration = { sync_enabled: syncEnabled, last_window_end: previousEnd, last_successful_sync_at: previousEnd, unrelated_setting:'preserve' };
  const db = {
    rpc: async (name) => {
      if(name==='get_integration_credential_service') return { data:'synthetic-provider-key' };
      assert.equal(name,'group_recent_indiamart_buyer_events');
      calls.groups++;
      return {};
    },
    from:(table) => {
      if (table==='integrations') return {
        select: () => {
          const query = { eq:() => query, limit:() => query, maybeSingle:async()=>({data:{id:fakeId,organization_id:fakeOrg,is_active:active,configuration}}) };
          return query;
        },
        update:(patch)=>({eq:async()=>{ calls.configUpdates.push(patch); configuration=patch.configuration; return {}; }})
      };
      if (table==='lead_intake_staging') return {
        select:()=>{const q={eq:()=>q,in:async()=>({data:existingIds.map(external_contact_id=>({external_contact_id}))})};return q;},
        upsert:async(rows,options)=>{calls.upserts.push({rows,options});return {};}
      };
      assert.equal(table,'integration_events');
      return {insert:async(event)=>{calls.events.push(event);return {};}};
    }
  };
  const mod=load(server,{'server-only':{},'@/lib/supabase/service-role':{createServiceRoleClient:options=>{assert.equal(options.fresh,true);return db;}}},{},
    async(url,opts)=>{calls.provider.push({start:url.searchParams.get('start_time'),end:url.searchParams.get('end_time'),cache:opts.cache});return {ok:true,status:200,text:async()=>JSON.stringify(payload)}});
  return {calls, run:()=>mod.syncIndiaMartOrganization(fakeOrg,{lookbackMinutes:1440,catchUp:true})};
}

test('real adapter deduplicates overlapping IDs and preserves unrelated config and assignment fields',async()=>{
  const f=syncFixture({existingIds:['old'],payload:{CODE:200,TOTAL_RECORDS:3,RESPONSE:[{UNIQUE_QUERY_ID:'old'},{UNIQUE_QUERY_ID:'new'},{UNIQUE_QUERY_ID:'new'}]}});
  const result=await f.run();
  assert.equal(result.fetched,3);assert.equal(result.inserted,1);assert.equal(result.updated,1);
  assert.equal(f.calls.provider.length,1);assert.equal(f.calls.provider[0].cache,'no-store');
  assert.equal(f.calls.upserts[0].rows.length,2);
  assert.equal(f.calls.upserts[0].options.onConflict,'organization_id,source_provider,external_contact_id');
  for(const row of f.calls.upserts[0].rows){assert.equal(row.organization_id,fakeOrg);assert.equal(row.source_provider,'indiamart');assert.equal('setu_assigned_user_id' in row,false);assert.equal('qualified_lead_id' in row,false);}
  assert.equal(f.calls.configUpdates[0].configuration.last_window_end,result.windowEnd);
  assert.equal(f.calls.configUpdates[0].configuration.unrelated_setting,'preserve');
  assert.equal(f.calls.configUpdates[0].is_active,undefined);
  assert.equal(f.calls.events[0].status,'success');
});

test('empty provider response is successful only with documented status, and clears covered interval',async()=>{
  const f=syncFixture({payload:{CODE:204,MESSAGE:'There are no leads in the given time duration.',TOTAL_RECORDS:0,RESPONSE:[]}});
  assert.equal((await f.run()).inserted,0);
  assert.equal(f.calls.upserts.length,0);assert.equal(f.calls.configUpdates.length,1);
});

test('malformed, incomplete, denied or missing-ID response cannot advance coverage cursor',async()=>{
  for(const payload of [
    {},
    {CODE:200,TOTAL_RECORDS:5,RESPONSE:[{UNIQUE_QUERY_ID:'one'}]},
    {CODE:429,TOTAL_RECORDS:0,RESPONSE:[]},
    {CODE:200,TOTAL_RECORDS:1,RESPONSE:[{NAME:'no-id'}]},
  ]){
    const f=syncFixture({payload});
    await assert.rejects(f.run());
    assert.equal(f.calls.configUpdates.length,0);
    assert.equal(f.calls.upserts.length,0);
    assert.equal(f.calls.events[0].status,'failed');
  }
});

test('a pause observed before the real fetch stops even after a previously enabled cron listing',async()=>{
  const f=syncFixture({active:false,payload:{CODE:200,TOTAL_RECORDS:0,RESPONSE:[]}});
  await assert.rejects(f.run(),/paused/);
  assert.equal(f.calls.provider.length,0);
  assert.equal(f.calls.configUpdates.length,0);
});
