type AuthAdmin = {
  createUser(input: {
    email: string;
    password: string;
    email_confirm: boolean;
    user_metadata?: { full_name: string };
  }): Promise<{
    data: { user: { id: string } | null } | null;
    error: { code?: string; name?: string; message?: string } | null;
  }>;
};

// The organization invitation authorizes first-time account setup, not
// password replacement for an existing authentication account.
export async function createInvitedAccount(
  authAdmin: AuthAdmin,
  input: { email: string; password: string; fullName: string | null },
) {
  const { data, error } = await authAdmin.createUser({
    email: input.email,
    password: input.password,
    email_confirm: true,
    user_metadata: input.fullName ? { full_name: input.fullName } : undefined,
  });

  if (!error && data?.user) return { status: 'created', userId: data.user.id } as const;
  if (error?.code === 'email_exists' || error?.code === 'user_already_exists') {
    return { status: 'existing' } as const;
  }
  if (error?.code === 'weak_password' || error?.name === 'AuthWeakPasswordError' ||
      /password.*(?:weak|easy to guess|at least|characters|length|breach|compromised)/i.test(String(error?.message ?? ''))) {
    return { status: 'weak_password' } as const;
  }
  return { status: 'failed' } as const;
}
