/** Explicit links never substitute a different customer's record. */
export function selectVisibleInboundInquiry<T extends { id: string }>(rows: readonly T[], requestedId: string | null | undefined): T | null {
  const value = requestedId?.trim();
  return value ? rows.find(row => row.id === value) ?? null : rows[0] ?? null;
}

export async function resolveVisibleInboundInquiry<T extends { id: string }>(
  rows: readonly T[],
  requestedId: string | null | undefined,
  readAuthorizedExact: (id: string) => Promise<T | null>,
): Promise<{ row: T | null; outsideQueue: boolean }> {
  const id = requestedId?.trim().toLowerCase();
  const inQueue = selectVisibleInboundInquiry(rows, id);
  if (inQueue || !id) return { row: inQueue, outsideQueue: false };
  const exact = await readAuthorizedExact(id);
  if (exact?.id !== id) return { row: null, outsideQueue: false };
  return { row: exact, outsideQueue: true };
}
