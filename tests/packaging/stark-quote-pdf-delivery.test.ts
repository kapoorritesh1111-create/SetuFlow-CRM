import assert from 'node:assert/strict';
import test from 'node:test';
import QRCode from 'qrcode';
import { starkPdfDelivery } from '../../src/lib/quotes/stark-pdf-delivery';
import { readStarkPaymentQr, starkPaymentQrPng } from '../../src/lib/quotes/stark-payment-qr.server';
import { readStarkCommercialTerms, assembleStarkCommercialTerms } from '../../src/lib/quotes/stark-review-readiness';
import { parsePdfImage } from '../../src/lib/pdf/organization-logo';
import { renderStarkReferencePdf } from '../../src/lib/quotes/stark-packmate-reference-pdf';

test('saved buyer address takes precedence; Stark dispatch appears only for customer pickup', () => {
  const seller = ['TEST factory, New Delhi'];
  const buyer = ['TEST warehouse, Nashik'];
  assert.deepEqual(starkPdfDelivery('Shipping details: TEST site, Pune\nFreight: Included', buyer, seller),
    {buyer:['TEST site, Pune'], shipping:[], pickup:false});
  assert.deepEqual(starkPdfDelivery('', buyer, seller), {buyer, shipping:[], pickup:false});
  assert.deepEqual(starkPdfDelivery('', [], seller), {buyer:['Same as billed to'], shipping:[], pickup:false});
  assert.deepEqual(starkPdfDelivery('Shipping details: Same as billed to', buyer, seller, ['TEST billing, Mumbai']),
    {buyer:['Same as billed to','TEST billing, Mumbai'], shipping:[], pickup:false});
  assert.deepEqual(starkPdfDelivery('Freight: Customer pickup', buyer, seller), {buyer:[], shipping:['Customer pickup',...seller], pickup:true});
});

test('legacy placeholders and delivery timing are not destinations', () => {
  for (const note of ['Domestic (India) — TBD', 'Domestic (India) — —', '3–4 weeks', '5 working days after approval', 'Within 3 weeks', '—']) {
    assert.equal(readStarkCommercialTerms('Delivery: '+note).shipping, '');
    assert.throws(() => assembleStarkCommercialTerms('', {shipping:note,payment:'Net 15',freight:'Included'}), /shipping address/);
  }
  assert.equal(readStarkCommercialTerms('Delivery: Domestic (India) — Pune').shipping,'Pune');
  assert.equal(readStarkCommercialTerms('Delivery: Mumbai\nShipping details: TBD').shipping,'');
});

test('only an INR square PNG of bounded size can produce an approved-payment image', async () => {
  const png = await QRCode.toBuffer('TEST FIXTURE - NOT A PAYMENT', {margin:4,width:256});
  const bad = Buffer.from(png);
  bad.writeUInt32BE(999999,16);
  for (const bytes of [bad, png.subarray(0,100), Buffer.alloc(160001), Buffer.from('data:image/svg+xml,')]) assert.equal(starkPaymentQrPng(bytes),null);
  assert.equal(readStarkPaymentQr(png.toString('base64'),'USD'),null);
  assert.equal(readStarkPaymentQr(undefined,'INR'),null);
  assert.equal(readStarkPaymentQr(png.toString('base64'),'INR')?.width,256);
});

test('issued PDF has separate review and payment images; draft and proof cannot show an active approval QR', async () => {
  const reviewUrl='https://example.invalid/quote-review/TEST-version-bound-only';
  const onlineQuoteQrImage=parsePdfImage(await QRCode.toBuffer(reviewUrl, {margin:4,width:512}));
  const paymentQrImage=starkPaymentQrPng(await QRCode.toBuffer('TEST FIXTURE - NOT A PAYMENT',{margin:4,width:256}));
  const base = {
    quoteNo:'TEST-52', quoteDate:'22 Dec 2026', createdAt:'22 Dec 2026, 18:00 IST', validUntil:'21 Jan 2027',
    seller:['Stark Packmate Private Limited','TEST seller, New Delhi'], creator:['TEST Sales','seller@example.invalid'],
    billedTo:['TEST Buyer','buyer@example.invalid'], shippedTo:['TEST separate delivery address, Pune'], shippingDetails:[],
    rows:[{product:'Stand Up Pouches', size:'150 × 150 mm', details:['Matte film','CMYK'], itemCode:'TEST-SUP', quantity:'5,000 pcs', rate:'₹20.269297/pcs', total:'₹1,01,346.49'}],
    totals:[{label:'Subtotal',value:'₹1,01,346.49'},{label:'GST', value:'₹18,242.37'},{label:'Net Total',value:'₹1,19,588.86',emphasis:true}],
    alternatives:['10,000 pcs @ INR 18.63 per pc | 20,000 pcs @ INR 14.74 per pc'],
    amountInWords:'One lakh nineteen thousand five hundred eighty-eight rupees and eighty-six paise only',
    commercialNote:'Payment terms: 50% advance, balance before dispatch.',
    bankDetails:['TEST BANK TRANSFER FALLBACK'],
  };
  const issued=renderStarkReferencePdf({...base,reviewUrl,onlineQuoteQrImage,paymentQrImage});
  const pdf=issued.toString('latin1');
  if (process.env.STARK_PDF_FIXTURE) (await import('node:fs')).writeFileSync(process.env.STARK_PDF_FIXTURE,issued);
  assert.match(pdf,/\/OnlineQuoteQR Do/);
  assert.match(pdf,/\/PaymentQR Do/);
  assert.match(pdf,/Approve this quote in Setu/);
  assert.match(pdf,/Pay Stark Packmate/);
  assert.match(pdf,/TEST separate delivery address, Pune/);
  assert.doesNotMatch(pdf,/TEST BANK TRANSFER FALLBACK/);
  assert.match(pdf,/\/Subtype \/Link/);
  assert.ok(pdf.includes(reviewUrl));
  const fallback=renderStarkReferencePdf({...base,reviewUrl,onlineQuoteQrImage}).toString('latin1');
  assert.match(fallback,/TEST BANK TRANSFER FALLBACK/);
  assert.doesNotMatch(fallback,/\/PaymentQR Do/);
  for (const state of [{internalDraft:true},{proofEstimate:true}]) {
    const version=renderStarkReferencePdf({...base,...state,reviewUrl,onlineQuoteQrImage,paymentQrImage}).toString('latin1');
    assert.doesNotMatch(version,/\/OnlineQuoteQR Do|TEST-version-bound-only/);
    assert.match(version,/INTERNAL DRAFT - NOT FOR CUSTOMER SHARING/);
    if ('proofEstimate' in state) assert.doesNotMatch(version,/\/PaymentQR Do/);
  }
});
