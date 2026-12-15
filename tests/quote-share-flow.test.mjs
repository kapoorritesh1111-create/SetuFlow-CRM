import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const whatsApp = readFileSync('src/features/quotes/server/whatsapp-delivery.ts', 'utf8');
const shareRoute = readFileSync('src/app/api/quotes/[quoteId]/share/route.ts', 'utf8');
const quotesHelp = readFileSync('docs/help/quotes.md', 'utf8');

test('whatsapp quote share uses production domain instead of vercel preview URLs', () => {
  assert.match(whatsApp, /PRODUCTION_SHARE_ORIGIN = 'https:\/\/www\.setuflowcrm\.com'/);
  assert.match(whatsApp, /!clean\.includes\('vercel\.app'\)/);
  assert.match(whatsApp, /View quote:/);
});

test('whatsapp message uses professional buyer-facing wording', () => {
  assert.match(whatsApp, /Please find quote/);
  assert.match(whatsApp, /from \$\{orgName\}/);
  assert.match(whatsApp, /Please reply here if you would like any revisions or have questions/);
  assert.doesNotMatch(whatsApp, /Sharing quote .* from SETU Flow/);
});

test('whatsapp share URL carries safe buyer and org branding fields for public rendering', () => {
  assert.match(whatsApp, /buyerName/);
  assert.match(whatsApp, /orgName/);
  assert.match(whatsApp, /orgLogoUrl/);
  assert.match(whatsApp, /url\.searchParams\.set\('org'/);
  assert.match(whatsApp, /url\.searchParams\.set\('logo'/);
  assert.match(whatsApp, /safeLogoUrl/);
});

test('quote share route renders html and does not expose placeholder json', () => {
  assert.match(shareRoute, /Content-Type': 'text\/html; charset=utf-8'/);
  assert.match(shareRoute, /Buyer-ready quote summary/);
  assert.match(shareRoute, /Open quote PDF/);
  assert.doesNotMatch(shareRoute, /NextResponse\.json/);
  assert.doesNotMatch(shareRoute, /Share endpoint placeholder/);
});

test('quote share route renders organization logo when available', () => {
  assert.match(shareRoute, /logo_url/);
  assert.match(shareRoute, /function renderLogo/);
  assert.match(shareRoute, /<img class="logo-img"/);
  assert.match(shareRoute, /logo-fallback/);
});

test('quotes help distinguishes verified customer delivery from sharing preparation', () => {
  assert.match(quotesHelp, /Preparing a PDF, copying the customer link, or opening a WhatsApp draft does not confirm a send/);
  assert.match(quotesHelp, /QR and link open that same online quotation, not payment/);
  assert.match(quotesHelp, /preview restricts customer packages to TEST records/);
  assert.match(quotesHelp, /never share a Vercel preview URL with a customer/);
  assert.match(quotesHelp, /production quote link and buyer-facing view/);
});
