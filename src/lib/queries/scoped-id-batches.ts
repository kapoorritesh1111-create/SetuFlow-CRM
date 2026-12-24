/** Read related records without putting an entire tenant's UUID list in a GET URL. */
export function createScopedIdBatchReader(batchSize = 64, maxInFlight = 8) {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 80 ||
      !Number.isSafeInteger(maxInFlight) || maxInFlight < 1 || maxInFlight > 16) {
    throw new Error('Invalid related-record query limits.');
  }
  let active = 0;
  const backlog: Array<() => void> = [];
  async function run<T>(fn: () => PromiseLike<T>): Promise<T> {
    if (active >= maxInFlight) await new Promise<void>(resolve => backlog.push(resolve));
    else active++;
    try { return await fn(); } finally {
      const next = backlog.shift();
      if (next) next();
      else active--;
    }
  }

  async function readRelated<Row, Issue>(
    ids: readonly string[],
    query: (ids: string[]) => PromiseLike<{ data: Row[] | null; error: Issue | null }>,
    newestBy?: keyof Row,
  ): Promise<{ data: Row[]; error: Issue | null }> {
    const unique = [...new Set(ids.filter(Boolean))];
    const pages: Array<Promise<{ data: Row[] | null; error: Issue | null }>> = [];
    for (let offset = 0; offset < unique.length; offset += batchSize) {
      pages.push(run(() => query(unique.slice(offset, offset + batchSize))));
    }
    const results = await Promise.all(pages);
    const data = results.flatMap(result => result.data ?? []);
    if (newestBy) {
      const stamp = (row: Row) => {
        const time = Date.parse(String(row[newestBy] ?? ''));
        return Number.isFinite(time) ? time : -Infinity;
      };
      data.sort((a,b) => stamp(b) - stamp(a));
    }
    return { data, error: results.find(result => result.error)?.error ?? null };
  }
  return Object.assign(readRelated, { run });
}
