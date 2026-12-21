/* Browser exercise of the actual card component with synthetic API responses.
   It does not open a real workspace, validate the SQL, contact a device, or send a quote. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium, devices, expect } = require('@playwright/test');
const cardId = 'b2111111-1111-4111-8111-111111111111';

async function main() {
  const root = path.resolve(__dirname, '../..');
  const bundle = await build({ absWorkingDir: root, bundle: true, write: false, jsx: 'automatic',
    stdin: { resolveDir: root, loader: 'tsx', contents: `
      import { createRoot } from 'react-dom/client';
      import { DiscountApprovalThread } from './src/features/setu-chat/discount-approval-ui';
      createRoot(document.getElementById('app')).render(<DiscountApprovalThread cardId="${cardId}" />);
    ` },
  });
  const css = process.env.SETU_CHAT_FIXTURE_CSS ? fs.readFileSync(process.env.SETU_CHAT_FIXTURE_CSS) : '';
  const decisions = [];
  let decision = 'pending';
  let readers = 0;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/bundle.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(bundle.outputFiles[0].text); }
    if (url.pathname === '/fixture.css') { res.setHeader('Content-Type', 'text/css'); return res.end(css); }
    if (url.pathname !== '/api/setu-chat/discount-approvals') {
      res.setHeader('Content-Type', 'text/html');
      const role = url.searchParams.get('role') || 'reviewer';
      res.setHeader('Set-Cookie', `role=${role}; SameSite=Strict; Path=/`);
      return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="app"></div><script src="/bundle.js"></script>');
    }
    const role = (req.headers.cookie || '').slice('role='.length);
    const reply = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (role === 'outside') return reply(404, { error: 'Approval unavailable' });
    if (req.method === 'GET') {
      assert.equal(url.searchParams.get('approval'), cardId);
      return reply(200, { card: { id: cardId, quoteNumber: 'Synthetic Q52-002', version: 3, status: decision,
        unread: role === 'reviewer' && decision === 'pending', stale: role === 'stale', canDecide: role === 'reviewer' && decision === 'pending',
        terms: 'Payment: 50% advance. Freight billed separately.', validUntil: '2026-12-31',
        lines: [{ product: 'Three Side Seal Pouch', quantity: 5500, currency: 'INR', unitPrice: 5.47, discountPercent: 7 }],
      } });
    }
    let input = '';
    for await (const chunk of req) input += chunk;
    const body = JSON.parse(input);
    assert.deepEqual(Object.keys(body).sort(), ['command', 'id']);
    assert.equal(body.id, cardId);
    if (body.command === 'read') { readers++; return reply(200, { ok: true }); }
    assert.equal(role, 'reviewer');
    assert.ok(['approve', 'reject'].includes(body.command));
    decisions.push(body.command);
    decision = body.command === 'approve' ? 'approved' : 'rejected';
    return reply(200, { ok: true });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH, args: ['--no-sandbox'] });
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    for (const name of ['iPhone 13','Pixel 7','Desktop Chrome']) {
      decision = 'pending';
      const context = await browser.newContext(devices[name]);
      const page = await context.newPage();
      await page.goto(origin + '/?role=reviewer');
      await expect(page.getByText('Synthetic Q52-002 · Version 3')).toBeVisible();
      await expect(page.getByText('Discount 7%')).toBeVisible();
      await expect(page.getByText(/Payment: 50%/)).toBeVisible();
      await expect(page.getByText('Deciding here does not send the quote to the customer.')).toBeVisible();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      await page.getByRole('button', { name: 'Reject', exact: true }).click();
      await page.getByRole('button', { name: 'Cancel' }).click();
      await expect(page.getByRole('button', { name: 'Approve discount' })).toBeVisible();
      await page.getByRole('button', { name: 'Approve discount' }).click();
      await expect(page.getByText('Approved for this version')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Approve discount' })).toHaveCount(0);
      await page.goto(origin + '/?role=requester');
      await expect(page.getByText('Approved for this version')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Approve discount' })).toHaveCount(0);
      decision = 'pending';
      await page.goto(origin + '/?role=stale');
      await expect(page.getByText(/current quote changed or is no longer eligible/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Approve discount' })).toHaveCount(0);
      await page.goto(origin + '/?role=outside');
      await expect(page.getByRole('alert')).toContainText('not available');
      await expect(page.getByText('Synthetic Q52-002 · Version 3')).toHaveCount(0);
      await context.close();
      console.log(`PASS ${name}: exact saved quote, reviewer action, requester state, stale card and unavailable conversation`);
    }
    assert.deepEqual(decisions, ['approve', 'approve', 'approve']);
    assert.equal(readers, 3);
  } finally { await browser.close(); server.close(); }
}
main().catch(error => { console.error(error); process.exit(1); });
