/* Exercises the real settings component with an inert local PushManager.
   No external network, browser endpoints, credentials, or push provider. */
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium, devices, expect } = require('@playwright/test');

async function main() {
  const root = path.resolve(__dirname, '../..');
  const bundle = await build({ absWorkingDir: root, bundle: true, write: false, jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'process.env.NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY': JSON.stringify('AQIDBA') },
    stdin: { resolveDir: root, loader: 'tsx', contents: `
      import { createRoot } from 'react-dom/client';
      import { SetuChatPushSettings } from './src/features/setu-chat/push-settings';
      createRoot(document.getElementById('app')).render(<SetuChatPushSettings userId="fixture-user" expanded={location.search.includes("expanded")} />);
    ` },
  });
  const requests = [];
  let enabled = false;
  let configured = true;
  let messageAlerts = false;
  let simulateEnableFailure = 0;
  const server = http.createServer(async (req, res) => {
    if (req.url === '/bundle.js') {
      res.setHeader('Content-Type', 'text/javascript');
      return res.end(bundle.outputFiles[0].text);
    }
    if (req.url !== '/api/setu-chat/push-subscription') {
      res.setHeader('Content-Type', 'text/html');
      return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="app"></div><script src="/bundle.js"></script>');
    }
    let chunks = '';
    for await (const chunk of req) chunks += chunk;
    const data = JSON.parse(chunks);
    requests.push(data.action);
    assert.equal(data.userId, 'fixture-user');
    res.setHeader('Content-Type', 'application/json');
    if (data.action === 'enable' && simulateEnableFailure) {
      res.statusCode = simulateEnableFailure;
      return res.end(JSON.stringify({ error: res.statusCode === 409 ? 'This subscription belongs to a different account.' : 'Device alerts are temporarily unavailable.' }));
    }
    if (data.action === 'enable') {
      assert.equal(data.endpoint, 'https://web.push.apple.com/synthetic-fixture');
      assert.equal(data.authKey, 'fixture-auth');
      assert.equal(data.p256dh, 'fixture-public');
      enabled = true;
      messageAlerts = true;
    }
    if (data.action === 'disable') { enabled = false; messageAlerts = false; }
    return res.end(JSON.stringify({ enabled, configured, messageAlerts }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH, args: ['--no-sandbox'] });
    const url = `http://127.0.0.1:${server.address().port}/`;
    const init = async (name, installed, expanded = false) => {
      const context = await browser.newContext(devices[name]);
      await context.addInitScript(standalone => {
        Object.defineProperty(navigator, 'standalone', { value: standalone });
        Object.defineProperty(window, 'Notification', { value: { permission: 'default' } });
        let sub = null;
        window.fixture = { subscribed: 0, unsubscribed: 0, userActivation: false };
        const pushManager = {
          getSubscription: async () => sub,
          async subscribe(options) {
            if (!options.userVisibleOnly) throw new Error('Browser subscription must be visible');
            window.fixture.subscribed++;
            window.fixture.userActivation = navigator.userActivation.isActive;
            sub = {
              endpoint: 'https://web.push.apple.com/synthetic-fixture',
              toJSON: () => ({ keys: { auth: 'fixture-auth', p256dh: 'fixture-public' } }),
              async unsubscribe() { window.fixture.unsubscribed++; sub = null; return true; },
            };
            return sub;
          },
        };
        const worker = {
          async register(path, { scope }) {
            if (scope !== '/setu-chat/' || path !== '/setu-chat/sw.js') throw new Error('Wrong worker scope');
            return { active: { state: 'activated' }, pushManager };
          },
        };
        Object.defineProperty(navigator, 'serviceWorker', { value: worker });
      }, installed);
      const page = await context.newPage();
      await page.goto(url + (expanded ? "?expanded=1" : ""));
      return { context, page };
    };
    for (const name of ['iPhone 13','Pixel 7','Desktop Chrome']) {
      const entry = requests.length;
      const { context, page } = await init(name, true);
      await expect(page.getByRole('button', { name: 'Enable approval alerts' })).toBeVisible();
      assert.deepEqual(requests.slice(entry), ['status']);
      assert.equal(await page.evaluate(() => window.fixture.subscribed), 0);
      await page.getByRole('button', { name: 'Enable approval alerts' }).click();
      await expect(page.getByRole('button', { name: 'Turn off approval alerts' })).toBeVisible();
      assert.equal(await page.evaluate(() => window.fixture.userActivation), true);
      await page.getByRole('button', { name: 'Turn off approval alerts' }).click();
      await expect(page.getByRole('button', { name: 'Enable approval alerts' })).toBeVisible();
      assert.equal(await page.evaluate(() => window.fixture.unsubscribed), 1);
      assert.deepEqual(requests.slice(entry), ['status','enable','disable']);
      await context.close();
      console.log('PASS', name, 'explicit opt-in and per-device opt-out');
    }
    let upgraded = await init('iPhone 13', true, true);
    await upgraded.page.getByRole('button', { name: 'Enable Chat alerts' }).click();
    await expect(upgraded.page.getByRole('button', { name: 'Turn off Chat alerts' })).toBeVisible();
    assert.equal(await upgraded.page.evaluate(() => window.fixture.userActivation), true);
    await upgraded.page.getByRole('button', { name: 'Turn off Chat alerts' }).click();
    await expect(upgraded.page.getByRole('button', { name: 'Enable Chat alerts' })).toBeVisible();
    await upgraded.context.close();
    console.log('PASS iPhone Home Screen expanded Chat alert opt-in');
    let fixture = await init('iPhone 13', false);
    await expect(fixture.page.getByText(/Add SETU Chat to your Home Screen/)).toBeVisible();
    await fixture.context.close();
    configured = false;
    fixture = await init('Desktop Chrome', true);
    await expect(fixture.page.getByText(/Device alerts aren’t available here/)).toBeVisible();
    await fixture.context.close();
    configured = true;
    simulateEnableFailure = 409;
    fixture = await init('Desktop Chrome', true);
    await fixture.page.getByRole('button', { name: 'Enable approval alerts' }).click();
    await expect(fixture.page.getByRole('status')).toContainText('different account');
    assert.equal(await fixture.page.evaluate(() => window.fixture.unsubscribed), 0);
    await fixture.context.close();
    simulateEnableFailure = 503;
    fixture = await init('Desktop Chrome', true);
    await fixture.page.getByRole('button', { name: 'Enable approval alerts' }).click();
    await expect(fixture.page.getByRole('status')).toContainText('temporarily unavailable');
    assert.equal(await fixture.page.evaluate(() => window.fixture.unsubscribed), 1);
    await fixture.context.close();
    console.log('PASS installation, unavailable configuration, shared-device conflict, and failed registration cleanup');
  } finally {
    await browser?.close();
    server.close();
  }
}

main().catch(error => { console.error(error); process.exit(1); });
