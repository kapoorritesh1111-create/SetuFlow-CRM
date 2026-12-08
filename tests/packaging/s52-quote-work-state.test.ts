import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildQuotesPageViewModel } from '../../src/features/quotes/logic/build-quotes-page-view-model';
import {
  canLogBuyerOutcome, findRequestedQuote, getQuoteWorkState, hasStarkEmailReceipt, quoteWorkLabel, recordedQuoteDaysLeft, quoteCurrencyScope,
} from '../../src/features/quotes/logic/quote-work-state';
import { STARK_PACKMATE_ID } from '../../src/lib/quotes/stark-label-gst';

const quoteVersion = 'aa03c558-3219-4316-8c01-76d44c0c7630';
const quoteId = '61e96529-d738-4613-9b70-16980451917e';
const oldQuoteId = '317a0247-c110-4f2c-82c7-7a63c6e3b245';
const buyerLead = '02a4db89-e9a4-4282-86d1-c0a443a45927';
const issued = 'fe6f1fab-6be1-438f-b4ce-a2d0bbdec154';
const receiptAt = '2026-12-09T01:15:00+05:30';
const sample = {
  id: quoteId, lead_id:buyerLead, status: 'approved', currency:'INR', notes:null, quote_number:'TEST-01',
  created_at:'2026-12-07T05:00:00Z', updated_at:'2026-12-08T10:00:00Z', current_version_id:quoteVersion,
};
const receipt = {
  review_sent_version: quoteVersion, review_sent_issuance: issued,
  review_send_provider: 'test-provider-id', review_sent_at: receiptAt,
};
function fixture(patch: Partial<typeof sample & typeof receipt> & { lifecycle_outcome?: string; approval_required?: boolean } = {}) {
  return buildQuotesPageViewModel({
    quotes:[{...sample, ...patch}],
    leads:[{id:buyerLead,company_name:'TEST buyer',contact_name:null,lead_type:'buyer'}],
    versions:[],selectedQuoteId:quoteId,negotiations:[],communications:[],contracts:[],
    organizationId:STARK_PACKMATE_ID,
  }).items[0];
}

test('ready, needs approval, prepared, marked sent and provider-receipted are separate', () => {
  const ready = fixture();
  assert.equal(getQuoteWorkState(ready), 'approved');
  assert.equal(quoteWorkLabel('approved', ready.starkSendEvidence), 'Ready to send');
  assert.equal(ready.nextStep.label, 'Send quote');
  const pending = fixture({ status:'pending_approval', approval_required:true, ...receipt });
  assert.equal(getQuoteWorkState(pending), 'pending_approval', 'a recorded receipt cannot clear a later approval blocker');
  assert.equal(pending.nextStep.label, 'Review approval status');
  const prepareOnly = fixture({ status:'draft', review_sent_issuance:issued });
  assert.equal(getQuoteWorkState(prepareOnly), 'draft', 'PDF generation or manual WhatsApp without receipt is not proof');
  const fakePriorOutcome = { ...prepareOnly, lifecycle_outcome:'sent_follow_up' };
  assert.equal(getQuoteWorkState(fakePriorOutcome), 'draft');
  const marked = fixture({ status:'sent' });
  assert.equal(getQuoteWorkState(marked), 'marked_sent');
  assert.equal(marked.nextStep.label, 'Check delivery');
  assert.equal(canLogBuyerOutcome(marked.status, 'marked_sent'), true, 'preserves the authorized staff-recorded workflow');
  const sent = fixture({ status:'draft', ...receipt });
  assert.equal(sent.status, 'draft', 'provider receipt cannot overwrite the governed record label');
  assert.equal(getQuoteWorkState(sent), 'sent');
  assert.equal(sent.nextStep.label, 'Review customer response');
  assert.equal(canLogBuyerOutcome(sent.status, 'sent'), false, 'buyer acceptance still uses the governed package path');
  assert.equal(getQuoteWorkState(fixture({ status:'approved', ...receipt, review_sent_version:oldQuoteId })), 'approved');
  assert.doesNotMatch(JSON.stringify(sent), /test-provider-id|fe6f1fab/, 'receipt identifiers remain server-side');
});

test('only a receipt explicitly bound to the current version qualifies', () => {
  const evidence = { versionId:quoteVersion, receiptVersion:quoteVersion, receiptIssuance:issued, receiptProvider:'test-provider-id', receiptAt };
  assert.equal(hasStarkEmailReceipt(evidence), true);
  assert.equal(hasStarkEmailReceipt({ ...evidence, receiptAt:'not a date' }), false);
  assert.equal(hasStarkEmailReceipt({ ...evidence, receiptAt:'2026-12-09' }), false);
  assert.equal(hasStarkEmailReceipt({ ...evidence, receiptVersion:oldQuoteId }), false);
  assert.equal(hasStarkEmailReceipt({ ...evidence, receiptProvider:' ' }), false);
  assert.equal(hasStarkEmailReceipt({ ...evidence, receiptIssuance:null }), false);
});

test('exact quote selection works beyond capped list and never substitutes a different buyer', async () => {
  const listed = [{id:quoteId,label:'Another visible buyer'}];
  const exact = {id:oldQuoteId,label:'Requested older buyer'};
  assert.equal(await findRequestedQuote(quoteId.toUpperCase(), listed, async () => assert.fail('unnecessary lookup')), listed[0]);
  assert.equal(await findRequestedQuote(oldQuoteId, listed, async (id) => {
    assert.equal(id, oldQuoteId);
    return {data:exact,error:null};
  }), exact);
  assert.equal(await findRequestedQuote(oldQuoteId, listed, async () => ({data:listed[0],error:null})), null);
  assert.equal(await findRequestedQuote(oldQuoteId, listed, async () => ({data:null,error:'not allowed'})), null);
  assert.equal(await findRequestedQuote(oldQuoteId, listed, async () => { throw Error('network'); }), null);
  assert.equal(await findRequestedQuote('bad-id', listed, async () => assert.fail('malformed ID reached query')), null);
});

test('recorded expiry follows the Kolkata day, not last edit time or a presumed seven days', () => {
  assert.equal(recordedQuoteDaysLeft('2026-12-09', new Date('2026-12-08T18:29:59Z'), 'Asia/Kolkata'), 1);
  assert.equal(recordedQuoteDaysLeft('2026-12-09', new Date('2026-12-08T18:30:00Z'), 'Asia/Kolkata'), 0);
  assert.equal(recordedQuoteDaysLeft('2026-12-09', new Date('2026-12-09T18:30:00Z'), 'Asia/Kolkata'), -1);
  assert.equal(recordedQuoteDaysLeft('2026-02-31', new Date('2026-12-08T18:30:00Z'), 'Asia/Kolkata'), null);
  assert.equal(recordedQuoteDaysLeft(null), null);
});

test('desktop and mobile use the exact requested record and share the same evidence-aware status mapper', () => {
  const page = readFileSync('src/app/(app)/quotes/page.tsx', 'utf8');
  const mobile = readFileSync('src/features/mobile/components/mobile-quotes-list.tsx', 'utf8');
  assert.match(page, /findRequestedQuote<QuoteWorkspaceRow>\(selectedQuoteId, quotes[\s\S]{0,190}eq\('organization_id', organizationId\)\.eq\('id', id\)\.maybeSingle/);
  assert.match(page, /selectedQuoteId && !requestedQuote[\s\S]{0,150}Requested quotation unavailable/);
  assert.match(page, /initialItem=\{requestedQuote \? selected : undefined\}/);
  assert.match(mobile, /useState<string \| null>\(initialItem\?\.id \?\? null\)/);
  assert.match(mobile, /initialItem\?\.id === selectedId \? initialItem : null/);
  assert.match(mobile, /quoteWorkLabel\(getQuoteWorkState\(item\), item.starkSendEvidence\)/);
  assert.match(page, /activeItems.filter\(\(quote\) => getQuoteLifecycle\(quote\) === 'sent'\)/);
  assert.match(page, /quotesQuery\.or\('status\.in\.\(pending_approval,approval_pending\),and\(approval_required\.eq\.true,approved_at\.is\.null\)'\)[\s\S]{0,160}limit\(500\)/);
  assert.match(page, /href=\{quoteFocusHref\(group.recommended.quote.id\)\}/);
  assert.match(page, /filters.status === 'pending_approval' \? section.groups/);
});

test('quote totals never conflate different or unknown currencies', () => {
  const inr = { ...fixture(), currency:'INR', subtotal:120 };
  const usd = { ...fixture(), currency:'USD', subtotal:20 };
  assert.deepEqual(quoteCurrencyScope([inr]), {status:'one',currency:'INR'});
  assert.deepEqual(quoteCurrencyScope([inr,usd]), {status:'mixed',currency:null});
  assert.deepEqual(quoteCurrencyScope([inr,{...usd,currency:null}]), {status:'unknown',currency:null});
  assert.deepEqual(quoteCurrencyScope([inr,{...usd,subtotal:0}]), {status:'one',currency:'INR'});
  const mixedLine = {...inr,lineItems:[{ id:'x',quoteId,productId:null,productName:'Fixture',quantity:1,unitPrice:10,currency:'USD',catalogPriceAmount:null,catalogPriceCurrency:null,isPriceOverridden:false,overrideReason:null,notes:null }]};
  assert.deepEqual(quoteCurrencyScope([mixedLine]), {status:'mixed',currency:null});
});
