/* Isolated owner review UI test. No database, authenticated accounts or live actions. */
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { chromium, devices } = require('@playwright/test');
const { require: tsRequire } = require('tsx/cjs/api');
const { PackagingOwnerReview } = tsRequire('../../src/features/packaging-intelligence/components/packaging-owner-review.tsx', __filename);

async function main() {
  const dir = mkdtempSync(path.join(tmpdir(), 'setu-owner-review-'));
  const root = path.resolve(__dirname, '../..');
  const input = path.join(dir, 'input.css');
  const output = path.join(dir, 'owner.css');
  const chrome = process.env.CHROMIUM_EXECUTABLE_PATH;
  let browser, server;
  try {
    writeFileSync(input, '@tailwind base; @tailwind components; @tailwind utilities;');
    execFileSync(process.execPath, [
      path.join(root, 'node_modules/tailwindcss/lib/cli.js'), '-i', input, '-o', output,
      '--config', path.join(root, 'tailwind.config.ts'), '--content', path.join(root, 'src/features/packaging-intelligence/components/packaging-owner-review.tsx'),
    ], { cwd: root, stdio: 'pipe' });
    const css = readFileSync(output, 'utf8');
    server = createServer((req, res) => {
      const url = new URL(req.url, 'http://localhost');
      const page = url.pathname;
      const days = url.searchParams.get('biPeriod');
      const owner = page === '/dashboard' || page === '/mobile/owner' || page === '/dashboard/owner-brief';
      const html = owner ? renderToStaticMarkup(React.createElement(PackagingOwnerReview, {
        dailyPath: page, focused: page === '/dashboard/owner-brief', periodLabel: days === 'yesterday' ? 'Yesterday' : 'Today (partial)', timeZone: 'Asia/Kolkata',
        metrics: { inquiries: { status: 'available', count: 6 }, quotes: { status: 'available', count: 0 }, confirmedSends: 1, won: { status: 'unavailable', reason: 'source' } },
        currentCounts: { replyNow: 3, overdue: 0, awaitingOutcome: null },
        reportQuery: 'biPeriod=' + (days || 'today'), hasRecordFilters: false,
      })) : '<h1>Existing workflow destination fixture</h1>';
      res.setHeader('Content-Type', 'text/html');
      res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>' + css + '</style><main>' + html + '</main>');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const setups = [
      ['Desktop', '/dashboard', { viewport: { width: 1280, height: 800 } }],
      ['Focused Owner Brief', '/dashboard/owner-brief', { viewport: { width: 390, height: 844 } }],
      ['iPhone 13', '/mobile/owner', devices['iPhone 13']],
      ['Pixel 7', '/mobile/owner', devices['Pixel 7']],
    ];
    for (const [label, route, options] of setups) {
      const context = await browser.newContext(options);
      const page = await context.newPage();
      await page.goto(origin + route);
      assert.ok(await page.getByRole('heading', { name: '30-minute owner review' }).isVisible());
      assert.equal(await page.getByRole('link', {name:'Today',exact:true}).getAttribute('aria-current'), 'page');
      assert.ok(await page.getByRole('link', { name: 'Overdue inbound follow-ups 0' }).isVisible());
      assert.ok(await page.getByRole('link', { name: 'Meetings awaiting outcome Count unavailable' }).isVisible());
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      await page.getByRole('link', { name: 'Yesterday', exact: true }).click();
      assert.equal(new URL(page.url()).pathname, route);
      assert.equal(new URL(page.url()).searchParams.get('biPeriod'), 'yesterday');
      assert.equal(await page.getByRole('link', {name:'Yesterday',exact:true}).getAttribute('aria-current'), 'page');
      assert.equal(await page.getByRole('link', {name:'Today',exact:true}).getAttribute('aria-current'), null);
      assert.ok(await page.getByRole('link', { name: 'Inbound replies due 3' }).isVisible());
      assert.ok(await page.getByRole('link', { name: 'Quotes pending approval Open' }).isVisible());
      await page.getByRole('link', { name: 'Confirmed quote sends 1' }).click();
      assert.equal(new URL(page.url()).searchParams.get('biEvidence'), 'quoteSends');
      assert.equal(new URL(page.url()).searchParams.get('biPeriod'), 'yesterday');
      await page.goBack();
      await page.getByRole('link', { name: 'First recorded wins Count unavailable' }).click();
      assert.equal(new URL(page.url()).searchParams.get('biMetric'), 'salesWon');
      assert.equal(new URL(page.url()).searchParams.get('biPeriod'), 'yesterday');
      await page.goBack();
      await page.getByRole('link', { name: 'Quotes pending approval Open' }).click();
      assert.equal(new URL(page.url()).pathname, '/quotes');
      assert.equal(new URL(page.url()).searchParams.get('status'), 'pending_approval');
      await page.goBack();
      await page.getByRole('link', { name: 'Inbound replies due 3' }).click();
      assert.equal(new URL(page.url()).pathname, '/leads/inbound');
      assert.equal(new URL(page.url()).searchParams.get('queue'), 'reply_now');
      await context.close();
      console.log('PASS ' + label + ': layout, counts, date changes, first-win evidence, approval and inbound destinations.');
    }
  } finally {
    await browser?.close();
    server?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
