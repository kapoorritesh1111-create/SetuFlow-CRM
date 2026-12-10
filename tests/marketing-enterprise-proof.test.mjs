import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const content = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const pages = content('src/components/marketing/customer-trust-pages.tsx');
const homepage = content('src/components/marketing/home-growth-execution-page.tsx');
const shell = content('src/components/marketing/site-shell.tsx');
const sitemap = content('src/app/sitemap.ts');

test('the customer story uses the scoped, time-bounded adoption measures', () => {
  assert.match(pages, /quotesCreated: '389'/);
  assert.match(pages, /messagesLogged: '20,000\+'/);
  assert.match(pages, /2026-11-06/);
  assert.match(pages, /2026-12-03/);
  assert.match(pages, /two members of Stark Packmate’s sales team/);
  assert.match(pages, /Inbound and outbound messages logged/);
  assert.match(pages, /creation, not quotes sent, deals won or revenue/);
  assert.doesNotMatch(pages, /20,660|390 unique|chatgpt\.com|example\.invalid/);
});

test('the case shows only distinct released product demo views, and includes useful navigation', () => {
  assert.match(pages, /separate demo views from the released SETU Flow product/);
  assert.match(pages, /They do not show Stark Packmate’s workspace or a single transaction/);
  const asset = readFileSync(new URL('../public/marketing/released-workflow-demo.png', import.meta.url));
  assert.equal(asset.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(asset.readUInt32BE(16), 1410);
  assert.equal(asset.readUInt32BE(20), 1394);
  assert.match(homepage, /<CustomerTrustHighlights \/>/);
  for (const path of ['/customers/stark-packmate', '/trust']) {
    assert.ok(shell.includes(`href="${path}"`));
    assert.ok(sitemap.includes(`path: '${path}'`));
  }
});

test('trust states access and export limitations without unverified contractual guarantees', () => {
  assert.match(pages, /Workspace access requires membership/);
  assert.match(pages, /Available exports include CSV for supported reports and PDF for quotations, subject to access/);
  assert.match(pages, /If you need specific records for migration or offboarding, confirm what is available with us/);
  assert.match(pages, /mailto:help@setugroups\.com/);
  assert.doesNotMatch(pages, /SOC.?2|ISO.?27001|days to delete|all data is deleted|complete workspace export|GDPR compliant/i);
});

test('the original dialable numbers and decorative flag assets remain public', () => {
  assert.match(shell, /tel:\+17069936121" aria-label="US: \+1 706-993-6121\. Call this number"/);
  assert.match(shell, /tel:\+995551156868" aria-label="Georgia: \+995 551 156 868\. Call this number"/);
  assert.match(shell, /src="\/flags\/us\.svg" alt="" aria-hidden="true"/);
  assert.match(shell, /src="\/flags\/ge\.svg" alt="" aria-hidden="true"/);
});

test('the shared sticky header remains readable over the dark story hero', () => {
  assert.match(shell, /bg-white\/95/);
  assert.match(shell, /whitespace-nowrap rounded-lg/);
});
