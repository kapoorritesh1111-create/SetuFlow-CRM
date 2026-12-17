import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {crmLoginDestination,mailLoginDestination,previewSignInEntry} from '../../src/lib/workspace/transcript/preview-sign-in.mjs';
const now=Date.now(),host='s52-synthetic.vercel.app';
const scope={VERCEL:'1',VERCEL_ENV:'preview',VERCEL_TARGET_ENV:'preview',VERCEL_PROJECT_ID:'prj_j3kkTnBcjXKyLLEw9IEMXBfVzfFG',
  VERCEL_GIT_COMMIT_REF:'feature/s52-packaging-business-intelligence',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),
  VERCEL_DEPLOYMENT_ID:'dpl_abcdefghijklmnop',VERCEL_URL:host,VERCEL_PROJECT_PRODUCTION_URL:'production.vercel.app',
  SETU_WORKSPACE_PREVIEW_ENABLED:'true',SETU_WORKSPACE_PREVIEW_COMMIT:'a'.repeat(40),SETU_WORKSPACE_PREVIEW_HOST:host,
  SETU_WORKSPACE_PREVIEW_START:new Date(now-1000).toISOString(),SETU_WORKSPACE_PREVIEW_END:new Date(now+60000).toISOString()};
test('both distinct links are on the same immutable Sprint 52 Preview and use the existing sign-in',()=>{
 assert.deepEqual(previewSignInEntry(scope,host,now),{crm:'/crm/sign-in',mail:'/mail/sign-in'});
 assert.equal(crmLoginDestination,'/client-login?next=%2Fdashboard');
 assert.equal(mailLoginDestination,'/mail');
});
test('neither new link activates on production, alias, wrong build, expired scope or other host',()=>{
 for(const alternate of [{VERCEL_ENV:'production'}, {VERCEL_TARGET_ENV:'production'},
   {SETU_WORKSPACE_PREVIEW_COMMIT:'b'.repeat(40)},{SETU_WORKSPACE_PREVIEW_HOST:'alias.vercel.app'},
   {SETU_WORKSPACE_PREVIEW_END:new Date(now-1).toISOString()}])
  assert.equal(previewSignInEntry({...scope,...alternate},host,now),null);
 assert.equal(previewSignInEntry(scope,'mail.setuflowcrm.com',now),null);
});
test('real Next pages use the verified Preview binding and fixed landing destinations',()=>{
 const crm=readFileSync('src/app/(auth)/crm/sign-in/page.tsx','utf8');
 const mail=readFileSync('src/app/(auth)/mail/sign-in/page.tsx','utf8');
 const inbox=readFileSync('src/app/(app)/mail/page.tsx','utf8');
 assert.match(crm,/previewSignInEntry[^;]+notFound\(\)/);
 assert.match(crm,/redirect\(crmLoginDestination\)/);
 assert.match(mail,/previewSignInEntry[^;]+notFound\(\)/);
 assert.match(mail,/<LoginForm next=\{mailLoginDestination\}/);
 assert.match(inbox,/requireOrganizationModule\(workspace\.organization\.id, 'setu_mail'\)/);
 assert(!mail.includes('searchParams'));assert(!crm.includes('searchParams'));
});

test('Vercel runtime identity binds its immutable host without a self-referential build variable',()=>{
 const {SETU_WORKSPACE_PREVIEW_HOST:_,...platform}=scope;
 assert(previewSignInEntry(platform,host,now));
 assert.equal(previewSignInEntry(platform,'branch-preview-alias.vercel.app',now),null);
});
