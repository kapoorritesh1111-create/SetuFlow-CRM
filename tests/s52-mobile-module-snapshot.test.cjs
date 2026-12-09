const assert = require('node:assert/strict');
const test = require('node:test');
const { build } = require('esbuild');

const compiled = build({
  entryPoints: ['src/lib/modules/workspace-module-snapshot.server.ts'],
  platform: 'node', format: 'cjs', bundle: true, write: false,
  plugins: [{ name: 'scope-fixture', setup(plugin) {
    plugin.onResolve({ filter: /^(server-only|@\/lib\/supabase\/server|@\/lib\/workspace\/platform-support)$/ }, x => ({ path: x.path, namespace:'fixture' }));
    plugin.onLoad({ filter: /./, namespace:'fixture' }, x => ({
      contents: ({
        'server-only': '',
        '@/lib/supabase/server': 'export function createClient() { return globalThis.mobileSnapshotFixture.db; }',
        '@/lib/workspace/platform-support': 'export function isVerifiedPlatformSupport(userId) { return globalThis.mobileSnapshotFixture.support(userId); }',
      })[x.path],
    }));
  } }],
}).then(buildResult => {
  const loaded = { exports:{} };
  new Function('module', 'exports', buildResult.outputFiles[0].text)(loaded, loaded.exports);
  return loaded.exports.readWorkspaceModuleSnapshot;
});

test('server bootstrap uses authorized tenant-specific RLS grants and explicit Support verification', async () => {
  const load = await compiled;
  const calls = [];
  const ws = { user:{id:'actor-a'}, organization:{id:'tenant-a'}, membership:{id:'member-a'}, canAccessAdmin:false };
  let explicitSupport = false;
  let mode = 'ok';
  let aborted = false;
  globalThis.mobileSnapshotFixture = {
    db:{from(table){
      calls.push(table);
      return {select(){return this},eq(key,value){calls.push([key,value]);return this},abortSignal(signal){
        if (mode === 'stall') return new Promise(() => signal.addEventListener('abort', () => { aborted = true; }, {once:true}));
        if (mode === 'error') return Promise.resolve({data:null,error:{message:'unavailable'}});
        return Promise.resolve({data:[{module_key:'full_crm',enabled:true},{module_key:'setu_guru',enabled:false},{module_key:'bogus',enabled:true}],error:null});
      }};
    }},
    support(userId){calls.push(['support',userId]);return Promise.resolve(explicitSupport);},
  };
  try {
    assert.equal(await load({...ws,membership:null}),null);
    assert.deepEqual(calls,[]);
    const basic = await load(ws);
    assert.deepEqual(basic, {
      userId:'actor-a', organizationId:'tenant-a',
      grants:[{module_key:'full_crm',enabled:true},{module_key:'setu_guru',enabled:false}],
      canAccessAdmin:false,isPlatformSupport:false,
    });
    assert.deepEqual(calls,['org_module_grants',['organization_id','tenant-a'],['support','actor-a']]);
    explicitSupport = true;
    const support = await load(ws);
    assert.equal(support.isPlatformSupport,true);
    assert.equal(support.canAccessAdmin,true);
    assert.ok(support.grants.some(grant => grant.module_key === 'setu_guru' && grant.enabled === true));
    mode = 'error';
    assert.equal(await load(ws),null,'a database error never implies grant access');
    mode = 'stall';
    assert.equal(await load(ws,30),null);
    assert.equal(aborted,true);
  } finally {
    delete globalThis.mobileSnapshotFixture;
  }
});
