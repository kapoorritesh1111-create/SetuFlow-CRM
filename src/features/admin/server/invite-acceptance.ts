'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { persistActiveOrganization } from '@/lib/workspace/auth';
import { createClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { hashInvitationToken } from '@/lib/invitationTokens';
import { isInvitationToken, isOpenInvitation } from '@/lib/invitation-route';
import { createInvitedAccount } from './invite-account';
import { passwordValidationError } from '@/lib/security/password-policy';

function normalizeEmail(value?: string | null) {
  return String(value ?? '').trim().toLowerCase();
}

function normalizeName(value?: string | null) {
  const text = String(value ?? '').trim().replace(/\s+/g, ' ');
  return text.length > 0 ? text.slice(0, 120) : null;
}

function normalizeUsername(value?: string | null) {
  return String(value ?? '').trim().replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 64);
}

function inviteRedirect(token: string, notice: string): never {
  redirect(`/invite/${encodeURIComponent(token)}?notice=${encodeURIComponent(notice)}`);
}

function acceptedDashboardRedirect(): never {
  redirect('/dashboard?notice=invite-accepted');
}

export async function acceptInvitationByToken(formData: FormData): Promise<void> {
  const token = String(formData.get('token') ?? '').trim();
  if (!isInvitationToken(token)) inviteRedirect('invalid', 'invite-not-found');

  const supabase = (await createClient()) as any;
  const { data: auth } = await supabase.auth.getUser();
  const user = auth.user;
  if (!user) {
    redirect(`/client-login?next=${encodeURIComponent(`/invite/${token}`)}`);
  }

  const admin = createAdminSupabaseClient() as any;
  if (!admin || !user) return;

  const tokenHash = hashInvitationToken(token);
  const { data: invitation } = await admin
    .from('organization_invitations')
    .select('id, organization_id, email, role_id, status, expires_at, accepted_at, revoked_at, token_hash, metadata')
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (!invitation) inviteRedirect(token, 'invite-not-found');

  const inviteEmail = normalizeEmail(invitation.email);
  const userEmail = normalizeEmail(user.email);
  if (!userEmail || inviteEmail !== userEmail) inviteRedirect(token, 'email-mismatch');

  if (!isOpenInvitation(invitation)) inviteRedirect(token, 'invite-not-open');

  const { error: finalizeError } = await admin.rpc('app_finalize_invitation_acceptance_tx', {
    p_payload: {
      invitation_id: invitation.id,
      organization_id: invitation.organization_id,
      user_id: user.id,
      email: user.email ?? invitation.email,
      full_name: (user.user_metadata as Record<string, unknown> | undefined)?.full_name ?? ((invitation.metadata as Record<string, any> | null)?.invitee?.full_name ?? null),
      accepted_via: 'existing_session',
    },
  });

  if (finalizeError) inviteRedirect(token, 'accept-failed');

  persistActiveOrganization(invitation.organization_id, user.id);
  revalidatePath('/admin/invitations');
  revalidatePath('/admin/users');
  acceptedDashboardRedirect();
}

export async function registerAndAcceptInvitation(formData: FormData): Promise<void> {
  const token = String(formData.get('token') ?? '').trim();
  let fullName = normalizeName(String(formData.get('full_name') ?? ''));
  const username = normalizeUsername(String(formData.get('username') ?? ''));
  const password = String(formData.get('password') ?? '');

  if (!isInvitationToken(token)) inviteRedirect('invalid', 'invite-not-found');
  if (!username || !password) inviteRedirect(token, 'missing-required');
  if (passwordValidationError(password, String(formData.get('confirm') ?? ''))) inviteRedirect(token, 'password-mismatch');

  const admin = createAdminSupabaseClient() as any;
  if (!admin) inviteRedirect(token, 'service-role-missing');

  const tokenHash = hashInvitationToken(token);
  const { data: invitation } = await admin
    .from('organization_invitations')
    .select('id, organization_id, email, role_id, status, expires_at, accepted_at, revoked_at, token_hash, metadata')
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (!invitation) inviteRedirect(token, 'invite-not-found');
  if (!fullName) fullName = normalizeName(String((invitation.metadata as Record<string, any> | null)?.invitee?.full_name ?? ''));

  if (!isOpenInvitation(invitation)) inviteRedirect(token, 'invite-not-open');

  const invitedEmail = normalizeEmail(invitation.email);
  if (!invitedEmail) inviteRedirect(token, 'invite-not-open');
  const { data: usernameRows, error: usernameError } = await admin
    .from('profiles')
    .select('id, email')
    .ilike('username', username)
    .limit(1);
  if (usernameError) inviteRedirect(token, 'account-create-failed');
  const usernameOwner = Array.isArray(usernameRows) ? usernameRows[0] : null;
  if (usernameOwner?.email && normalizeEmail(usernameOwner.email) !== invitedEmail) inviteRedirect(token, 'username-taken');

  const account = await createInvitedAccount(admin.auth.admin, { email: invitedEmail, password, fullName });
  if (account.status === 'existing') inviteRedirect(token, 'existing-account');
  if (account.status === 'weak_password') inviteRedirect(token, 'weak-password');
  if (account.status !== 'created') inviteRedirect(token, 'account-create-failed');

  // Retain the profile bootstrap for a brand-new Auth identity. Existing
  // users go through their authenticated session and are never modified here.
  const { error: profileError } = await admin.from('profiles').upsert({
    id: account.userId,
    email: invitedEmail,
    full_name: fullName,
    username,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'id' });
  if (profileError) inviteRedirect(token, 'accept-failed');

  const { error: finalizeError } = await admin.rpc('app_finalize_invitation_acceptance_tx', {
    p_payload: {
      invitation_id: invitation.id,
      organization_id: invitation.organization_id,
      user_id: account.userId,
      email: invitedEmail,
      full_name: fullName || null,
      username,
      accepted_via: 'password_setup',
    },
  });

  if (finalizeError) inviteRedirect(token, 'accept-failed');

  const signInClient = await createClient();
  const { error: signInError } = await signInClient.auth.signInWithPassword({ email: invitedEmail, password });
  if (signInError) inviteRedirect(token, 'signin-after-accept-failed');

  persistActiveOrganization(invitation.organization_id, account.userId);
  revalidatePath('/admin/invitations');
  revalidatePath('/admin/users');
  acceptedDashboardRedirect();
}
