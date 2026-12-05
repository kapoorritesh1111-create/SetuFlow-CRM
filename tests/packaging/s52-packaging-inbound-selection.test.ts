import assert from 'node:assert/strict';
import test from 'node:test';
import { selectVisibleInboundInquiry } from '../../src/lib/reporting/packaging-inbound-selection';
const rows = [{ id: 'current-1' }, { id: 'current-2' }];
test('explicit inquiry never falls through to another customer', () => {
  assert.equal(selectVisibleInboundInquiry(rows,'older-record-off-page'), null);
  assert.equal(selectVisibleInboundInquiry(rows,'not-permitted'), null);
  assert.equal(selectVisibleInboundInquiry(rows,'current-2'), rows[1]);
  assert.equal(selectVisibleInboundInquiry(rows,undefined), rows[0]);
  assert.equal(selectVisibleInboundInquiry([],'current-1'), null);
});
