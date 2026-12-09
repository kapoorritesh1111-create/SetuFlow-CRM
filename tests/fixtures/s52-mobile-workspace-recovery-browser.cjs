/* CHROMIUM_EXECUTABLE_PATH=/path/to/chromium node tests/fixtures/s52-mobile-workspace-recovery-browser.cjs
   Real mobile Home and entitlement provider. Local browser fixtures only. */
const assert = require('node:assert/strict');
const { build } = require('esbuild');
const { chromium, devices, expect } = require('@playwright/test');
const base = 'https://mobile-workspace-fixture.invalid';
const org = 'fixture-org-a';
const userId = 'fixture-support-user';
const verified = { organizationId: org, userId, canAccessAdmin: true, grants: [{ module_key: 'full_crm', enabled: true }] };
const imports = `
import React from 'react';
import MobileHome from './src/app/(mobile)/mobile/page';
import { MobilePermissionsProvider } from './src/features/mobile/components/mobile-permissions';
function Workspace({initial}) {
  return <MobilePermissionsProvider organizationId="${org}" userId="${userId}" initialPermissions={initial}>
    <MobileHome />
  </MobilePermissionsProvider>
}
`;

function bundle(contents, server) {
  return build({
    bundle: true, platform: server ? 'node' : 'browser', write: false,
    jsx: 'automatic', format: server ? 'cjs' : 'iife', define: { 'process.env.NODE_ENV': '"production"' },
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: imports + contents },
    plugins: [{ name: 'next-link-fixture', setup(plugin) {
      plugin.onResolve({ filter: /^next\/link$/ }, () => ({ path: 'next-link', namespace: 'fixture' }));
      plugin.onLoad({ filter: /next-link/, namespace: 'fixture' }, () => ({
        contents: 'import React from "react"; export default function Link(props){return React.createElement("a",props)}',
        resolveDir: process.cwd(),
      }));
    } }],
  });
}

(async () => {
  const [server, client] = await Promise.all([
    bundle(`import { renderToString } from 'react-dom/server';
      export const render = initial => renderToString(<Workspace initial={initial}/>);`, true),
    bundle(`import { hydrateRoot } from 'react-dom/client';
      hydrateRoot(document.querySelector('#fixture'), <Workspace initial={window.fixtureSeed}/>);`, false),
  ]);
  const serverModule = { exports: {} };
  new Function('module', 'exports', 'require', server.outputFiles[0].text)(serverModule, serverModule.exports, require);
  const render = serverModule.exports.render;
  assert.match(render(verified), /Continue with customers/);
  assert.doesNotMatch(render(null), /Continue with customers/);
  assert.match(render(null), /Retry permissions/);
  assert.match(render(undefined), /Reload workspace/);

  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-software-rasterizer'] });
  try {
    for (const platform of ['iPhone 13', 'Pixel 7']) {
      for (const scenario of ['slow', 'no-seed', 'expired', 'other-user', 'other-org']) {
        const ctx = await b.newContext(devices[platform]);
        const initial = scenario === 'no-seed' ? null : verified;
        const tab = await ctx.newPage();
        const errors = [];
        let grantCalls = 0;
        tab.on('pageerror', error => errors.push(error.message));
        await tab.addInitScript(() => {
          const realTimeout = window.setTimeout;
          window.setTimeout = (fn, ms, ...rest) => realTimeout(fn, ms === 7000 ? 350 : ms, ...rest);
        });
        await ctx.route('**/*', async route => {
          const url = new URL(route.request().url());
          if (url.origin !== base) return route.abort();
          if (url.pathname === '/fixture.js') return route.fulfill({ body:client.outputFiles[0].text, contentType:'application/javascript' });
          if (url.pathname === '/api/modules/grants') {
            grantCalls += 1;
            if (scenario === 'expired') return route.fulfill({ status:401,json:{error:'sign_in_required'} });
            if (scenario === 'other-user') return route.fulfill({ json:{...verified,userId:'different-person'} });
            if (scenario === 'other-org') return route.fulfill({ json:{...verified,organizationId:'different-org'} });
            if (grantCalls === 1) return;
            return route.fulfill({ json:verified });
          }
          if (url.pathname === '/api/mobile/workspace-summary') {
            return route.fulfill({ json:{organizationId:'different-org',leads:938472,quotes:234323,team:null,partial:false} });
          }
          return route.fulfill({ contentType:'text/html; charset=utf-8',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id=fixture>'
            + render(initial) + '</div><script>window.fixtureSeed=' + JSON.stringify(initial) + ';</script><script src="/fixture.js"></script>' });
        });
        await tab.goto(base + '/mobile');
        const lead = tab.getByRole('link', { name:/Continue with customers/ });
        const owner = tab.getByRole('link', { name:/Open owner command center/ });
        if (['expired','other-user','other-org'].includes(scenario)) {
          await expect(tab.getByText('Workspace access has changed.')).toBeVisible();
          await expect(lead).toHaveCount(0);
          await expect(owner).toHaveCount(0);
          await expect(tab.getByRole('link', { name:'Reload workspace' })).toHaveAttribute('href','/mobile');
        } else {
          await expect(tab.getByText('Workspace permissions could not load.')).toBeVisible();
          if (scenario === 'slow') await expect(lead).toHaveAttribute('href','/leads');
          else await expect(lead).toHaveCount(0);
          await tab.getByRole('button', { name:'Retry permissions' }).tap();
          await expect(tab.getByText('Workspace permissions could not load.')).toHaveCount(0);
          await expect(lead).toHaveAttribute('href','/leads');
          await expect(tab.getByText('Data unavailable')).toBeVisible();
          await expect(tab.getByText(/938.?472/)).toHaveCount(0);
          await expect(tab.getByRole('button', { name:'Retry summary' })).toBeVisible();
        }
        assert.deepEqual(errors,[]);
        await ctx.close();
      }
      console.log(platform + ': mobile Home renders verified access, recovers from stalled grants, rejects stale same-org user and cross-org responses, clears on expiry, and rejects cross-org summary data.');
    }
  } finally { await b.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
