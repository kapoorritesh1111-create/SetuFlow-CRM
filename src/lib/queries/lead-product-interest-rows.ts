import type { createClient } from '@/lib/supabase/server';
import { createScopedIdBatchReader } from './scoped-id-batches';
import { readVisibleLeadRelatedPages } from './visible-lead-related-pages';

type CallerClient = Pick<Awaited<ReturnType<typeof createClient>>, 'from'>;

const INTEREST_PAGE_SIZE = 128;

/** Use the lead IDs returned by the caller's authenticated leads query, never IDs from the URL. */
export function readLeadProductInterestRows(
  supabase: CallerClient,
  organizationId: string,
  authorizedLeadIds: readonly string[],
  includeServiceFamilies: boolean,
) {
  const ids = [...new Set(authorizedLeadIds.filter(Boolean))];
  const readPage = (pageIds: readonly string[] | null, after: string | null, size: number) => {
    const query = supabase.from('lead_product_interests')
      .select(includeServiceFamilies
        ? 'id,lead_id,product_id,interest_type,family_id:source_context->>family_id,pouch_type:source_context->>pouch_type,packaging_type:source_context->>packaging_type,parent:leads!lead_product_interests_lead_id_fkey!inner(id)'
        : 'id,lead_id,product_id,parent:leads!lead_product_interests_lead_id_fkey!inner(id)')
      .eq('organization_id', organizationId)
      .eq('parent.organization_id', organizationId)
      .order('id', { ascending: true })
      .limit(size);
    if (pageIds) query.in('lead_id', pageIds);
    return after ? query.gt('id', after) : query;
  };
  // As with market links, large owner cohorts use the RLS-protected parent
  // cursor and exact intersection rather than many serial waves of tiny GETs.
  if (ids.length > 96) return readVisibleLeadRelatedPages(ids, (after, size) => readPage(null, after, size), 256);
  const readBatches = createScopedIdBatchReader(48, 2);
  return readBatches(ids, batch => readVisibleLeadRelatedPages(batch, (after, size) => readPage(batch, after, size), INTEREST_PAGE_SIZE));
}
