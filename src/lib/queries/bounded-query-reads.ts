/** Resolve lazy PostgREST query builders with bounded per-page concurrency.
 * Promise-like builders do not start executing until awaited. Keep the
 * result tuple positions intact; errors retain their existing behavior.
 */
export async function resolveBoundedQueryReads<T extends readonly unknown[]>(
  reads: readonly [...T],
  maxInFlight: number,
): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }> {
  if (!Number.isSafeInteger(maxInFlight) || maxInFlight < 1 || maxInFlight > 16) {
    throw new Error('Invalid query concurrency limit.');
  }
  const result: unknown[] = new Array(reads.length);
  let next = 0;
  let failed = false;
  async function worker() {
    while (!failed && next < reads.length) {
      const index = next++;
      try { result[index] = await reads[index]; }
      catch (error) { failed = true; throw error; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(maxInFlight, reads.length) }, worker));
  return result as { -readonly [K in keyof T]: Awaited<T[K]> };
}
