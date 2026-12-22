const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');
const { require: loadTs } = require('tsx/cjs/api');
const { STARK_CHAT_ORG } = loadTs('../../src/features/setu-chat/pilot.ts', __filename);

const notFound = () => { throw new Error('not-found'); };
const redirect = href => { throw new Error('redirect:' + href); };
const goodId = '38e9e568-0d63-47d6-b8bf-c258dac8d80c';

test('Chat workspace action checks the signed-in membership and only writes the canonical Stark context', async () => {
  const saved = [];
  let current;
  const original = Module._load;
  const restoreEnv = ['VERCEL_ENV', 'SETU_CHAT_PRODUCTION_ENABLED'].map(key => [key, process.env[key]]);
  process.env.VERCEL_ENV = 'production';
  process.env.SETU_CHAT_PRODUCTION_ENABLED = '1';
  Module._load = function(name, ...args) {
    if (name === 'next/navigation') return { notFound, redirect };
    if (name === '@/lib/workspace/auth') {
      return { getCurrentWorkspace: async () => current,
        persistActiveOrganization: (org, user) => { saved.push([org, user]); } };
    }
    return original.call(this, name, ...args);
  };
  try {
    const { enterStarkChatWorkspace } = loadTs('../../src/app/setu-chat/inbox/workspace-action.ts', __filename);
    const form = new FormData();
    form.set('conversation', goodId);
    form.set('organization_id', 'unrelated-org');
    const own = { organization_id: STARK_CHAT_ORG, user_id: 'ritesh', is_active: true };
    current = { user: null, memberships: [] };
    await assert.rejects(enterStarkChatWorkspace(form), new RegExp('redirect:/setu-chat/sign-in\\?conversation=' + goodId));
    current = { user: { id: 'ritesh' }, memberships: [{ ...own, user_id: 'another-user' }] };
    await assert.rejects(enterStarkChatWorkspace(form), /not-found/);
    current.memberships = [{ ...own, is_active: false }];
    await assert.rejects(enterStarkChatWorkspace(form), /not-found/);
    assert.deepEqual(saved, []);
    current.memberships = [own];
    await assert.rejects(enterStarkChatWorkspace(form), new RegExp('redirect:/setu-chat/inbox\\?conversation=' + goodId));
    assert.deepEqual(saved, [[STARK_CHAT_ORG, 'ritesh']]);
    form.set('conversation', '//outside.invalid');
    await assert.rejects(enterStarkChatWorkspace(form), /^Error: redirect:\/setu-chat\/inbox$/);
  } finally {
    Module._load = original;
    for (const [key, value] of restoreEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('an eligible user in another workspace sees a switch, not the generic 404', async () => {
  const React = require('react');
  const original = Module._load;
  const previous = [process.env.VERCEL_ENV, process.env.SETU_CHAT_PRODUCTION_ENABLED];
  let current = { user: { id: 'ritesh' }, organization: { id: 'another-org' },
    memberships: [{ organization_id: STARK_CHAT_ORG, user_id: 'ritesh', is_active: true }] };
  process.env.VERCEL_ENV = 'production';
  process.env.SETU_CHAT_PRODUCTION_ENABLED = '1';
  const originalReact = global.React;
  global.React = React;
  Module._load = function(name, ...args) {
    if (name === 'next/navigation') return { notFound, redirect };
    if (name === '@/lib/workspace/auth') return { getWorkspaceAccess: async () => current };
    if (name === './workspace-action') return { enterStarkChatWorkspace: () => {} };
    if (name === '@/features/setu-chat/inbox') return { SetuChatInbox: () => null };
    return original.call(this, name, ...args);
  };
  try {
    const { default: Inbox } = loadTs('../../src/app/setu-chat/inbox/page.tsx', __filename);
    const page = await Inbox({ searchParams: { conversation: goodId } });
    const card = page.props.children;
    const [heading, , form] = card.props.children;
    assert.equal(heading.props.children, 'Open Stark Packmate Chat');
    assert.equal(form.props.children.at(-1).props.children, 'Switch to Stark Packmate');
    assert.equal(form.props.children[0].props.value, goodId);
    current = { ...current, memberships: [] };
    await assert.rejects(Inbox({}), /not-found/);
  } finally {
    Module._load = original;
    global.React = originalReact;
    for (const [key,index] of [['VERCEL_ENV',0],['SETU_CHAT_PRODUCTION_ENABLED',1]]) {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    }
  }
});
