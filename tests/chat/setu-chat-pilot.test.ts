import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isSetuChatEntryPath, isSetuChatPricingHelpPreview, isSetuChatPreview, setuChatApprovalInboxPath, setuChatInboxPath } from '../../src/features/setu-chat/pilot';

test('standalone Chat is opt-in on Preview only', () => {
  for (const [env, enabled, expected] of [['preview','1',true],['preview','0',false],['production','1',false],['development','1',false]] as const) {
    assert.equal(isSetuChatPreview(env, enabled), expected);
  }
});
test('Pricing Help stays off in the hosted core preview unless its data service is enabled', () => {
  assert.equal(isSetuChatPricingHelpPreview('preview','1','0'), false);
  assert.equal(isSetuChatPricingHelpPreview('preview','0','1'), false);
  assert.equal(isSetuChatPricingHelpPreview('production','1','1'), false);
  assert.ok(isSetuChatPricingHelpPreview('preview','1','1'));
});
test('only a conversation ID can survive redirect or login return', () => {
  const id = '38e9e568-0d63-47d6-b8bf-c258dac8d80c';
  assert.equal(setuChatInboxPath(id), '/setu-chat/inbox?conversation=' + id);
  for (const value of ['//outside.test','?next=//outside.test','x','/dashboard']) assert.equal(setuChatInboxPath(value), '/setu-chat/inbox');
});
test('only the scoped Preview documents and assets bypass generic CRM login', () => {
  for (const path of ['/setu-chat/inbox','/setu-chat/sign-in','/setu-chat/sw.js']) {
    assert.ok(isSetuChatEntryPath(path, true));
    assert.equal(isSetuChatEntryPath(path, false), false);
  }
  for (const path of ['/api/setu-chat/push', '/setu-chat/other','/setu-chat-elsewhere/sign-in']) {
    assert.equal(isSetuChatEntryPath(path, true), false);
  }
});
test('approval links have their own UUID-only route', () => {
  const id = '38e9e568-0d63-47d6-b8bf-c258dac8d80c';
  assert.equal(setuChatApprovalInboxPath(id), '/setu-chat/inbox?approval=' + id);
  for (const value of ['//outside.test',id + '&conversation=' + id,'not-a-card']) {
    assert.equal(setuChatApprovalInboxPath(value), '/setu-chat/inbox');
  }
});
test('Chat install identity, entry, and worker are independent and never cache conversations', () => {
  const app = JSON.parse(readFileSync('public/setu-chat/manifest.webmanifest', 'utf8'));
  const crm = JSON.parse(readFileSync('public/manifest.json', 'utf8'));
  const mail = JSON.parse(readFileSync('public/setu-mail-manifest.webmanifest', 'utf8'));
  assert.notEqual(app.id, crm.id);
  assert.notEqual(app.id, mail.id);
  assert.equal(app.display, 'standalone');
  assert.equal(app.scope, '/setu-chat/');
  assert.ok(app.start_url.startsWith(app.scope));
  const worker = readFileSync('public/setu-chat/sw.js', 'utf8');
  assert.doesNotMatch(worker, /cacheStorage|caches\.|respondWith|addEventListener\(['"]fetch/);
});
