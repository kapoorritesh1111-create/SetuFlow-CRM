// Pure policy for the local sharing increment. No route uses this module yet.
// All inputs other than the opaque landing ID must be resolved by trusted
// server-side stores. Do not pass request-body identity, membership, or state.
type Scope = { organizationId: string; fileId: string; shareEpoch: number };
type Grant = Scope & {
  grantId: string;
  expiresAtMs: number;
  revoked: boolean;
} & ({ recipientKind: 'member'; memberUserId: string }
   | { recipientKind: 'external'; recipientEmailKey: string });

type File = Scope & { ready: boolean; trashed: boolean };
type Recipient =
  | { kind: 'member'; userId: string; activeOrganizationId: string; activeMembership: boolean }
  | { kind: 'external'; grantId: string; verifiedEmailKey: string; proofExpiresAtMs: number };

export const NAMED_DRIVE_DOWNLOAD_HEADERS = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
} as const;

// Landing page requests are inert: no metadata, authorization, storage read,
// invitation acceptance, redemption, or verification-code consumption.
export function mayServeNamedDriveDownload(input: {
  intent: 'landing' | 'download';
  nowMs: number;
  grant: Grant | null;
  file: File | null;
  recipient: Recipient | null;
}): boolean {
  const { intent, nowMs, grant, file, recipient } = input;
  if (intent !== 'download' || !Number.isFinite(nowMs) || !grant || !file || !recipient
    || grant.revoked || !Number.isFinite(grant.expiresAtMs) || nowMs >= grant.expiresAtMs
    || !file.ready || file.trashed
    || !Number.isSafeInteger(grant.shareEpoch) || grant.shareEpoch < 0
    || grant.shareEpoch !== file.shareEpoch || grant.fileId !== file.fileId
    || grant.organizationId !== file.organizationId) return false;

  if (grant.recipientKind === 'member' && recipient.kind === 'member') {
    return recipient.activeMembership && recipient.activeOrganizationId === grant.organizationId
      && recipient.userId === grant.memberUserId;
  }
  if (grant.recipientKind === 'external' && recipient.kind === 'external') {
    return Number.isFinite(recipient.proofExpiresAtMs) && nowMs < recipient.proofExpiresAtMs
      && recipient.grantId === grant.grantId && recipient.verifiedEmailKey === grant.recipientEmailKey;
  }
  return false;
}
