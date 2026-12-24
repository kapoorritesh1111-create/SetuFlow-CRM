import type { createClient } from '@/lib/supabase/server';
import type { PostgrestError } from '@supabase/supabase-js';
import { createScopedIdBatchReader } from './scoped-id-batches';

type CallerClient = Pick<Awaited<ReturnType<typeof createClient>>, 'rpc' | 'from'>;
type VersionRow = { id: string; quote_id: string; [key: string]: unknown };
type LineRow = { id: string; quote_version_id: string; sort_order?: number | null; [key: string]: unknown };
type Issue = PostgrestError | Error;

const RPC_NAME = 'crm_read_current_quote_version_page_v1';
type VersionPageRpc = { rpc(name: typeof RPC_NAME, args: {p_organization_id:string;p_version_ids:string[];p_after_line_id:string|null}): PromiseLike<{data:unknown;error:PostgrestError|null}> };
const MAX_IDS = 256;
const VERSION_FIELDS = 'id, quote_id, version_no, status, created_at, approved_at, sent_at, pdf_document_id';
const LINE_FIELDS = 'id, quote_version_id, product_id, product_variant_id, moq, final_unit_price, display_currency, is_overridden, override_reason, overridden_by, overridden_at, line_notes';
type Batch = { versions: VersionRow[]; lines: LineRow[]; error: Issue | null; missing?: boolean };

export async function readCurrentQuoteVersionRows(
  supabase: CallerClient,
  organizationId: string,
  currentVersionIds: readonly string[],
  reader: ReturnType<typeof createScopedIdBatchReader>,
) {
  const ids = [...new Set(currentVersionIds.filter(Boolean))];
  if (!ids.length) return { versions: {data:[],error:null},lines:{data:[],error:null} };
  const readBatch = async (batch: string[]): Promise<Batch> => {
    const allowed = new Set(batch);
    const versions: VersionRow[] = [];
    const lines: LineRow[] = [];
    let after: string | null = null;
    for (;;) {
      const response = await reader.run(() => (supabase as unknown as VersionPageRpc).rpc(RPC_NAME, {
        p_organization_id: organizationId,
        p_version_ids: batch,
        p_after_line_id: after,
      }));
      if (response.error) {
        return { versions, lines, error: response.error, missing: !after && response.error.code === 'PGRST202' };
      }
      const data = response.data as unknown as { versions?: VersionRow[]; lines?: LineRow[]; next_after_id?: string | null } | null;
      if (!data || !Array.isArray(data.versions) || !Array.isArray(data.lines) ||
          !Object.prototype.hasOwnProperty.call(data, 'next_after_id') ||
          data.versions.some(row => !row?.id || !allowed.has(row.id)) ||
          data.lines.some(row => !row?.id || !allowed.has(row.quote_version_id))) {
        return { versions, lines, error: new Error('Invalid current quote version response') };
      }
      const visibleVersionIds = new Set([...versions, ...data.versions].map(row=>row.id));
      if (data.lines.some(row=>!visibleVersionIds.has(row.quote_version_id))) {
        return { versions, lines, error: new Error('Unexpected quote version line parent') };
      }
      let cursor: string | null = after;
      for (const row of data.lines) {
        if (cursor && row.id <= cursor) return { versions, lines, error: new Error('Current quote version page did not advance') };
        cursor = row.id;
      }
      if (data.next_after_id !== null && (typeof data.next_after_id !== 'string' ||
          !data.lines.length || data.next_after_id !== cursor || (after && data.next_after_id <= after))) {
        return { versions, lines, error: new Error('Invalid current quote version cursor') };
      }
      versions.push(...data.versions);
      lines.push(...data.lines);
      if (data.next_after_id === null) return { versions, lines, error: null };
      after = data.next_after_id;
    }
  };

  const batches = Array.from({length:Math.ceil(ids.length/MAX_IDS)}, (_,i) => ids.slice(i*MAX_IDS,(i+1)*MAX_IDS));
  // Probe with one batch: rollback/missing migration must not create a failed
  // RPC for every batch or retry timeouts through the former expensive route.
  const first = await readBatch(batches[0]);
  if (first.missing) {
    const [versions, lines] = await Promise.all([
      reader(ids, batch=>supabase.from('quote_versions').select(VERSION_FIELDS).in('id',batch)),
      reader(ids, batch=>supabase.from('quote_version_line_items').select(LINE_FIELDS).in('quote_version_id',batch)),
    ]);
    return { versions, lines };
  }
  const pages = [first, ...await Promise.all(batches.slice(1).map(readBatch))];
  const rank = new Map(ids.map((id,i)=>[id,i]));
  const versions = pages.flatMap(page=>page.versions);
  const lines = pages.flatMap(page=>page.lines);
  versions.sort((a,b)=>(rank.get(a.id)??0)-(rank.get(b.id)??0));
  // The old GET reads had no ORDER BY. Use persisted business line order,
  // then id tie-breaker, in caller-supplied version order across all pages.
  lines.sort((a,b)=>(rank.get(a.quote_version_id)??0)-(rank.get(b.quote_version_id)??0) ||
    (a.sort_order??0)-(b.sort_order??0) || a.id.localeCompare(b.id));
  const issue = pages.find(page=>page.error)?.error ?? null;
  return {
    versions: {data:versions, error:issue},
    lines: {data:lines.map(({sort_order:_sortOrder,...line})=>line),error:issue},
  };
}
