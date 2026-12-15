import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readGuruIssuedPdfTotal } from '../src/lib/setu-guru/guru-issued-pdf-total';
import { renderStarkReferencePdf, type StarkReferencePdfData } from '../src/lib/quotes/stark-packmate-reference-pdf';

const quote: StarkReferencePdfData = {
  quoteNo:'TEST-GURU-001', quoteDate:'09/12/2026', createdAt:'09/12/2026',
  seller:['Stark Packmate'], creator:['Test Representative'], billedTo:['Test Buyer'],
  shippedTo:[], shippingDetails:[], rows:[
    {product:'Test', size:'200 × 300 mm', details:['One line'], itemCode:'TEST1', hsn:'39232990', quantity:'1,000 pcs', rate:'₹100', total:'₹1,00,000'},
  ],
  totals:[{label:'Subtotal',value:'₹1,00,000'},{label:'GST',value:'₹18,000'},
    {label:'Net Total',value:'₹1,18,000.21',emphasis:true},{label:'Payable advance',value:'₹59,000.11'}],
  alternatives:['99,999 pcs, optional total ₹9,99,999, not included.'],
  amountInWords:'One lakh eighteen thousand rupees and twenty-one paise only',
};
test('reads issued renderer net amount and currency without mistaking subtotal, advance, or alternate order',()=>{
  assert.deepEqual(readGuruIssuedPdfTotal(renderStarkReferencePdf(quote)),{amount:'1,18,000.21',currency:'INR'});
  const usd={...quote, totals:[{label:'Subtotal',value:'USD 4,800.00'},{label:'Freight',value:'USD 50.00'},{label:'Net Total',value:'USD 4,850.00',emphasis:true}]};
  assert.deepEqual(readGuruIssuedPdfTotal(renderStarkReferencePdf(usd)),{amount:'4,850.00',currency:'USD'});
});
test('refuses unknown, unbound or ambiguous totals instead of estimating',()=>{
  assert.equal(readGuruIssuedPdfTotal(Buffer.from('some older format with Net Total 59.99')),null);
  for (const totals of [
    [{label:'Subtotal',value:'₹62,500',emphasis:true}],
    [{label:'Net Total',value:'62,500',emphasis:true}],
    [{label:'Net Total',value:'₹62,500',emphasis:true},{label:'Net Total',value:'₹68,500',emphasis:true}],
  ]) assert.equal(readGuruIssuedPdfTotal(renderStarkReferencePdf({...quote,totals})),null);
});
