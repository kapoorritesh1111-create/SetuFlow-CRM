import assert from 'node:assert/strict';
import test from 'node:test';
import { ANCHOR_ISSUE, INTERNAL_ORG, MAX_BYTES, issueAllowed, readReference, selectedInternalOrg } from '../../src/app/api/smc/quote-reference/[issueRef]/reference-input';

const fixture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/n9sAAAAASUVORK5CYII=', 'base64');
const request = (body: Uint8Array, mime = 'image/png', declaredSize = String(body.byteLength)) => new Request('https://smc.test/', {
  method: 'POST', headers: { 'content-type': mime, 'content-length': declaredSize },
  body: Uint8Array.from(body),
});

test('reference only reads the six sprint tickets and only writes to the parent', () => {
  const expected = Array.from({ length: 6 }, (_, i) => `S52-PBI-0${24 + i}`);
  assert.deepEqual(expected.filter((ref) => issueAllowed(ref)), expected);
  assert.deepEqual(expected.filter((ref) => issueAllowed(ref, true)), [ANCHOR_ISSUE]);
  for (const ref of ['S52-PBI-023', 'S52-PBI-030', 'S51-PBI-024', ' s52-pbi-024', '']) {
    assert.equal(issueAllowed(ref), false);
  }
});

test('selected workspace must be SETU internal and bound to the authenticated user', () => {
  const cookie = (userId: string, organizationId: string) => encodeURIComponent(JSON.stringify({ userId, organizationId }));
  assert.equal(selectedInternalOrg(cookie('current', INTERNAL_ORG), 'current'), true);
  assert.equal(selectedInternalOrg(INTERNAL_ORG, 'current'), true);
  assert.equal(selectedInternalOrg(cookie('current', 'client-organization'), 'current'), false);
  assert.equal(selectedInternalOrg(cookie('other-user', INTERNAL_ORG), 'current'), false);
  assert.equal(selectedInternalOrg(undefined, 'current'), false);
  assert.equal(selectedInternalOrg('%z', 'current'), false);
});

test('reference input preserves valid PNG asset bytes exactly', async () => {
  assert.deepEqual(await readReference(request(fixture)), { bytes: fixture });
});

test('reference input rejects unsupported type, corrupt PNG, size mismatch and oversized bodies', async () => {
  assert.deepEqual(await readReference(request(fixture, 'image/svg+xml')), { status: 415 });
  assert.deepEqual(await readReference(request(Buffer.alloc(100))), { status: 415 });
  assert.deepEqual(await readReference(request(fixture.subarray(0, -1))), { status: 415 });
  assert.deepEqual(await readReference(request(fixture, 'image/png', '999')), { status: 400 });
  assert.deepEqual(await readReference(request(fixture, 'image/png', String(MAX_BYTES + 1))), { status: 413 });
  assert.deepEqual(await readReference(request(Buffer.alloc(MAX_BYTES + 1), 'image/png', '64')), { status: 413 });
});
