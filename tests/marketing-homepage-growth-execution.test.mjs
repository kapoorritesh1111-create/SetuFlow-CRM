import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (path) => fs.readFileSync(path, 'utf8');
const page = read('src/components/marketing/home-growth-execution-page.tsx');
const route = read('src/app/page.tsx');
const shell = read('src/components/marketing/site-shell.tsx');
const publicPages = read('src/components/marketing/public-pages.tsx');

test('homepage pairs a buyer outcome with demo and workflow actions', () => {
  assert.match(page, /From buyer inquiry to shipment/);
  assert.match(page, /href="\/book-demo"/);
  assert.match(page, /href="#workflow"/);
  assert.match(page, /id="workflow"/);
  assert.match(route, /HomeGrowthExecutionPage/);
});

test('homepage uses one genuine workspace view, labeled as demo data', () => {
  assert.match(page, /src="\/marketing\/orders-execution\.png"/);
  assert.match(page, />Demo data</);
  assert.ok(fs.existsSync('public/marketing/orders-execution.png'));
  assert.doesNotMatch(page, /dashboard-command-center\.png/);
  const sharedHeroRoutes = shell.match(/const sharedHeroRoutes = new Set\(\[[\s\S]*?\]\);/)?.[0] ?? '';
  assert.doesNotMatch(sharedHeroRoutes, /'\/'/);
});

test('all approved client logos and the founder profile stay visible', () => {
  for (const client of ['Blue Orbit International', 'Avanti Foods', 'Wholesome Food', 'Ash and Noir', 'Stark Packmate']) assert.ok(page.includes(client), client);
  assert.match(page, /id="why-setu-flow"/);
  assert.match(page, /ritesh-kapoor-founder\.webp/);
  assert.match(page, /setugroups\.com\/en\/company#founder/);
});

test('three workflow steps link to product, industry, comparison and Guru detail', () => {
  for (const title of ['Capture the inquiry', 'Agree on the quote', 'Hand off the order']) assert.ok(page.includes(title), title);
  for (const path of ['/platform', '/solutions', '/compare', '/setu-guru-ai']) assert.ok(page.includes(`href="${path}"`), path);
  assert.doesNotMatch(page, /<table/);
});

test('mobile and plan copy describes browser access without unsupported guarantees', () => {
  const current = publicPages.slice(publicPages.indexOf('export function MobileMarketingPage'), publicPages.indexOf('export function CompareMarketingPage'));
  assert.match(current, /Add to Home Screen/);
  assert.match(current, /mobile browser access/);
  assert.doesNotMatch(current, /App Store and Google Play|within 3–5 business days|within one business day|30-day export window/);
});

test('demo form keeps the UTC preference contract with explicit data-use copy', () => {
  const form = read('src/components/marketing/book-demo-form.tsx');
  assert.match(form, /setUTCHours/);
  assert.match(form, /getUTCDay/);
  assert.match(form, /formatSlot\(selectedSlot, 'UTC', true\)/);
  assert.match(form, /formData\.set\('preferredSlot'/);
  assert.match(form, /How we use your demo request/);
  assert.match(form, /Our team will follow up by email to confirm a time/);
});
