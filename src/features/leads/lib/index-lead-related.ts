/** Index once, retaining original input order and duplicates (same as filter). */
export function indexLeadRelatedRows<T>(
  rows: readonly T[],
  getLeadId: (row: T) => string | null | undefined,
): Map<string, T[]> {
  const result = new Map<string, T[]>();
  for (const row of rows) {
    const id = getLeadId(row);
    if (id == null) continue;
    const group = result.get(id);
    if (group) group.push(row);
    else result.set(id, [row]);
  }
  return result;
}
