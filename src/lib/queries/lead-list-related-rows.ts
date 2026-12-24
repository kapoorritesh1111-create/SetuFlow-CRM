import type { createClient } from '@/lib/supabase/server';
import type { PostgrestError } from '@supabase/supabase-js';
import { createScopedIdBatchReader } from './scoped-id-batches';
import { readVisibleLeadRelatedPages } from './visible-lead-related-pages';

type CallerClient = Pick<Awaited<ReturnType<typeof createClient>>, 'from'>;
type RelatedRow = { id: string; lead_id: string; [key: string]: unknown };
type SparseLeadTable = 'lead_follow_ups' | 'lead_stage_history' | 'rfqs' | 'quotes' | 'lead_compliance_items';
const LARGE_COHORT_MIN = 256;
const PAGE_SIZE = 500;

/**
 * Large lead lists need a small number of sparse child-table scans, not one
 * SQL request for every 64 parent IDs. All queries still run with the caller's
 * JWT. The large path additionally joins the RLS-protected parent and filters
 * every result against the exact lead cohort loaded above. No elevated client.
 */
export function createLeadListRelatedReader(
  supabase: CallerClient,
  organizationId: string,
  authorizedLeadIds: readonly string[],
  readBatches: ReturnType<typeof createScopedIdBatchReader>,
) {
  const ids = [...new Set(authorizedLeadIds.filter(Boolean))];
  return async (table: SparseLeadTable, columns: string, newestBy: string) => {
    // Compliance items have no direct organization column; the FK and RLS
    // parent supply tenant scope in the large path.
    const hasOrganization = table !== 'lead_compliance_items';
    if (ids.length < LARGE_COHORT_MIN) {
      return readBatches<RelatedRow, PostgrestError>(ids, batch => {
        const query = supabase.from(table).select(columns);
        if (hasOrganization) query.eq('organization_id', organizationId);
        return query.in('lead_id', batch).order(newestBy, { ascending: false }) as unknown as PromiseLike<{data: RelatedRow[] | null; error: PostgrestError | null}>;
      }, newestBy);
    }
    const result = await readVisibleLeadRelatedPages<RelatedRow, PostgrestError>(
      ids, (after, size) => readBatches.run(() => {
        const query = supabase.from(table)
          .select(`${columns},parent:leads!${table}_lead_id_fkey!inner(id)`)
          .eq('parent.organization_id', organizationId)
          .order('id', { ascending: true })
          .limit(size);
        if (hasOrganization) query.eq('organization_id', organizationId);
        if (after) query.gt('id', after);
        return query as unknown as PromiseLike<{data: RelatedRow[] | null; error: PostgrestError | null}>;
      }), PAGE_SIZE,
    );
    // Preserve the prior newest-first ordering before per-lead limits, and
    // do not expose the embedded parent field in the lead payload.
    const stamp = (row: RelatedRow) => {
      const time = Date.parse(String(row[newestBy] ?? ''));
      return Number.isFinite(time) ? time : -Infinity;
    };
    const data = result.data.map(({ parent: _parent, ...row }) => row);
    data.sort((a,b) => stamp(b) - stamp(a));
    return { data, error: result.error };
  };
}
