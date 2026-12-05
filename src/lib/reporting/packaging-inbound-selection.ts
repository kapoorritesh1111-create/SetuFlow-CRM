/** Explicit links never substitute a different customer's record. */
export function selectVisibleInboundInquiry<T extends { id: string }>(rows: readonly T[], requestedId: string | null | undefined): T | null {
  const value = requestedId?.trim();
  return value ? rows.find(row => row.id === value) ?? null : rows[0] ?? null;
}
