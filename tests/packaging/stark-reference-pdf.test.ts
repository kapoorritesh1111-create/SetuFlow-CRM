import { strict as assert } from 'node:assert';
import test from 'node:test';
import QRCode from 'qrcode';
import { packagingQuantityDisplay } from '../../src/features/quotes/logic/packaging-quantity-display';
import { buildQuotesPageViewModel } from '../../src/features/quotes/logic/build-quotes-page-view-model';
import { parsePdfImage } from '../../src/lib/pdf/organization-logo';
import { renderStarkReferencePdf, type StarkReferencePdfData } from '../../src/lib/quotes/stark-packmate-reference-pdf';
import { formatStarkQuotePdfMoney } from '../../src/lib/quotes/stark-quote-money';
import { starkAmountInWords, starkFreightNote, summarizeStarkQuote, summarizeStarkQuotePreview, useStarkReference } from '../../src/lib/quotes/stark-reference-data';
import { STARK_PACKMATE_ID, quoteLineGst } from '../../src/lib/quotes/stark-label-gst';

const row = { product: 'TEST Centre Seal Roll', size: '300 × 200 mm',
  details: ['SKU - 2 | Qty per SKU - 250', '18 Matt BOPP / 12 MetPET / 60 PE', 'Finish: Matte'],
  itemCode: 'TEST-CS', hsn: '3920 9999', quantity: '500 kg', rate: formatStarkQuotePdfMoney(125, 'INR')+'/kg', total: formatStarkQuotePdfMoney(62500, 'INR') };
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
test('Stark quote presentation uses exactly two decimals without repricing the line', () => {
  const storedUnitPrice = 17.497559;
  assert.equal(formatStarkQuotePdfMoney(storedUnitPrice, 'INR'), '₹17.50');
  assert.equal(formatStarkQuotePdfMoney(1234, 'INR'), '₹1,234.00');
  assert.equal(formatStarkQuotePdfMoney(125.125555, 'USD'), 'USD 125.13');
  const priced = [{quantity:5000,unit_price:storedUnitPrice,currency:'INR'}];
  const subtotal = summarizeStarkQuote('INR', priced, [], 0).subtotal;
  assert.equal(subtotal, 87487.8);
  assert.notEqual(subtotal, priced[0].quantity * 17.50);
  assert.equal(priced[0].unit_price, storedUnitPrice);
  assert.equal(row.rate, '₹125.00/kg');
  const document = renderStarkReferencePdf({...base,rows:[row,{
    ...row, rate:formatStarkQuotePdfMoney(storedUnitPrice,'INR')+'/pcs',
    total:formatStarkQuotePdfMoney(subtotal,'INR'),
  }]}).toString('latin1');
  assert.doesNotMatch(document,/17\.497559/);
  assert.match(document,/17\.50\/pcs/);
  assert.match(document,/125\.00\/kg/);
  assert.match(document,/87,487\.80/);
});

test('only explicitly unpriced freight prints; priced, included, pickup, and unknown terms take precedence', () => {
  const base = {customerMessage:'Freight: Additional, as per actual', charges:[], versionLines:[]};
  assert.equal(starkFreightNote(base), 'Freight charges as per actuals');
  assert.equal(starkFreightNote({...base, customerMessage:'Freight charges as per actuals'}), 'Freight charges as per actuals');
  assert.equal(starkFreightNote({...base, charges:[{charge_type:'spot_uv', amount:100}]}), 'Freight charges as per actuals');
  for (const term of ['', 'Delivery: Domestic (India)', 'Freight: Not included', 'Freight: Included',
    'Freight: INR 1000', 'Freight: As per actuals as agreed later', 'Shipping: Included\nFreight: At actuals']) {
    assert.equal(starkFreightNote({...base, customerMessage:term}), '', term);
  }
  for (const term of ['Dispatch: self pickup', 'Dispatch mode: self_pickup', 'Delivery location: Factory pick-up',
    'Delivery: Domestic (India) – customer pickup', 'Incoterm: EXW / Ex-Factory', 'Incoterm: CIF', 'Incoterm: DDP London']) {
    assert.equal(starkFreightNote({...base, customerMessage:base.customerMessage+'\n'+term}), '', term);
  }
  assert.equal(starkFreightNote({...base, pricingBasis:'cif'}), '');
  assert.equal(starkFreightNote({...base, charges:[{charge_type:'freight', label:'Special handling', amount:100}]}), '');
  assert.equal(starkFreightNote({...base, charges:[{label:'Delivery', amount:100}]}), '');
  assert.equal(starkFreightNote({...base, versionLines:[{freight_add_on_usd:'1.25'}]}), '');
  assert.equal(starkFreightNote({...base, versionLines:null}), '');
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
  assert.doesNotMatch(pdf,/Unverified|Add size|\(3923\*?\)|full tariff code not yet confirmed/);
  assert.doesNotMatch(pdf,/\/OnlineQuoteQR Do/);
});

function quotePageStreams(pdf: string) {
  return [...pdf.matchAll(/<< \/Length \d+ >>\nstream\n([\s\S]*?)\nendstream/g)]
    .map(m => m[1]).filter(stream => stream.includes(' Tj ET'));
}

test('the compact artwork fits the header of a short single-page quote', async () => {
  const reviewUrl = 'https://example.invalid/public/quote-review/TEST-ART-FIT';
  const onlineQuoteQrImage = parsePdfImage(await QRCode.toBuffer(reviewUrl, { margin: 4, width: 256 }), 'image/png');
  const pages = quotePageStreams(renderStarkReferencePdf({ ...base, reviewUrl, onlineQuoteQrImage }).toString('latin1'));
  assert.equal(pages.length, 3, 'one commercial page plus two policy pages');
  assert.match(pages[0], /Printed Packaging for Modern Brands/);
  assert.ok(pages[0].indexOf('/Packaging Do') < pages[0].indexOf('Job Details'));
  assert.ok(pages[0].indexOf('/Packaging Do') < pages[0].indexOf('/OnlineQuoteQR Do'));
  assert.equal(pages.slice(1).some(p => p.includes('/Packaging Do')), false);
});

test('the compact header keeps room for long item text without adding a commercial page', () => {
  const pages = quotePageStreams(renderStarkReferencePdf({
    ...base, rows:[{...row, details:Array.from({length:18}, (_,i) => 'TEST construction detail '+i)}],
    totals:base.totals, bankDetails:['TEST bank information','TEST beneficiary','TEST account information'],
  }).toString('latin1'));
  assert.equal(pages.length, 3, 'artwork does not create an extra commercial page');
  assert.match(pages[0], /Printed Packaging for Modern Brands/);
  assert.equal(pages.filter(page => page.includes('/Packaging Do')).length, 1);
  assert.match(pages[0], /TEST construction detail 17/);
});

test('long quotes keep artwork on page one, repeat table headings, and place QR and total after the last whole item', async () => {
  const reviewUrl = 'https://example.invalid/public/quote-review/TEST-LONG-ART-FIT';
  const onlineQuoteQrImage = parsePdfImage(await QRCode.toBuffer(reviewUrl, { margin: 4, width: 256 }), 'image/png');
  const rows = Array.from({length:17}, (_,i) => ({...row, product:'TEST product '+i, size:undefined, details:['TEST final detail '+i]}));
  const pdf = renderStarkReferencePdf({ ...base, onlineQuoteQrImage, reviewUrl, rows }).toString('latin1');
  const pages = quotePageStreams(pdf);
  const itemPages = pages.filter(p => p.includes('Sr No.'));
  assert.ok(itemPages.length > 1);
  assert.match(pages[0], /\/Packaging Do/);
  assert.ok(pages.slice(1).every(p => !p.includes('/Packaging Do')));
  rows.forEach((r,i) => assert.ok(itemPages.some(p => p.includes('('+r.product+')') && p.includes('(TEST final detail '+i+')'))));
  const lastItemPage = pages.findIndex(p => p.includes('(TEST product 16)'));
  const qrPage = pages.findIndex(p => p.includes('/OnlineQuoteQR Do'));
  assert.ok(qrPage >= lastItemPage);
  if (qrPage === lastItemPage) assert.ok(pages[qrPage].indexOf('/OnlineQuoteQR Do') > pages[qrPage].indexOf('(TEST product 16)'));
  assert.ok(pages.some((p,i) => i >= lastItemPage && p.includes('Net Total')));
  assert.match(pages[0], /Printed Packaging for Modern Brands/);
});

test('Stark staff Quotes list rounds saved draft lines exactly like the customer PDF', async () => {
  const quote = { id: 'q', lead_id: 'l', status: 'in_review', currency: 'INR', notes: null, quote_number: 'TEST',
    created_at: '2026-12-08', updated_at: '2026-12-08', current_version_id: null };
  const lineItems = [17.49755889, 23.46084055, 28.5298181].map((unit_price, index) => ({
    id: String(index), quote_id: 'q', product_id: null, quantity: 5000, unit_price, currency: 'INR',
    catalog_price_amount: null, catalog_price_currency: null, is_price_overridden: false, override_reason: null, notes: null,
  }));
  const input = { quotes:[quote], leads:[], versions:[], negotiations:[], communications:[], contracts:[], lineItems, selectedQuoteId:'q' };
  assert.equal(buildQuotesPageViewModel({ ...input, organizationId:STARK_PACKMATE_ID }).items[0].subtotal, 347441.08);
  assert.equal(buildQuotesPageViewModel({ ...input, organizationId:'other-workspace' }).items[0].subtotal.toFixed(2), '347441.09');
});

test('short quotes keep selected items, QR, net and saved quantity options on page one', async () => {
  const reviewUrl = 'https://example.invalid/public/quote-review/TEST-THREE-ITEMS';
  const onlineQuoteQrImage = parsePdfImage(await QRCode.toBuffer(reviewUrl, { margin: 4, width: 512 }), 'image/png');
  const rows = Array.from({length:3}, (_,i) => ({...row, product:'TEST Stand Up Pouches', size:'185 × 270 mm with bottom gusset', itemCode:'TEST-PACKAGE-'+i}));
  const alternatives = rows.map((_, i) => `Item ${i+1}: 10,000 pcs @ INR 16.39/pc · INR 163,915.43 order (6.3% lower/pc) | 20,000 pcs @ INR 16.12/pc · INR 322,377.20 order (7.9% lower/pc) | 30,000 pcs @ INR 15.65/pc · INR 469,475.55 order (10.6% lower/pc)`);
  const pages = quotePageStreams(renderStarkReferencePdf({ ...base, seller:['Stark Packmate','TEST Address','New Delhi','GSTIN example','TEST Phone'], rows, alternatives, onlineQuoteQrImage, reviewUrl }).toString('latin1'));
  assert.equal(pages.length,3);
  assert.match(pages[0], /\/OnlineQuoteQR Do/);
  assert.ok(pages[0].indexOf('TEST-PACKAGE-2') < pages[0].indexOf('Net Total'));
  assert.ok(pages[0].indexOf('Net Total') < pages[0].indexOf('Suggested quantities'));
  assert.match(pages[0], /Optional alternatives, not included in Net Total/);
  assert.match(pages[0], /Item 3:/);
  assert.doesNotMatch(pages[0], /Shipped to:|Shipping Details:/);
});

test('live-shaped three-item pouch quote keeps all nine volume offers on the commercial page', async () => {
  // Same line lengths and layout as the reported split, without buyer PII.
  const rows = ['185mm x 270mm (50mm + 50mm bg)', '200mm x 300mm (55mm + 55mm bg)', '260mm x 340mm (60mm + 60mm bg)'].map((size, i) => ({
    product:'Stand Up Pouches', size, itemCode:'SUP-185X270G50-'+i, quantity:'5,000 pcs',
    rate:formatStarkQuotePdfMoney(17.497559, 'INR')+'/pcs', total:'₹1,42,649.09',
    details:['Matt Finish With Metpet (Silver film) / PE95','18μ Matt BOPP / 12μ MetPET / 95μ PE 95μ','Finish: Matte | Print: CMYK/W'],
  }));
  const alternatives = [0,1,2].map((_, i) => `Item ${i+1}: 10,000 pcs @ INR 27.31/pc · INR 273,116.73 order (4.3% lower/pc) | 20,000 pcs @ INR 26.81/pc · INR 536,437.33 order (6.0% lower/pc) | 30,000 pcs @ INR 25.83/pc · INR 774,828.03 order (9.5% lower/pc)`);
  const data = {...base, quoteNo:'TEST-20969', createdAt:'08/12/2026, 16:54 IST', validUntil:'15/12/2026',
    seller:['STARK PACKMATE PRIVATE LIMITED','TEST ROAD, phase 2, industrial area','New Delhi, 110064, India','GSTIN: TEST TAX ID','commercial@example.invalid | +91 90000 00000'],
    creator:['TEST Representative','seller@example.invalid'], billedTo:['TEST Global Foods Private Limited','TEST Buyer','+910000000000'],
    totals:[{label:'Subtotal',value:'₹3,47,441.08'},{label:'GST',value:'₹62,539.40'},{label:'Net Total',value:'₹4,09,980.48',emphasis:true}],
    amountInWords:'Four lakh nine thousand nine hundred eighty rupees and forty-eight paise only',
    commercialNote:'Due to the nature of flexible packaging manufacturing, actual production quantities may vary by up to ±20% from the ordered quantity.',
    rows, alternatives,
  };
  for (const issued of [false,true]) {
    const reviewUrl = issued ? 'https://example.invalid/public/quote-review/TEST-THREE-ITEMS-ISSUED' : undefined;
    const onlineQuoteQrImage = reviewUrl ? parsePdfImage(await QRCode.toBuffer(reviewUrl, { margin:4,width:512 }), 'image/png') : undefined;
    const pages = quotePageStreams(renderStarkReferencePdf({...data,reviewUrl,onlineQuoteQrImage}).toString('latin1'));
    assert.equal(pages.length,3,issued?'issued quote':'draft quote');
    assert.match(pages[0],/Item 3:/);
    assert.equal(pages[0].includes('/OnlineQuoteQR Do'),issued);
    assert.ok(pages[0].indexOf('Net Total') < pages[0].indexOf('Suggested quantities'));
  }
});

test('short option overflow flows into the full policy rather than producing a mostly empty options page', () => {
  const options = Array.from({length:25}, (_,i) => 'TEST volume option '+i+' at a quoted rate, separate from selected net total');
  const rows = Array.from({length:3}, (_,i)=>({...row,product:'TEST full row '+i,details:Array.from({length:6},(_,j)=>'TEST product detail '+j)}));
  const pages = quotePageStreams(renderStarkReferencePdf({...base,rows,alternatives:options}).toString('latin1'));
  assert.ok(options.every(option=>pages.some(p=>p.includes(option))));
  const continuation = pages.find(p=>p.includes('Suggested quantities \\050continued\\051'));
  assert.ok(continuation?.includes('Client Order, Delivery & Rejection Policy'),'policy starts after the remaining options');
  assert.ok(pages.some(p=>p.includes('Samples & Subsequent Changes')),'complete final section retained');
});

test('quoting by weight keeps billed kg and estimated production units separate without changing quote arithmetic', () => {
  const quote = { id: 'q', lead_id: 'l', status: 'draft', currency: 'INR', notes: null, quote_number: 'TEST-WEIGHT',
    created_at: '2026-12-08', updated_at: '2026-12-08', current_version_id: null };
  const line = {
    id: 'roll', quote_id: 'q', product_id: null, quantity: 192865, unit_price: 233695.23 / 192865, currency: 'INR',
    catalog_price_amount: null, catalog_price_currency: null, is_price_overridden: false, override_reason: null, notes: null,
    line_type: 'packaging', frame_engine: 'frame_formula_v5', frame_supply_form: 'centre_seal_roll',
    frame_weight_kg: '200',
  };
  const baseInput = { quotes:[quote], leads:[], versions:[], negotiations:[], communications:[], contracts:[], selectedQuoteId:'q', organizationId:STARK_PACKMATE_ID };
  const build = (lineItems: (typeof line & { frame_customer_unit?: string })[]) => buildQuotesPageViewModel({ ...baseInput, lineItems }).items[0];
  const rolled = build([line]);
  assert.equal(rolled.subtotal, 233695.23);
  assert.equal(rolled.lineItems[0].quantity, 192865);
  assert.equal(rolled.lineItems[0].unitPrice, line.unit_price);
  assert.deepEqual(rolled.lineItems[0].packagingDisplay, {
    quantityLabel:'200 kg total weight', estimatedOutputLabel:'Est. 1,92,865 units (roll repeats)',
    rate:233695.23 / 200, unit:'kg',
  });
  const perPiece = build([{ ...line, frame_customer_unit:'pcs' }]);
  assert.equal(perPiece.subtotal, rolled.subtotal);
  assert.deepEqual(perPiece.lineItems[0].packagingDisplay, {
    quantityLabel:'1,92,865 pcs', estimatedOutputLabel:'Pieces are printed repeats supplied on a roll.', rate:line.unit_price, unit:'pcs',
  });
  const oldNoWeight = build([{ ...line, frame_weight_kg:'' }]);
  assert.equal(oldNoWeight.subtotal, rolled.subtotal);
  assert.deepEqual(oldNoWeight.lineItems[0].packagingDisplay, perPiece.lineItems[0].packagingDisplay);
});

test('saved weight is not used to guess a missing or fractional output; kg-priced pouches are not labeled roll repeats', () => {
  assert.deepEqual(packagingQuantityDisplay({ unit:'kg', quantity:200.125, estimatedUnits:375, supplyForm:'centre_seal_pouch', currency:'USD' }),
    { quantityLabel:'200.125 kg total weight', estimatedOutputLabel:'Est. 375 pcs' });
  for (const estimatedUnits of [undefined, 0, -1, Number.NaN, 12.5]) {
    assert.deepEqual(packagingQuantityDisplay({ unit:'kg', quantity:200, estimatedUnits, supplyForm:'centre_seal_roll' }),
      { quantityLabel:'200 kg total weight', estimatedOutputLabel:null });
  }
  assert.deepEqual(packagingQuantityDisplay({ unit:'kg', quantity:NaN, estimatedUnits:10, supplyForm:'centre_seal_roll' }),
    { quantityLabel:'Quantity not available', estimatedOutputLabel:null });
});
