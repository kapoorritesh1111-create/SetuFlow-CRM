import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assembleStarkCommercialTerms, defaultStarkValidity, readStarkCommercialTerms, starkReviewChecks, validStarkDate,
} from '../../src/lib/quotes/stark-review-readiness';

const now = new Date('2026-12-31T20:00:00Z'); // 1 January in India
const namedBuyer = {company:'TEST - Stark', contact:'Test buyer', email:'internal@example.com'};
test('default is 30 calendar days in India and invalid or expired dates do not pass', () => {
  assert.equal(defaultStarkValidity(now), '2027-01-31');
  assert.equal(validStarkDate('2027-01-01', now), true);
  for (const value of ['2027-02-29','2027-06-31','2026-12-31','2027-1-1','2027-01-35','']) assert.equal(validStarkDate(value, now),false);
});
test('an unsaved default, absent buyer channel, implicit domestic shipping and placeholders are not ready', () => {
  const checks = starkReviewChecks({company:'Example', email:'wrong', customerMessage:'Delivery: Domestic (India)\nPayment terms: Not specified\nDispatch: Road transport'},now);
  assert.deepEqual(checks.missing,['buyer contact','valid-until date','payment terms','freight choice']);
  assert.equal(checks.validity,'');
});
test('preserves unrelated commercial terms and replaces stale freight choices deterministically', () => {
  const message = assembleStarkCommercialTerms('Incoterm: FOB\nLead time: 10 working days\nPayment terms: old terms\nFreight charges as per actuals\nShipping charges: At actuals\nCustom packing note', {
    payment:'50% advance',shipping:'Delhi, buyer warehouse',freight:'Included',
  });
  assert.match(message,/Incoterm: FOB\nLead time: 10 working days\nCustom packing note/);
  assert.doesNotMatch(message,/old terms|At actuals|as per actuals/);
  assert.deepEqual(readStarkCommercialTerms(message),{ payment:'50% advance',shipping:'Delhi, buyer warehouse',freight:'Included'});
  const checks = starkReviewChecks({...namedBuyer,customerMessage:message,validUntil:'2027-03-14'},now);
  assert.equal(checks.validity,'2027-03-14');
  assert.deepEqual(checks.missing,[]);
});
test('blank shipping saves as billing for both delivery and pickup', () => {
  for (const freight of ['Customer pickup','At actuals','Included']) {
    const message=assembleStarkCommercialTerms('',{payment:'Net 15',shipping:'',freight});
    assert.equal(readStarkCommercialTerms(message).shipping,'Same as billed to');
    assert.deepEqual(starkReviewChecks({company:'Test buyer',phone:'+91 55555 00001',customerMessage:message,validUntil:defaultStarkValidity(now)},now).missing,[]);
  }
  assert.throws(()=>assembleStarkCommercialTerms('',{payment:'Net 15\nFreight: Included',shipping:'Warehouse',freight:'At actuals'}),/payment terms/);
  assert.equal(readStarkCommercialTerms('Freight: Included\nShipping charges: At actuals').freight,'');
  assert.equal(readStarkCommercialTerms('Dispatch: self pick up').freight,'Customer pickup');
});
