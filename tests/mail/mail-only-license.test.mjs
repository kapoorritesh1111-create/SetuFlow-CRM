import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

// Exercise the actual server-side entitlement used by the Mail-only layout,
// with an RLS-scoped fixture instead of live mail or a real account.
test('Mail-only server entitlement remains fail-closed for an unlicensed or wrong tenant', async () => {
  const mocks = {
    'next/navigation': "export function notFound(){throw new Error('not-found')}",
    '@/lib/supabase/server': 'export function createClient(){return globalThis.mailLicenseFixture.db}',
    '@/lib/workspace/auth': 'export function getCurrentWorkspace(){return globalThis.mailLicenseFixture.workspace}',
    '@/lib/workspace/platform-support': 'export function isVerifiedPlatformSupport(){return false}',
  };
  const bundle = await build({
    entryPoints: ['src/lib/modules/require-organization-module.ts'],
    platform: 'node', format: 'cjs', bundle: true, write: false,
    plugins: [{ name: 'mail-license-fixture', setup(plugin) {
      plugin.onResolve({filter:/^(next\/navigation|@\/lib\/supabase\/server|@\/lib\/workspace\/(auth|platform-support))$/}, x=>({path:x.path,namespace:'mock'}));
      plugin.onLoad({filter:/.*/,namespace:'mock'}, x=>({contents:mocks[x.path]}));
    }}],
  });
  const loaded = {exports:{}};
  new Function('module','exports',bundle.outputFiles[0].text)(loaded,loaded.exports);
  const gate = loaded.exports.requireOrganizationModule;
  let enabled = true;
  let error = null;
  const calls = [];
  const workspace = { user:{id:'mail-user'}, organization:{id:'tenant-a'}, membership:{id:'member-a'} };
  globalThis.mailLicenseFixture = {workspace,db:{from(table){calls.push(table);return {
    select(){return this},eq(key,value){calls.push([key,value]);return this},
    maybeSingle(){return Promise.resolve({data:enabled===null?null:{enabled},error});},
  }}}};
  try {
    await gate('tenant-a','setu_mail');
    assert.deepEqual(calls,['org_module_grants',['organization_id','tenant-a'],['module_key','setu_mail']]);
    enabled=false;
    await assert.rejects(gate('tenant-a','setu_mail'),/not-found/);
    enabled=null;
    await assert.rejects(gate('tenant-a','setu_mail'),/not-found/);
    enabled=true;error={message:'temporary database error'};
    await assert.rejects(gate('tenant-a','setu_mail'),/not-found/);
    error=null;
    await assert.rejects(gate('tenant-b','setu_mail'),/not-found/);
    globalThis.mailLicenseFixture.workspace={...workspace,membership:null};
    await assert.rejects(gate('tenant-a','setu_mail'),/not-found/);
  } finally {delete globalThis.mailLicenseFixture;}
});
