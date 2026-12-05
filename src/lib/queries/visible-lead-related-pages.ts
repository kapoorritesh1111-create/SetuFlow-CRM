type Row = { id: string; lead_id: string };

/** The caller must join the RLS-protected parent and scope both sides to the active organization. */
export async function readVisibleLeadRelatedPages<T extends Row, E>(
  authorizedLeadIds: readonly string[],
  readPage: (after: string | null, pageSize: number) => PromiseLike<{ data: T[] | null; error: E | null }>,
  pageSize = 400,
): Promise<{ data: T[]; error: E | Error | null }> {
  const authorized = new Set(authorizedLeadIds);
  const visible: T[] = [];
  if (!authorized.size) return { data: visible, error: null };
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 500) throw new Error('Invalid related-record page size.');
  let cursor: string | null = null;
  for (;;) {
    const result = await readPage(cursor, pageSize);
    if (result.error) return { data: visible, error: result.error };
    const batch = result.data ?? [];
    for (const row of batch) {
      if (!row.id || (cursor && row.id <= cursor)) {
        return { data: visible, error: new Error('Related-record page did not advance.') };
      }
      cursor = row.id;
      if (authorized.has(row.lead_id)) visible.push(row);
    }
    if (batch.length < pageSize) return { data: visible, error: null };
  }
}
