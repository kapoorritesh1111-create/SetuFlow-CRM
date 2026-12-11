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
  // Bound each statement by (organization_id, lead_id) before evaluating the
  // child and parent RLS policies. Keep fan-out low while other lead queries run.
  const readBatches = createScopedIdBatchReader(48, 2);
  return readBatches(authorizedLeadIds, ids =>
    readVisibleLeadRelatedPages(ids, (after, size) => {
      const query = supabase.from('lead_product_interests')
        .select(includeServiceFamilies
          ? 'id,lead_id,product_id,interest_type,family_id:source_context->>family_id,pouch_type:source_context->>pouch_type,packaging_type:source_context->>packaging_type,parent:leads!lead_product_interests_lead_id_fkey!inner(id)'
          : 'id,lead_id,product_id,parent:leads!lead_product_interests_lead_id_fkey!inner(id)')
        .eq('organization_id', organizationId)
        .eq('parent.organization_id', organizationId)
        .in('lead_id', ids)
        .order('id', { ascending: true })
        .limit(size);
      return after ? query.gt('id', after) : query;
    }, INTEREST_PAGE_SIZE),
  );
}
