import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  canAccessStarkSetuChat, hasOwnStarkChatMembership, canUseStarkChatProductionPilot, isSetuChatCoreEnabled, isSetuChatEntryPath, isSetuChatPricingHelpPreview, isSetuChatPricingHelpEnabled,
  isSetuChatPreview, setuChatApprovalInboxPath, setuChatEntryLinks, setuChatInboxPath, STARK_CHAT_ORG,
} from '../../src/features/setu-chat/pilot';

test('Preview integrations require the Preview environment independently of core Chat', () => {
  for (const [env, enabled, expected] of [['preview','1',true],['preview','0',false],['production','1',false],['development','1',false]] as const) {
    assert.equal(isSetuChatPreview(env, enabled), expected);
  }
});
test('core Chat opens only under the flag for its own deployment environment', () => {
  for (const [env, preview, production, expected] of [
    ['preview','1','0',true], ['preview','0','1',false],
    ['production','0','1',true], ['production','1','0',false],
    ['production','1','true',false], ['development','1','1',false],
  ] as const) assert.equal(isSetuChatCoreEnabled(env, preview, production), expected);
});
test('core Chat admits only the current active Stark member, not a tenant override or another user', () => {
  const member = { organization_id: STARK_CHAT_ORG, user_id: 'self', is_active: true };
  assert.equal(canAccessStarkSetuChat(STARK_CHAT_ORG, 'self', member), true);
  assert.equal(canAccessStarkSetuChat(null, 'self', member), false);
  assert.equal(canAccessStarkSetuChat('another-org', 'self', member), false);
  assert.equal(canAccessStarkSetuChat(STARK_CHAT_ORG, null, member), false);
  assert.equal(canAccessStarkSetuChat(STARK_CHAT_ORG, 'another-user', member), false);
  assert.equal(canAccessStarkSetuChat(STARK_CHAT_ORG, 'self', null), false);
  assert.equal(canAccessStarkSetuChat(STARK_CHAT_ORG, 'self', { ...member, organization_id: 'another-org' }), false);
  assert.equal(canAccessStarkSetuChat(STARK_CHAT_ORG, 'self', { ...member, is_active: false }), false);
  assert.equal(canAccessStarkSetuChat(STARK_CHAT_ORG, 'self', { ...member, is_active: null }), false);
});
test('a Production pilot admits only explicitly listed users and leaves Preview unchanged', () => {
  const id='38e9e568-0d63-47d6-b8bf-c258dac8d80c';
  assert.equal(canUseStarkChatProductionPilot(id, 'production', ''),false);
  assert.equal(canUseStarkChatProductionPilot(id, 'production', '*'),false);
  assert.equal(canUseStarkChatProductionPilot(id, 'production', id+',not-an-id'),true);
  assert.equal(canUseStarkChatProductionPilot(id, 'production', 'other'+id),false);
  assert.equal(canUseStarkChatProductionPilot(null, 'production', id),false);
  assert.equal(canUseStarkChatProductionPilot(id, 'preview', ''),true);
});

test('only users with their own active Stark membership can request the Chat workspace switch', () => {
  const stark = { organization_id: STARK_CHAT_ORG, user_id: 'ritesh', is_active: true };
  const other = { ...stark, organization_id: 'other-org' };
  assert.equal(hasOwnStarkChatMembership('ritesh', [other, stark]), true);
  assert.equal(hasOwnStarkChatMembership('ritesh', [other, { ...stark, is_active: false }]), false);
  assert.equal(hasOwnStarkChatMembership('support', [other, stark]), false);
  assert.equal(hasOwnStarkChatMembership(null, [stark]), false);
  assert.equal(hasOwnStarkChatMembership('ritesh', []), false);
});

test('middleware, sign-in, inbox and CRM launch use the same core availability', () => {
  const source = (file: string) => readFileSync(file, 'utf8');
  assert.match(source('middleware.ts'), /\|\| isSetuChatEntryPath\(pathname\)/);
  assert.match(source('src/features/setu-chat/pilot.ts'), /isSetuChatEntryPath\(pathname: string, enabled = isSetuChatCoreEnabled\(\)\)/);
  for (const path of ['page.tsx', 'sign-in/page.tsx', 'inbox/page.tsx']) {
    assert.match(source('src/app/setu-chat/' + path), /if \(!isSetuChatCoreEnabled\(\)\) notFound\(\)/);
  }
  assert.match(source('src/app/(app)/layout.tsx'), /isSetuChatCoreEnabled\(\) &&\s+canAccessStarkSetuChat\(/);
  assert.match(source('src/app/setu-chat/inbox/page.tsx'), /if \(!canAccessStarkSetuChat\([^)]+\)\) \{\s*if \(!hasOwnStarkChatMembership\([^)]+\)\) notFound\(\)/);
  assert.match(source('src/app/setu-chat/sign-in/page.tsx'), /<LoginForm next=\{next\}/);
  assert.match(source('src/app/setu-chat/inbox/page.tsx'), /if \(!workspace.user\) redirect\(entry.signIn\)/);
});
test('core routes keep a validated conversation through sign-in and ignore Preview-only approval IDs', () => {
  const conversation = '38e9e568-0d63-47d6-b8bf-c258dac8d80c';
  const approval = '4b510402-29a1-4332-a25c-2262073e7812';
  assert.deepEqual(setuChatEntryLinks({ conversation, approval }, false), {
    inbox: '/setu-chat/inbox?conversation=' + conversation,
    signIn: '/setu-chat/sign-in?conversation=' + conversation,
    approval: undefined,
    conversation,
  });
  assert.deepEqual(setuChatEntryLinks({ conversation, approval }, true), {
    inbox: '/setu-chat/inbox?approval=' + approval,
    signIn: '/setu-chat/sign-in?approval=' + approval,
    approval,
    conversation: undefined,
  });
  for (const query of [undefined, { conversation: '//outside.test', approval: '/outside' },
    { conversation: [conversation], approval } as unknown as { conversation: string; approval: string }]) {
    assert.deepEqual(setuChatEntryLinks(query, false), {
      inbox: '/setu-chat/inbox', signIn: '/setu-chat/sign-in', approval: undefined, conversation: undefined,
    });
  }
});
test('Pricing Help stays off in the hosted core preview unless its data service is enabled', () => {
  assert.equal(isSetuChatPricingHelpPreview('preview','1','0'), false);
  assert.equal(isSetuChatPricingHelpPreview('preview','0','1'), false);
  assert.equal(isSetuChatPricingHelpPreview('production','1','1'), false);
  assert.ok(isSetuChatPricingHelpPreview('preview','1','1'));
});
test('production Pricing Help takes its own explicit flag and active core', () => {
  const cases = [
    ['preview', '1', '1', '0', '0', true],
    ['preview', '1', '0', '1', '1', false],
    ['production', '1', '1', '1', '0', false],
    ['production', '1', '1', '0', '1', false],
    ['production', '0', '0', '1', '1', true],
    ['production', '0', '0', '1', 'true', false],
    ['development', '1', '1', '1', '1', false],
  ] as const;
  for (const [env, preview, feature, prod, prodFeature, expected] of cases)
    assert.equal(isSetuChatPricingHelpEnabled(env, preview, feature, prod, prodFeature), expected);
});

test('Chat Pricing Help never requires switching on the broader Guru learning UI', () => {
  const access = readFileSync('src/lib/setu-guru/learning-access.server.ts','utf8');
  assert.match(access, /getChatPricingHelpAccess\(\)[\s\S]*!isSetuChatPricingHelpEnabled\(\)[\s\S]*loadNamedExpertAccess\(false, true\)/);
  assert.match(access, /SETU_GURU_LEARNING_ENABLED !== '1'/);
  assert.match(access, /requireOwnMembership && \(workspace.membership.organization_id !== GURU_STARK_ORG[\s\S]*workspace.membership.user_id !== userId/);
});

test('only a conversation ID can survive redirect or login return', () => {
  const id = '38e9e568-0d63-47d6-b8bf-c258dac8d80c';
  assert.equal(setuChatInboxPath(id), '/setu-chat/inbox?conversation=' + id);
  for (const value of ['//outside.test','?next=//outside.test','x','/dashboard']) assert.equal(setuChatInboxPath(value), '/setu-chat/inbox');
});
test('only the scoped Chat documents and assets bypass generic CRM login', () => {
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
