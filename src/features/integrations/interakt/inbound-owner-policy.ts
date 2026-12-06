/** Ownership eligibility only; this must not change a user's action permissions. */
export function isInboundSupportAssignee(input: {
  internalSupport?: boolean | null;
  email?: unknown;
  name?: unknown;
}): boolean {
  return input.internalSupport === true || [input.email, input.name].some(
    (value) => /^support@/i.test(String(value ?? '').trim()),
  );
}
