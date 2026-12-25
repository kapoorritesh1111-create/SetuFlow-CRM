import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';

const source = readFileSync(new URL('../../src/lib/mail/mail-only-host.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { getMailOnlyHost, getMailOnlyRoute, mailOnlyReturnTo, isConfiguredPreviewMailAlias } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

test('only the two requested exact hosts receive the Mail-only policy', () => {
  assert.equal(getMailOnlyHost('MAIL.SETUGROUPS.COM:443'), 'mail.setugroups.com');
  assert.equal(getMailOnlyHost('mail.setuflowcrm.com'), 'mail.setuflowcrm.com');
  for (const host of ['www.setuflowcrm.com', 'setuflowcrm.com', 'setu-flow-crm.vercel.app', 'mail.setugroups.com.example.org', 'other.mail.setugroups.com', 'mail.setugroups.com@other.example', null]) {
    assert.equal(getMailOnlyHost(host), null);
  }
});

test('ordinary Mail, password sign-in, support organization selection and assets remain available', () => {
  for (const path of ['/mail', '/mail/message/abc-123', '/client-login','/login','/reset-password','/auth/confirm','/support','/api/mail/attachments','/api/mail/compose/guru','/api/mail/active-mailbox','/api/mail/organizer','/api/logout','/setu-mail-only-manifest.webmanifest','/setu-mail-sw.js','/icons/setu-mail.svg','/_next/static/chunks/asset.js']) {
    assert.equal(getMailOnlyRoute(path, 'GET'), 'allow', path);
  }
  assert.equal(getMailOnlyRoute('/api/mail/send', 'POST'), 'allow');
  assert.equal(getMailOnlyRoute('/support', 'POST'), 'allow');
  assert.equal(getMailOnlyRoute('/', 'GET'), 'inbox');
  assert.equal(getMailOnlyRoute('/dashboard', 'HEAD'), 'inbox');
  assert.equal(getMailOnlyRoute('/dashboard', 'POST'), 'not-found');
});

test('CRM, product shell, administration and Drive are not available on Mail-only hosts', () => {
  for (const path of ['/dashboard/analytics','/leads','/api/leads','/api/modules/grants','/api/quotes/a/pdf','/admin/mail','/api/mail/admin','/api/mail/webhooks/resend','/api/mail/crm-links','/mail/crm-context/abc','/mail/workspace','/mail/workspace/drive','/api/workspace/drive','/calendar/linker','/calendar/booking','/calendar/outcomes','/api/calendar/link-options','/api/calendar/booking-page','/api/calendar/reminders/process','/api/calendar/zoom','/contacts/other','/profile','/manifest.json','/sw.js']) {
    for (const method of ['GET', 'POST']) assert.equal(getMailOnlyRoute(path, method), 'not-found', path);
  }
});

test('sign-in returns only to safe Communications pages', () => {
  assert.equal(mailOnlyReturnTo('/mail/message/abc-123?view=thread'), '/mail/message/abc-123?view=thread');
  for(const path of ['/calendar','/calendar/settings','/contacts']) assert.equal(mailOnlyReturnTo(path),path);
  for (const path of [null, '/leads', '/mail/workspace', '/dashboard', '//other.example/mail', 'https://other.example/mail','/\\other.example/mail','/mail/../profile','/mail/message/a%2fb']) assert.equal(mailOnlyReturnTo(path), '/mail', path);
});

test('the Mail-only manifest has Communications shortcuts and reopens the inbox', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../public/setu-mail-only-manifest.webmanifest', import.meta.url), 'utf8'));
  assert.equal(manifest.start_url, '/mail?app=setu-mail');
  assert.deepEqual(manifest.shortcuts.map(shortcut => shortcut.url), ['/mail?app=setu-mail','/calendar?app=setu-mail','/contacts?app=setu-mail']);
});

test('standalone Mail checks the active tenant on the server and never calls the blocked CRM grants endpoint', () => {
  const layout = readFileSync(new URL('../../src/app/(app)/layout.tsx', import.meta.url), 'utf8');
  const mailBranch = layout.slice(layout.indexOf('  if (mailOnly) {'), layout.indexOf('  const supabase = await createClient();'));
  assert.match(mailBranch, /await requireOrganizationModule\(workspace\.organization\.id, 'setu_mail'\)/);
  assert.match(mailBranch, /<AuthenticatedShellRouter mailOnly/);
  assert.match(mailBranch, /\{children\}/);
  assert.doesNotMatch(mailBranch, /ModuleAccessGuard/);
  assert.match(layout.slice(layout.indexOf('  const supabase = await createClient();')), /<ModuleAccessGuard organizationId=\{workspace\.organization\.id\} userId=\{workspace\.user\.id\}>\{children\}<\/ModuleAccessGuard>/);
});

test('only exact standalone Calendar/People pages and scoped methods are accessible',()=>{
  for(const path of ['/calendar','/calendar/settings','/contacts']) {
    assert.equal(getMailOnlyRoute(path,'GET'),'allow');
    assert.equal(getMailOnlyRoute(path,'POST'),'not-found');
  }
  assert.equal(getMailOnlyRoute('/api/calendar','PATCH'),'allow');
  assert.equal(getMailOnlyRoute('/api/contacts','POST'),'allow');
  assert.equal(getMailOnlyRoute('/api/contacts/00000000-0000-4000-8000-000000000000','PATCH'),'allow');
  assert.equal(getMailOnlyRoute('/api/contacts/00000000-0000-4000-8000-000000000000','GET'),'not-found');
  assert.equal(getMailOnlyRoute('/api/calendar/availability','PUT'),'allow');
  assert.equal(getMailOnlyRoute('/api/calendar/preferences','PUT'),'allow');
  assert.equal(getMailOnlyRoute('/api/calendar/availability','DELETE'),'not-found');
});

test('Drive is opt-in, exact host-route scope does not open transcript or CRM APIs',()=>{
  for (const method of ['GET','HEAD','POST']) {
    assert.equal(getMailOnlyRoute('/mail/workspace/drive',method,false),'not-found');
    assert.equal(getMailOnlyRoute('/api/workspace/drive/library',method,false),'not-found');
  }
  assert.equal(getMailOnlyRoute('/mail/workspace/drive','GET',true),'allow');
  assert.equal(getMailOnlyRoute('/mail/workspace/drive','POST',true),'not-found');
  assert.equal(getMailOnlyRoute('/api/workspace/drive/library','POST',true),'allow');
  assert.equal(getMailOnlyRoute('/api/workspace/drive/library','GET',true),'not-found');
  for(const path of ['/api/modules/grants','/api/leads','/mail/workspace/drive/other','/api/workspace/drive/meeting-transcripts','/api/workspace/meet-guest/123','/meet-pilot/event/123']) {
    for(const method of ['GET','POST'])assert.equal(getMailOnlyRoute(path,method,true),'not-found',path);
  }
});

test('an explicitly configured, fresh S54 Preview Mail alias uses standalone policy without changing exact CRM host',()=>{
  const now=Date.parse('2026-12-23T18:30:00Z');
  const host='setu-flow-crm-git-protected-mail-branch.vercel.app';
  const env={VERCEL:'1',VERCEL_ENV:'preview',VERCEL_TARGET_ENV:'preview',VERCEL_PROJECT_ID:'prj_j3kkTnBcjXKyLLEw9IEMXBfVzfFG',
    VERCEL_DEPLOYMENT_ID:'dpl_abcdefghijklmnopqrst',VERCEL_URL:'immutable-preview.vercel.app',VERCEL_PROJECT_PRODUCTION_URL:'www.setuflowcrm.com',
    VERCEL_GIT_COMMIT_REF:'feature/s54-workspace-integration',SETU_WORKSPACE_PREVIEW_BRANCH:'feature/s54-workspace-integration',
    VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),SETU_WORKSPACE_PREVIEW_COMMIT:'a'.repeat(40),SETU_WORKSPACE_PREVIEW_ENABLED:'true',
    SETU_WORKSPACE_PREVIEW_MAIL_HOST:host,SETU_WORKSPACE_PREVIEW_START:'2026-12-23T18:00:00Z',SETU_WORKSPACE_PREVIEW_END:'2026-12-24T18:00:00Z'};
  assert.equal(getMailOnlyHost(host,env,now),host);
  assert.equal(getMailOnlyHost(env.VERCEL_URL,env,now),null);
  for(const modified of [{VERCEL_ENV:'production'},{VERCEL_PROJECT_ID:'other'},{VERCEL_GIT_COMMIT_SHA:'b'.repeat(40)},{SETU_WORKSPACE_PREVIEW_BRANCH:'main'},{SETU_WORKSPACE_PREVIEW_END:'2026-12-23T18:10:00Z'},{SETU_WORKSPACE_PREVIEW_MAIL_HOST:env.VERCEL_URL}])assert.equal(getMailOnlyHost(host,{...env,...modified},now),null);
  assert.equal(getMailOnlyHost(host+'.example.test',env,now),null);
  assert.equal(isConfiguredPreviewMailAlias(host,env),true);
  const middleware=readFileSync(new URL('../../src/middleware.ts',import.meta.url),'utf8');
  assert.match(middleware,/if \(!mailHost && isConfiguredPreviewMailAlias/);
});

test('standalone inbox bootstrap allows only authenticated-handler read methods at the exact /api/mail path',()=>{
  assert.equal(getMailOnlyRoute('/api/mail','GET'),'allow');
  assert.equal(getMailOnlyRoute('/api/mail','HEAD'),'allow');
  for(const method of ['POST','PUT','PATCH','DELETE']) assert.equal(getMailOnlyRoute('/api/mail',method),'not-found');
  const route=readFileSync(new URL('../../src/app/api/mail/route.ts',import.meta.url),'utf8');
  assert.match(route,/if \(!workspace.user\)/);
  assert.match(route,/if \(!workspace.organization \|\| !workspace.membership\)/);
  assert.match(route,/module_key', 'setu_mail'/);
  assert.match(route,/resolveUserMailbox\(supabase, organizationId, userId\)/);
  for(const path of ['/api/modules/grants','/api/mail/admin','/api/mail/webhooks/resend','/api/mail/crm-links','/api/leads','/mail/workspace/drive']) assert.equal(getMailOnlyRoute(path,'GET'),'not-found',path);
});

test('multi-room Meet exposes only exact event and API operations with the verified production gate',()=>{
  const id='00000000-0000-4000-8000-000000000000';
  const page='/meet/event/'+id,room='/api/workspace/meet-rooms/'+id,schedule='/api/workspace/calendar/meet-v3';
  for(const path of [page,room,schedule]) for(const method of ['GET','POST']) assert.equal(getMailOnlyRoute(path,method,true,false),'not-found');
  assert.equal(getMailOnlyRoute(page,'GET',true,true),'allow');
  assert.equal(getMailOnlyRoute(page,'POST',true,true),'not-found');
  for(const path of [room,schedule]){
    assert.equal(getMailOnlyRoute(path,'POST',true,true),'allow');
    assert.equal(getMailOnlyRoute(path,'GET',true,true),'not-found');
  }
  for(const path of ['/meet/event/invalid','/meet/event/'+id+'/other','/meet-pilot/event/'+id,'/api/workspace/meet-guest/'+id,'/api/leads'])for(const method of ['GET','POST'])assert.equal(getMailOnlyRoute(path,method,true,true),'not-found');
});
test('standalone private transcript route is separately gated and never exposes the old pilot',()=>{
  const route='/api/workspace/drive/meeting-transcripts-v3';
  assert.equal(getMailOnlyRoute(route,'POST',true,true,false),'not-found');
  assert.equal(getMailOnlyRoute(route,'POST',true,true,true),'allow');
  assert.equal(getMailOnlyRoute(route,'GET',true,true,true),'not-found');
  assert.equal(getMailOnlyRoute('/api/workspace/drive/meeting-transcripts','POST',true,true,true),'not-found');
});

test('Mail-only host allows exact participant RSVP pages without opening other CRM routes',()=>{
 const token='12345678-1234-4234-8234-123456789abc';
 assert.equal(getMailOnlyRoute('/rsvp/'+token,'GET'),'allow');
 assert.equal(getMailOnlyRoute('/rsvp/'+token,'POST'),'not-found');
 assert.equal(getMailOnlyRoute('/api/calendar/rsvp/'+token,'GET'),'allow');
 assert.equal(getMailOnlyRoute('/api/calendar/rsvp/'+token,'POST'),'allow');
 assert.equal(getMailOnlyRoute('/api/calendar/rsvp/'+token,'DELETE'),'not-found');
 assert.equal(getMailOnlyRoute('/api/calendar/rsvp/not-a-token','POST'),'not-found');
 assert.equal(getMailOnlyRoute('/api/calendar/rsvp/'+token+'/extra','GET'),'not-found');
});
