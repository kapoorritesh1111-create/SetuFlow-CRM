import { strict as assert } from 'node:assert';
import test from 'node:test';
import QRCode from 'qrcode';
import { parsePdfImage } from '../../src/lib/pdf/organization-logo';
import { renderStarkReferencePdf, type StarkReferencePdfData } from '../../src/lib/quotes/stark-packmate-reference-pdf';
import { starkAmountInWords, summarizeStarkQuote, summarizeStarkQuotePreview, useStarkReference } from '../../src/lib/quotes/stark-reference-data';
import { STARK_PACKMATE_ID, quoteLineGst } from '../../src/lib/quotes/stark-label-gst';

const row = { product: 'TEST Centre Seal Roll', size: '300 × 200 mm',
  details: ['SKU - 2 | Qty per SKU - 250', '18 Matt BOPP / 12 MetPET / 60 PE', 'Finish: Matte'],
  itemCode: 'TEST-CS', hsn: '3920 9999', quantity: '500 kg', rate: '₹125/kg', total: '₹62,500' };
const base: StarkReferencePdfData = {
  quoteNo: 'TEST-S52-001', quoteDate: '07/12/2026', createdAt: '07/12/2026, 15:00 IST',
  seller: ['Stark Packmate'], creator: ['TEST Representative'], billedTo: ['TEST Buyer'],
  shippedTo: [], shippingDetails: [], rows: [row],
  alternatives: ['1,000 pcs @ INR 14.00/pc'],
  totals: [{label:'Subtotal',value:'₹62,500'},{label:'GST',value:'₹11,250'},
    {label:'Net Total',value:'₹73,750',emphasis:true}],
  amountInWords: 'Seventy-three thousand seven hundred fifty rupees only',
};
test('pins new renderer to exact tenant and preserves legacy issued renderer selection', () => {
  assert.equal(useStarkReference(STARK_PACKMATE_ID, 'draft'), true);
  assert.equal(useStarkReference('3327b9a7-aadb-44b0-9793-30c4045d3c92', 'draft'), false);
  assert.equal(useStarkReference(STARK_PACKMATE_ID, 'sent'), false);
  assert.equal(useStarkReference(STARK_PACKMATE_ID, 'accepted'), false);
  assert.equal(useStarkReference(STARK_PACKMATE_ID, 'sent', true), true);
});
test('reconciles persisted pieces, rolls, fee, and GST; does not infer payable advance', () => {
  const usdLines = [{quantity:2500,unit_price:0.13,currency:'USD'}];
  assert.equal(summarizeStarkQuote('USD',usdLines,[{amount:45,currency:'USD',label:'Freight'}],0).net, 370);
  const inrLines = [{quantity:3000,unit_price:15,currency:'INR'},{quantity:2000,unit_price:18.5,currency:'INR'}];
  const fees = [{amount:1000,currency:'INR',label:'Freight'},{amount:100,currency:'INR',label:'Spot UV'}];
  const gst = quoteLineGst({line_type:'packaging',calculation_version:5,
    pricing_breakdown_json:{selling_price:{gst:14778}}},STARK_PACKMATE_ID);
  const total = summarizeStarkQuote('INR',inrLines,fees,gst);
  assert.deepEqual(total,{subtotal:82000,gst:14778,fees:[{amount:1000,label:'Freight'},{amount:100,label:'Spot UV'}],net:97878,payable:undefined});
  assert.equal(summarizeStarkQuote('INR',inrLines,[],14760,{percent:50}).payable,undefined);
  assert.equal(summarizeStarkQuote('INR',inrLines,[],14760,{percent:50,basis:'net_total'}).payable?.amount,48380);
  assert.throws(() => summarizeStarkQuote('INR',inrLines,[{amount:10,currency:'USD'}],0), /more than one currency/);
  assert.throws(() => summarizeStarkQuote('INR',[{quantity:1,unit_price:'x'}],[],0), /invalid amount/);
  assert.equal(starkAmountInWords(1_23_456.78,'INR'),'One lakh twenty-three thousand four hundred fifty-six rupees and seventy-eight paise only');
});
test('staff review and PDF both total individually rounded commercial lines', () => {
  const lines = [19.28950579, 19.28950579, 19.84593278, 19.84593278]
    .map(unit_price => ({quantity: 2000, unit_price, currency: 'INR'}));
  const expected = summarizeStarkQuote('INR', lines, [], 28177.52);
  assert.equal(expected.subtotal, 156541.76);
  assert.equal(expected.net, 184719.28);
  assert.deepEqual(summarizeStarkQuotePreview('INR', lines, [], 28177.52), expected);
  assert.equal(summarizeStarkQuotePreview('INR', lines, [{amount: 5, currency:'USD'}], 28177.52), null);
});

test('renders A4, preserves appendix and one online quote QR without payment credentials', async () => {
  const reviewUrl = 'https://example.invalid/public/quote-review/TEST-S52-PACKAGE';
  const qr = parsePdfImage(await QRCode.toBuffer(reviewUrl,{margin:4,width:256}),'image/png');
  const pdf = renderStarkReferencePdf({...base,onlineQuoteQrImage:qr,reviewUrl}).toString('latin1');
  assert.match(pdf,/^%PDF-1\.4/);
  assert.match(pdf,/\/MediaBox \[0 0 595\.28 841\.89\]/);
  assert.match(pdf,/\/Subtype \/Link/);
  assert.ok(pdf.includes(reviewUrl));
  assert.doesNotMatch(pdf,/upi:\/\/|Nexibles|Art NEXT|Akshaya Patra/);
  assert.equal((pdf.match(/\/OnlineQuoteQR Do/g)??[]).length, 1);
});
test('paginated product rows and policy generate multiple valid pages', () => {
  const pdf=renderStarkReferencePdf({...base,rows:Array.from({length:45},(_,i)=>({...row,product:'TEST package '+i}))}).toString('latin1');
  assert.ok(Number(pdf.match(/\/Type \/Pages[\s\S]*?\/Count (\d+)/)?.[1]) >= 5);
  assert.match(pdf,/%%EOF/);
});

test('fails closed rather than splitting a product row longer than a full A4 page', () => {
  assert.throws(() => renderStarkReferencePdf({...base, rows:[{...row,details:Array.from({length:150}, () => 'TEST protected detail') }]}), /cannot fit on one A4 page/);
});


test('missing and partial HSN cells stay blank without changing draft status or totals', () => {
  const pdf = renderStarkReferencePdf({...base, internalDraft:true, rows:[
    {...row, itemCode:'TEST-EMPTY-HSN', hsn:undefined},
    {...row, itemCode:'TEST-PARTIAL-HSN', hsn:'3923'},
    {...row, itemCode:'TEST-CODE-HSN', hsn:'39232990'},
  ]}).toString('latin1');
  assert.match(pdf,/INTERNAL DRAFT - NOT FOR CUSTOMER SHARING/);
  assert.match(pdf,/\(TEST-EMPTY-HSN\)/);
  assert.match(pdf,/\(TEST-PARTIAL-HSN\)/);
  assert.match(pdf,/\(39232990\)/);
  assert.match(pdf,/Net Total/);
  assert.doesNotMatch(pdf,/Unverified|\(3923\*?\)|full tariff code not yet confirmed/);
  assert.doesNotMatch(pdf,/\/OnlineQuoteQR Do/);
});

test('blue styling keeps the decorative packaging illustration on page one only', () => {
  const pdf = renderStarkReferencePdf({
    ...base,
    internalDraft:true,
    rows:Array.from({length:45},(_,i)=>({...row,product:'TEST item '+i})),
  }).toString('latin1');
  const pageStreams = [...pdf.matchAll(/<< \/Length \d+ >>\nstream\n([\s\S]*?)\nendstream/g)]
    .map(m=>m[1]).filter(stream=>stream.includes(' Tj ET'));
  assert.ok(pageStreams.length>=5);
  const navy='0.094 0.231 0.427 rg';
  const pouch='0.314 0.475 0.667 rg';
  assert.ok(pageStreams[0].includes(pouch));
  assert.equal(pageStreams.slice(1).some(stream=>stream.includes(pouch)),false);
  assert.ok(pageStreams.every(stream=>stream.includes(navy) || stream.includes('0.925 0.078 0.09 rg')));
  assert.match(pdf,/\/Logo Do/);
  assert.match(pdf,/INTERNAL DRAFT - NOT FOR CUSTOMER SHARING/);
});
