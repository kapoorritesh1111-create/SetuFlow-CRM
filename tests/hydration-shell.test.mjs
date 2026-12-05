import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInThisContext } from 'node:vm';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import ts from 'typescript';
import { require as requireTs } from 'tsx/cjs/api';
import { mockEnvironment } from './helpers/mock-environment.mjs';

const { NextRequest } = createRequire(import.meta.url)('next/server');
const { middleware } = requireTs('../middleware.ts', import.meta.url);

const desktopRedirect = readFileSync('src/components/shell/DesktopRedirect.tsx', 'utf8');
const appShell = readFileSync('src/components/layout/app-shell.tsx', 'utf8');
const onboardingPage = readFileSync('src/app/onboarding/page.tsx', 'utf8');
const wizard = readFileSync('src/app/onboarding/OnboardingWizard.tsx', 'utf8');
const adminOnboardingAlias = readFileSync('src/app/(app)/admin/client-onboarding/page.tsx', 'utf8');
const adminOnboardingPage = readFileSync('src/app/(app)/admin/client-management/page.tsx', 'utf8');

function loadDesktopRedirect() {
  const { outputText } = ts.transpileModule(desktopRedirect, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
    },
    fileName: 'DesktopRedirect.tsx',
  });
  const exports = {};
  runInThisContext(`(function (require, exports) { ${outputText}\n})`)(createRequire(import.meta.url), exports);
  return exports.DesktopRedirect;
}

test('hydration baseline: desktop-only mobile redirect does not read window during first render', (t) => {
  const DesktopRedirect = loadDesktopRedirect();
  const serverHtml = renderToString(createElement(DesktopRedirect));
  assert.match(serverHtml, /Open on desktop/);
  assert.match(serverHtml, /setuflowcrm\.com/);
  assert.match(serverHtml, /Copy link for desktop/);

  // React executes the initial render without running effects. Simulate a
  // browser global, but fail if render depends on a browser-only value.
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  t.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else delete globalThis.window;
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: new Proxy({}, { get: (_, key) => assert.fail(`Initial render accessed window.${String(key)}`) }),
  });
  assert.equal(renderToString(createElement(DesktopRedirect)), serverHtml);
});

test('hydration baseline: admin desktop-only routes keep public onboarding form outside login wall', () => {
  const desktopRoutes = appShell.match(/const desktopOnlyRoutes\s*=\s*\[([^\]]+)\]/)?.[1].match(/\/[-\w]+/g) ?? [];
  const mobileRoutes = appShell.match(/const canonicalMobileRoutes\s*=\s*\[([^\]]+)\]/)?.[1].match(/\/[-\w]+/g) ?? [];
  for (const route of ['/admin', '/pipeline', '/products']) assert.ok(desktopRoutes.includes(route), `Expected desktop-only: ${route}`);
  assert.ok(mobileRoutes.includes('/quotes'), 'Quotes has a canonical mobile path');
  assert.ok(!desktopRoutes.includes('/quotes'), 'The desktop gate must not block mobile Quotes');
  assert.match(onboardingPage, /<OnboardingWizard \/>/);
  assert.match(wizard, /<form[^>]*action="\/api\/public\/client-onboarding" method="post"/);
  assert.doesNotMatch(onboardingPage + wizard, /requireWorkspace|require[A-Za-z]*AdminWorkspace|AppShell/);
  assert.match(adminOnboardingAlias, /await requireSetuInternalAdminWorkspace\(\)/);
  assert.match(adminOnboardingAlias, /redirect\('\/admin\/client-management'\)/);
  assert.match(adminOnboardingPage, /await requireSetuInternalAdminWorkspace\(\)/);
  assert.match(adminOnboardingPage, /<Link href=\{INTAKE_URL\}[^>]*>Open intake form/);
});

test('public onboarding pages and exact invitation links are reachable without a session', async (t) => {
  mockEnvironment(t, {
    NEXT_PUBLIC_SUPABASE_URL: 'https://fixture.supabase.test',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fictional-anon-key',
  });
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Route classification is offline.'));
  const token = 'fictional_token_example_01234567';
  for (const path of ['/onboarding', '/onboarding/received', '/api/public/client-onboarding', `/invite/${token}`]) {
    const response = await middleware(new NextRequest(`https://www.example.test${path}`));
    assert.equal(response.headers.get('x-middleware-next'), '1', path);
    assert.equal(response.headers.get('location'), null, path);
  }
  for (const path of ['/onboarding/private', '/admin/client-management', `/invite/${token}/extra`]) {
    const response = await middleware(new NextRequest(`https://www.example.test${path}`));
    assert.equal(response.status, 307, path);
    assert.equal(new URL(response.headers.get('location')).pathname, '/client-login', path);
  }
  assert.equal(fetch.mock.callCount(), 0);
});
