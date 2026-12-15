// createInvitationToken() generates 24 random bytes encoded as 32 base64url
// characters. Keep the edge allowlist as narrow as the actual invite route.
const invitationTokenPattern = /^[A-Za-z0-9_-]{32}$/;

export function isInvitationToken(token: string) {
  return token.length === 32 && invitationTokenPattern.test(token);
}

export function isPublicInvitationPath(pathname: string) {
  return pathname.startsWith('/invite/') && isInvitationToken(pathname.slice('/invite/'.length));
}

export function isOpenInvitation(invitation: {
  status: string | null;
  accepted_at?: string | null;
  revoked_at?: string | null;
  expires_at?: string | null;
}) {
  if (!['pending', 'sent'].includes(invitation.status ?? '') || invitation.accepted_at || invitation.revoked_at) return false;
  return !invitation.expires_at || new Date(invitation.expires_at).getTime() > Date.now();
}
