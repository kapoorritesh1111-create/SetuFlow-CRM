import assert from 'node:assert/strict';
import test from 'node:test';
import { mayServeNamedDriveDownload, NAMED_DRIVE_DOWNLOAD_HEADERS } from '../../src/lib/workspace/drive/share-policy';

const file = { organizationId: 'org-a', fileId: 'file-a', shareEpoch: 0, ready: true, trashed: false };
const external = { ...file, grantId: 'share-a', recipientKind: 'external', recipientEmailKey: 'guest@example.test', expiresAtMs: 50, revoked: false } as const;
const proof = { kind: 'external', grantId: 'share-a', verifiedEmailKey: 'guest@example.test', proofExpiresAtMs: 30 } as const;
const accepted = { intent: 'download', nowMs: 10, grant: external, file, recipient: proof } as const;

test('external share requires independently verified recipient proof scoped to the grant', () => {
  assert.equal(mayServeNamedDriveDownload(accepted), true);
  assert.equal(mayServeNamedDriveDownload({ ...accepted, intent: 'landing' }), false);
  assert.equal(mayServeNamedDriveDownload({ ...accepted, recipient: null }), false);
  assert.equal(mayServeNamedDriveDownload({ ...accepted, recipient: { ...proof, verifiedEmailKey: 'not-guest@example.test' } }), false);
  assert.equal(mayServeNamedDriveDownload({ ...accepted, recipient: { ...proof, grantId: 'different-share' } }), false);
  assert.equal(mayServeNamedDriveDownload({ ...accepted, nowMs: 30 }), false);
});

test('each download checks grant expiry, revocation, terminal file state and restore epoch', () => {
  assert.equal(mayServeNamedDriveDownload({ ...accepted, nowMs: 50, recipient: { ...proof, proofExpiresAtMs: 100 } }), false);
  assert.equal(mayServeNamedDriveDownload({ ...accepted, grant: { ...external, revoked: true } }), false);
  assert.equal(mayServeNamedDriveDownload({ ...accepted, file: { ...file, trashed: true } }), false);
  assert.equal(mayServeNamedDriveDownload({ ...accepted, file: { ...file, shareEpoch: 1 } }), false);
  assert.equal(mayServeNamedDriveDownload({ ...accepted, file: { ...file, ready: false } }), false);
  assert.equal(mayServeNamedDriveDownload({ ...accepted, file: { ...file, organizationId: 'org-b' } }), false);
  assert.equal(NAMED_DRIVE_DOWNLOAD_HEADERS['Cache-Control'], 'private, no-store');
});

test('workspace grants require the specific current active member in the sharing workspace', () => {
  const grant = { ...file, grantId: 'i-a', recipientKind: 'member', memberUserId: 'user-a', expiresAtMs: 50, revoked: false } as const;
  const recipient = { kind: 'member', activeMembership: true, userId: 'user-a', activeOrganizationId: 'org-a' } as const;
  const input = { ...accepted, grant, recipient };
  assert.equal(mayServeNamedDriveDownload(input), true);
  assert.equal(mayServeNamedDriveDownload({ ...input, recipient: { ...recipient, activeMembership: false } }), false);
  assert.equal(mayServeNamedDriveDownload({ ...input, recipient: { ...recipient, userId: 'user-b' } }), false);
  assert.equal(mayServeNamedDriveDownload({ ...input, recipient: { ...recipient, activeOrganizationId: 'org-b' } }), false);
  assert.equal(mayServeNamedDriveDownload({ ...input, recipient: proof }), false);
});
