import type { PostgrestError } from '@supabase/supabase-js';
import type { createClient } from '@/lib/supabase/server';
import { createScopedIdBatchReader } from './scoped-id-batches';
import { readVisibleLeadRelatedPages } from './visible-lead-related-pages';

type LeadMarketResultRow = { id: string; lead_id: string; market_id: string; parent: { id: string } };
type CallerClient = Pick<Awaited<ReturnType<typeof createClient>>, 'from'>;
const ID_BATCH_SIZE = 48;
const MAX_SCOPED_IDS = 2 * ID_BATCH_SIZE;

/** Read market links through the authenticated client and retain only already-visible leads. */
export async function readLeadMarketRows(
  supabase: CallerClient,
  organizationId: string,
  authorizedLeadIds: readonly string[],
) {
  const ids = [...new Set(authorizedLeadIds.filter(Boolean))];
  const readPage = (pageIds: readonly string[] | null, after: string | null, size: number) => {
    const query = supabase.from('lead_markets')
      .select('id,lead_id,market_id,parent:leads!lead_markets_lead_id_fkey!inner(id)')
      .eq('organization_id', organizationId)
      .eq('parent.organization_id', organizationId)
      .order('id', { ascending: true })
      .limit(size);
    if (pageIds) query.in('lead_id', pageIds);
    return after ? query.gt('id', after) : query;
  };
  const readAuthorizedPages = (pageIds: readonly string[], scoped: boolean, pageSize: number) =>
    readVisibleLeadRelatedPages<LeadMarketResultRow, PostgrestError>(
      pageIds, (after, size) => readPage(scoped ? pageIds : null, after, size), pageSize,
    );

  // Small cohorts use the composite tenant/lead index. Preserve the former
  // broad authenticated cursor path for large owner cohorts to avoid one
  // REST call per tiny ID batch. Both paths enforce the existing parent RLS
  // join and the final caller-authorized lead ID intersection.
  if (ids.length > MAX_SCOPED_IDS) return readAuthorizedPages(ids, false, 256);

  const readBatches = createScopedIdBatchReader(ID_BATCH_SIZE, 2);
  const result = await readBatches(ids, batch => readAuthorizedPages(batch, true, 128));
  result.data.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return result;
}
