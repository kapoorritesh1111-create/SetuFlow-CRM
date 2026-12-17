import { createHash } from 'node:crypto';

export const DRIVE_ATTACHMENT_LIMIT = 20 * 1024 * 1024;
export const DRIVE_LOCAL_BUCKET = 'setu-workspace-drive-local';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TYPES = new Set([
  'application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv', 'text/plain', 'image/png', 'image/jpeg', 'image/webp',
]);

export type DriveScope = { organizationId: string; userId: string };
export type AttachmentRef = { attachmentId: string; mailboxId: string };
export type MailAttachmentSnapshot = AttachmentRef & {
  organizationId: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  sourcePath: string | null;
  securityStatus: string;
  scanProvider: string | null;
  scannedAt: string | null;
  sha256: string | null;
};
export type DriveCopyMetadata = {
  filename: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
};
export type DriveRecord = DriveCopyMetadata & { id: string; objectPath: string };
export type ReservationResult =
  | { status: 'held' | 'ready'; record: DriveRecord }
  | { status: 'busy' | 'quota' | 'disabled' };
export type DriveFileInfo = Omit<DriveRecord, 'sha256' | 'objectPath'>;
export type DriveFailure = 'invalid' | 'hidden' | 'unverified' | 'integrity' | 'busy' | 'quota' | 'unavailable';
export type CopyResult = { status: 'saved' | 'existing'; file: DriveFileInfo } | { status: DriveFailure };
export type ReadResult = { status: 'ready'; file: DriveFileInfo; bytes: Uint8Array } | { status: DriveFailure };

export interface DriveMailPorts {
  /** Recheck Mail entitlement, active mailbox assignment, attachment ID and org at every call. */
  readAuthorizedSource(scope: DriveScope, ref: AttachmentRef): Promise<MailAttachmentSnapshot | null>;
  downloadMailSource(sourcePath: string): Promise<Uint8Array | null>;
  /** Atomic per-organization quota and per-owner/source uniqueness; no storage I/O here. */
  reserve(scope: DriveScope, ref: AttachmentRef, metadata: DriveCopyMetadata): Promise<ReservationResult>;
  /** Only a live held reservation can begin. This is a durable, non-expiring I/O fence. */
  begin(scope: DriveScope, id: string): Promise<boolean>;
  /** Only pre-I/O held reservations may be released. This must never remove bytes. */
  releaseHeld(scope: DriveScope, id: string): Promise<void>;
  /** Write once to a dedicated private Drive bucket. Treat any error as ambiguous. */
  putNewDriveObject(objectPath: string, data: Uint8Array, contentType: string): Promise<void>;
  /** Atomically transition reserved bytes to consumed bytes; never authorize object deletion. */
  finalize(scope: DriveScope, id: string): Promise<boolean>;
  readOwnReady(scope: DriveScope, id: string): Promise<DriveRecord | null>;
  downloadDriveObject(objectPath: string): Promise<Uint8Array | null>;
}

function validScope(scope: DriveScope) {
  return UUID.test(scope.organizationId) && UUID.test(scope.userId);
}

export function isDriveUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

export function personalDriveObjectPath(scope: DriveScope, id: string) {
  return `${scope.organizationId}/${scope.userId}/${id}`;
}

function matchesRef(source: MailAttachmentSnapshot, scope: DriveScope, ref: AttachmentRef) {
  return source.organizationId === scope.organizationId
    && source.mailboxId === ref.mailboxId && source.attachmentId === ref.attachmentId;
}

function verifiedSource(source: MailAttachmentSnapshot, scope: DriveScope, ref: AttachmentRef) {
  if (source.securityStatus !== 'clean' || source.scanProvider !== 'cloudmersive'
    || !source.scannedAt || !Number.isFinite(Date.parse(source.scannedAt))
    || !source.sha256 || !/^[0-9a-f]{64}$/.test(source.sha256)
    || !source.sourcePath?.startsWith(`${scope.organizationId}/${ref.mailboxId}/`)
    || !source.sourcePath.split('/').every(part => /^[a-zA-Z0-9._-]+$/.test(part) && part !== '.' && part !== '..')
    || !Number.isSafeInteger(source.sizeBytes) || source.sizeBytes <= 0 || source.sizeBytes > DRIVE_ATTACHMENT_LIMIT
    || !TYPES.has(source.contentType)) return null;
  const filename = source.filename.replace(/[\u0000-\u001f\u007f/\\]/g, '_').trim().slice(0, 160) || 'attachment';
  return { filename, contentType: source.contentType, sizeBytes: source.sizeBytes, sha256: source.sha256 };
}

function verifiedBytes(bytes: Uint8Array | null, meta: DriveCopyMetadata): bytes is Uint8Array {
  return Boolean(bytes && bytes.byteLength === meta.sizeBytes
    && createHash('sha256').update(bytes).digest('hex') === meta.sha256);
}

function fileInfo(file: DriveRecord): DriveFileInfo {
  const { id, filename, contentType, sizeBytes } = file;
  return { id, filename, contentType, sizeBytes };
}

export async function copyVerifiedMailAttachment(ports: DriveMailPorts, scope: DriveScope, ref: AttachmentRef): Promise<CopyResult> {
  if (!validScope(scope) || !isDriveUuid(ref.attachmentId) || !isDriveUuid(ref.mailboxId)) return { status: 'invalid' };
  const source = await ports.readAuthorizedSource(scope, ref);
  if (!source || !matchesRef(source, scope, ref)) return { status: 'hidden' };
  const metadata = verifiedSource(source, scope, ref);
  if (!metadata || !source.sourcePath) return { status: 'unverified' };
  const reservation = await ports.reserve(scope, ref, metadata);
  if (reservation.status === 'busy' || reservation.status === 'quota') return { status: reservation.status };
  if (!('record' in reservation)) return { status: 'unavailable' };
  const file = reservation.record;
  if (!isDriveUuid(file.id) || file.objectPath !== personalDriveObjectPath(scope, file.id)) return { status: 'unavailable' };
  if (reservation.status === 'ready') return { status: 'existing', file: fileInfo(file) };
  if (file.contentType !== metadata.contentType || file.sizeBytes !== metadata.sizeBytes || file.sha256 !== metadata.sha256) {
    await ports.releaseHeld(scope, file.id).catch(() => {});
    return { status: 'unavailable' };
  }
  // Never call release after begin has been attempted. A failed transport response
  // may hide a committed fence; hold its quota rather than allow a late write.
  let beganAttempt = false;
  try {
    const bytes = await ports.downloadMailSource(source.sourcePath);
    if (!verifiedBytes(bytes, metadata)) return { status: 'integrity' };
    const refreshed = await ports.readAuthorizedSource(scope, ref);
    if (!refreshed || !matchesRef(refreshed, scope, ref)) return { status: 'hidden' };
    const current = verifiedSource(refreshed, scope, ref);
    if (!current || refreshed.sourcePath !== source.sourcePath || current.sha256 !== metadata.sha256
      || current.sizeBytes !== metadata.sizeBytes || current.contentType !== metadata.contentType) return { status: 'unverified' };
    beganAttempt = true;
    if (!await ports.begin(scope, file.id)) return { status: 'busy' };
    await ports.putNewDriveObject(file.objectPath, bytes, file.contentType);
    const stored = await ports.downloadDriveObject(file.objectPath);
    if (!verifiedBytes(stored, metadata)) return { status: 'integrity' };
    if (!await ports.finalize(scope, file.id)) return { status: 'unavailable' };
    return { status: 'saved', file: fileInfo(file) };
  } catch {
    // No compensating deletion: storage may have committed or finalization may
    // be durable despite a dropped response. Ready files must remain intact.
    return { status: 'unavailable' };
  } finally {
    if (!beganAttempt) await ports.releaseHeld(scope, file.id).catch(() => {});
  }
}

export async function readDriveMailCopy(ports: DriveMailPorts, scope: DriveScope, id: string): Promise<ReadResult> {
  if (!validScope(scope) || !isDriveUuid(id)) return { status: 'invalid' };
  const file = await ports.readOwnReady(scope, id);
  if (!file || file.id !== id || file.objectPath !== personalDriveObjectPath(scope, id)) return { status: 'hidden' };
  const bytes = await ports.downloadDriveObject(file.objectPath);
  return verifiedBytes(bytes, file) ? { status: 'ready', file: fileInfo(file), bytes } : { status: 'integrity' };
}
