/* CHROMIUM_EXECUTABLE_PATH=/path/to/chromium node tests/fixtures/s52-mobile-chat-bell-browser.cjs
   Real React components against fake recipient records. No hosted writes or device pushes. */
const assert = require('node:assert/strict');
const { build } = require('esbuild');
const { chromium, devices, expect } = require('@playwright/test');

const org = '00000000-0000-4000-8000-000000000001';
const actor = '00000000-0000-4000-8000-000000000002';
const channel = '00000000-0000-4000-8000-000000000003';
const privateThread = '00000000-0000-4000-8000-000000000004';
const base = 'https://chat-bell-fixture.invalid';

(async () => {
  const bundle = await build({
    bundle: true, write: false, jsx: 'automatic', format: 'iife',
    define: { 'process.env.NODE_ENV': '"production"', 'process.env.NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY': '""' },
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { MobileChatNotificationBell } from './src/components/notifications/mobile-chat-notification-bell';
      import { InAppNotificationCenter } from './src/components/notifications/notification-center-live';
      import { publishChatUnread, clearChatUnread } from './src/components/notifications/chat-unread-state';
      const org = '${org}', actor = '${actor}';
      const query = new URLSearchParams(location.search);
      window.filters = [];
      const root = createRoot(document.querySelector('#app'));
      if (location.pathname === '/mobile/notifications')
        root.render(<InAppNotificationCenter organizationId={org} userId={actor} variant="page"
          initialGroup={query.get('group') === 'chat' ? 'Chat' : undefined} />);
      else if (location.pathname === '/dashboard')
        root.render(<p>Fixture opened conversation: {query.get('conversation_id')}</p>);
      else {
        root.render(<MobileChatNotificationBell organizationId={org} userId={actor} />);
        window.unread = value => publishChatUnread(org, actor, value);
        window.otherUnread = value => publishChatUnread(org, 'other', value);
        window.clear = () => clearChatUnread(org, actor);
      }
    ` },
    plugins: [{ name: 'local-fixtures', setup(plugin) {
      plugin.onResolve({ filter: /^(next\/link|@\/lib\/supabase\/client)$/ }, x => ({ path: x.path, namespace: 'fixture' }));
      plugin.onLoad({ filter: /./, namespace: 'fixture' }, x => x.path === 'next/link'
        ? { contents: 'import React from "react"; export default function Link({prefetch,...props}){return React.createElement("a",props)}', resolveDir: process.cwd() }
        : { contents: `
          export const createClient = () => ({
            from(table) {
              const filters = {};
              const chain = {
                select(){return chain}, eq(key,value){filters[key] = value;return chain},
                is(){return chain}, order(){return chain}, update(){return chain},
                limit(){
                  window.filters.push({table,...filters});
                  let rows = [];
                  if(table === 'chat_notifications' && !new URLSearchParams(location.search).has('empty'))
                    rows = [
                      {id:'mention-a',conversation_id:'${channel}',type:'mention',read:false,created_at:'2026-12-09T12:00:00Z',link:'https://example.org'},
                      {id:'private-a',conversation_id:'${privateThread}',type:'escalation',read:false,created_at:'2026-12-09T12:01:00Z',content:'Private text should not appear'},
                      {id:'invalid-a',conversation_id:'../outside',type:'mention',read:false,created_at:'2026-12-09T12:02:00Z'},
                    ];
                  return Promise.resolve({data:rows});
                }
              };
              return chain;
            }
          });
        ` });
    } }],
  });
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-software-rasterizer'] });
  try {
    for (const device of ['iPhone 13','Pixel 7']) {
      const ctx = await b.newContext(devices[device]);
      const page = await ctx.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await ctx.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== base) return route.abort();
        if (url.pathname === '/bundle.js') return route.fulfill({ body: bundle.outputFiles[0].text, contentType: 'application/javascript' });
        return route.fulfill({ body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="app"></div><script src="/bundle.js"></script>', contentType: 'text/html' });
      });
      await page.goto(base + '/mobile');
      await expect(page.getByRole('link', { name: 'Open notifications', exact: true })).toHaveAttribute('href', '/mobile/notifications');
      await page.evaluate(() => window.otherUnread(4));
      await expect(page.getByRole('link', { name: 'Open notifications', exact: true })).toBeVisible();
      await page.evaluate(() => window.unread(103));
      const bell = page.getByRole('link', { name: 'Open notifications, 103 unread Chat messages' });
      await expect(bell).toHaveText('99+');
      await page.evaluate(() => window.clear());
      await expect(page.getByRole('link', { name: 'Open notifications', exact: true })).toBeVisible();
      await page.evaluate(() => window.unread(2));
      const newBell = page.getByRole('link', { name: 'Open notifications, 2 unread Chat messages' });
      await expect(newBell).toHaveAttribute('href', '/mobile/notifications?group=chat');
      await newBell.tap();
      await expect(page.getByRole('tab', { name: /Chat/ })).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('link', { name: 'Open Chat', exact: true })).toHaveAttribute('href', '/mobile?chat=open');
      await expect(page.getByRole('link', { name: /You were mentioned in Chat/ })).toHaveAttribute('href', '/dashboard?mode=all&chat=open&conversation_id=' + channel);
      await expect(page.getByRole('link', { name: /New Chat alert/ })).toHaveAttribute('href', '/dashboard?mode=all&chat=open&conversation_id=' + privateThread);
      await expect(page.getByRole('link', { name: /You were mentioned in Chat/ })).toHaveCount(1);
      await expect(page.getByText('Private text should not appear')).toHaveCount(0);
      assert.ok((await page.evaluate(() => window.filters)).some(row => row.table === 'chat_notifications' && row.organization_id === org && row.user_id === actor && row.read === false));
      await page.getByRole('link', { name: /New Chat alert/ }).tap();
      await expect(page.getByText('Fixture opened conversation: '+privateThread)).toBeVisible();
      await page.goto(base + '/mobile/notifications?group=chat&empty=1');
      await expect(page.getByText('No unread Chat alerts.')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Open Chat', exact: true })).toBeVisible();
      assert.deepEqual(errors, []);
      await ctx.close();
      console.log(device + ': bell badge renders, shares current recipient scope and clears; Chat list persists, private contents hidden, notice links travel to the exact thread.');
    }
  } finally { await b.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
