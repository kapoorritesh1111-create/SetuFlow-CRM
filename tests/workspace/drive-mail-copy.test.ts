import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  copyVerifiedMailAttachment, personalDriveObjectPath, readDriveMailCopy,
  type DriveCopyMetadata, type AttachmentRef, type DriveMailPorts, type DriveScope, type DriveRecord,
  type MailAttachmentSnapshot, type ReservationResult,
} from '../../src/lib/workspace/drive/mail-copy';

const scope: DriveScope = { organizationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', userId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' };
const otherOrg = { ...scope, organizationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' };
const otherUser = { ...scope, userId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' };
const ref: AttachmentRef = { mailboxId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', attachmentId: 'ffffffff-ffff-4fff-8fff-ffffffffffff' };
const content = new TextEncoder().encode('verified synthetic text');
const hash = createHash('sha256').update(content).digest('hex');

type FixtureFile = { file: DriveRecord; scope: DriveScope; ref: AttachmentRef; state: 'held' | 'uploading' | 'ready'; expiresAt: number };
type FixtureMode = 'success' | 'upload-lost-reply' | 'finalize-lost-reply' | 'drop-drive-data';
class Fixture implements DriveMailPorts {
  mode: FixtureMode = 'success';
  now = 0;
  quota = 100;
  reserved = 0;
  used = 0;
  writes = 0;
  downloads = 0;
  reads = 0;
  revokeBeforeIo = false;
  removeMailBytes = false;
  files = new Map<string,FixtureFile>();
  objects = new Map<string,Uint8Array>();
  mailboxMembership = true;
  current: MailAttachmentSnapshot | null = {
    ...ref, organizationId: scope.organizationId, filename: 'შეკვეთა.txt', contentType: 'text/plain',
    sizeBytes: content.length, sourcePath: `${scope.organizationId}/${ref.mailboxId}/source.txt`, securityStatus: 'clean',
    scanProvider: 'cloudmersive', scannedAt: '2026-12-12T10:00:00Z', sha256: hash,
  };
  async readAuthorizedSource(s: DriveScope, a: AttachmentRef) {
    this.reads++;
    if (this.revokeBeforeIo && this.reads > 1) return null;
    return this.mailboxMembership && this.current && s.organizationId === scope.organizationId && s.userId === scope.userId
      && a.attachmentId === this.current.attachmentId && a.mailboxId === this.current.mailboxId ? this.current : null;
  }
  async downloadMailSource() {
    this.downloads++;
    return this.removeMailBytes ? null : new Uint8Array(content);
  }
  own(s: DriveScope, f: FixtureFile | undefined) {
    return f && f.scope.organizationId === s.organizationId && f.scope.userId === s.userId ? f : null;
  }
  async reserve(s: DriveScope, a: AttachmentRef, m: DriveCopyMetadata): Promise<ReservationResult> {
    // Models an atomic DB port; separate concurrent SQL test exercises actual row locking.
    for (const [id, f] of this.files) {
      if (f.state === 'held' && f.expiresAt <= this.now) {
        this.reserved -= f.file.sizeBytes;
        this.files.delete(id);
      }
    }
    for (const f of this.files.values()) if (this.own(s, f) && f.ref.attachmentId === a.attachmentId && f.ref.mailboxId === a.mailboxId) {
      return f.state === 'ready' ? { status: 'ready', record: f.file } : { status: 'busy' };
    }
    if (this.reserved + this.used + m.sizeBytes > this.quota) return { status: 'quota' };
    const id = randomUUID();
    const file: DriveRecord = { ...m, id, objectPath: personalDriveObjectPath(s, id) };
    this.files.set(id, { file, scope: s, ref: a, state: 'held', expiresAt: this.now+100 });
    this.reserved += m.sizeBytes;
    return { status: 'held', record: file };
  }
  async begin(s: DriveScope, id: string) {
    const f = this.own(s,this.files.get(id));
    if (!f || f.state !== 'held' || f.expiresAt <= this.now) return false;
    f.state = 'uploading'; return true;
  }
  async releaseHeld(s: DriveScope, id: string) {
    const f = this.own(s,this.files.get(id));
    if (!f || f.state !== 'held') return;
    this.reserved -= f.file.sizeBytes; this.files.delete(id);
  }
  async putNewDriveObject(path: string, bytes: Uint8Array) {
    assert.ok(!this.objects.has(path));
    this.writes++;
    if (this.mode === 'drop-drive-data') return;
    this.objects.set(path, new Uint8Array(bytes));
    if (this.mode === 'upload-lost-reply') throw new Error('fixture: upload acknowledgement lost');
  }
  async finalize(s: DriveScope, id: string) {
    const f = this.own(s,this.files.get(id));
    if (!f || f.state !== 'uploading') return false;
    f.state = 'ready'; this.reserved -= f.file.sizeBytes; this.used += f.file.sizeBytes;
    if (this.mode === 'finalize-lost-reply') throw new Error('fixture: finalization acknowledgement lost');
    return true;
  }
  async readOwnReady(s: DriveScope, id: string) {
    const f = this.own(s,this.files.get(id));
    return f?.state === 'ready' ? f.file : null;
  }
  async downloadDriveObject(path: string) { return this.objects.get(path) ?? null; }
}

test('clean verified bytes are independently copied; deleting source Mail leaves owner copy available', async () => {
  const port = new Fixture();
  const result = await copyVerifiedMailAttachment(port, scope, ref);
  assert.equal(result.status, 'saved');
  if (!('file' in result)) assert.fail();
  assert.deepEqual(Object.keys(result.file).sort(), ['contentType','filename','id','sizeBytes']);
  assert.equal(result.file.filename, 'შეკვეთა.txt');
  assert.equal(port.reserved, 0);
  assert.equal(port.used, content.length);
  assert.equal(port.writes, 1);
  assert.ok(!port.objects.has(port.current!.sourcePath!));
  assert.equal((await copyVerifiedMailAttachment(port, scope, ref)).status, 'existing');
  assert.equal(port.writes, 1);
  port.current = null;
  port.removeMailBytes = true;
  assert.equal((await copyVerifiedMailAttachment(port, scope, ref)).status, 'hidden');
  const restored = await readDriveMailCopy(port, scope, result.file.id);
  assert.equal(restored.status, 'ready');
  assert.ok('bytes' in restored && Buffer.from(restored.bytes).equals(Buffer.from(content)));
  assert.equal((await readDriveMailCopy(port, otherOrg, result.file.id)).status, 'hidden');
  assert.equal((await readDriveMailCopy(port, otherUser, result.file.id)).status, 'hidden');
});

test('wrong Mail scope, missing assignment and unverifiable classifications cannot download or reserve', async () => {
  const port = new Fixture();
  port.mailboxMembership = false;
  assert.equal((await copyVerifiedMailAttachment(port, scope, ref)).status, 'hidden');
  port.mailboxMembership = true;
  assert.equal((await copyVerifiedMailAttachment(port, otherOrg, ref)).status, 'hidden');
  assert.equal((await copyVerifiedMailAttachment(port, scope, { ...ref, mailboxId: otherUser.userId })).status, 'hidden');
  const initial=port.current!;
  for (const update of [
    { securityStatus:'quarantined' }, { securityStatus:'pending' }, { scannedAt:null },
    { scanProvider:'unverified' }, { sha256:null }, { contentType:'text/html' },
    { sizeBytes: 20971521 }, { sourcePath:`${scope.organizationId}/${ref.mailboxId}/../private` },
  ]) {
    port.current = { ...initial, ...update };
    assert.equal((await copyVerifiedMailAttachment(port, scope, ref)).status, 'unverified');
  }
  assert.equal(port.files.size, 0); assert.equal(port.downloads, 0); assert.equal(port.writes, 0);
});

test('source availability, byte checks, and rights revocation release only pre-upload holds', async () => {
  const port=new Fixture();
  port.current!.sha256='0'.repeat(64);
  assert.equal((await copyVerifiedMailAttachment(port, scope, ref)).status, 'integrity');
  assert.equal(port.reserved, 0);
  port.current!.sha256=hash;
  port.reads=0; port.revokeBeforeIo=true;
  assert.equal((await copyVerifiedMailAttachment(port, scope, ref)).status, 'hidden');
  assert.equal(port.reserved, 0);
  port.revokeBeforeIo=false; port.removeMailBytes=true;
  assert.equal((await copyVerifiedMailAttachment(port, scope, ref)).status, 'integrity');
  assert.equal(port.reserved, 0); assert.equal(port.writes, 0);
});

test('parallel retries save one copy; constrained quota denies before downloading bytes', async () => {
  const port=new Fixture();
  const results=await Promise.all(Array.from({length:12},()=>copyVerifiedMailAttachment(port,scope,ref)));
  assert.equal(results.filter(result=>result.status==='saved').length,1);
  assert.ok(results.every(result=>['saved','existing','busy'].includes(result.status)));
  assert.equal(port.writes,1); assert.equal(port.used,content.length);
  const smaller=new Fixture(); smaller.quota=content.length-1;
  assert.equal((await copyVerifiedMailAttachment(smaller,scope,ref)).status,'quota');
  assert.equal(smaller.downloads,0);
});

test('ambiguous upload or missing readback remains fenced even after expiration; hidden from reads', async () => {
  for (const mode of ['upload-lost-reply','drop-drive-data'] as const) {
    const port=new Fixture(); port.mode=mode;
    assert.equal((await copyVerifiedMailAttachment(port,scope,ref)).status,mode==='upload-lost-reply'?'unavailable':'integrity');
    const id=[...port.files.keys()][0]!;
    assert.equal(port.files.get(id)?.state,'uploading');
    assert.equal((await readDriveMailCopy(port,scope,id)).status,'hidden');
    port.now+=1000;
    assert.equal((await copyVerifiedMailAttachment(port,scope,ref)).status,'busy');
    assert.equal(port.reserved,content.length);
    assert.equal(port.writes,1);
  }
});

test('dropped finalize acknowledgement does not delete a committed good copy', async () => {
  const port=new Fixture(); port.mode='finalize-lost-reply';
  assert.equal((await copyVerifiedMailAttachment(port,scope,ref)).status,'unavailable');
  const retry=await copyVerifiedMailAttachment(port,scope,ref);
  assert.equal(retry.status,'existing'); assert.equal(port.writes,1); assert.equal(port.reserved,0);
  assert.equal(port.used,content.length);
  if (!('file' in retry)) assert.fail();
  assert.equal((await readDriveMailCopy(port,scope,retry.file.id)).status,'ready');
});
