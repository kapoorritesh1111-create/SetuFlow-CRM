import type { createClient } from '@/lib/supabase/server';
import { readVisibleLeadRelatedPages } from './visible-lead-related-pages';

type CallerClient = Pick<Awaited<ReturnType<typeof createClient>>, 'from'>;

/** Read market links through the authenticated client and retain only already-visible leads. */
export function readLeadMarketRows(
  supabase: CallerClient,
  organizationId: string,
  authorizedLeadIds: readonly string[],
) {
  return readVisibleLeadRelatedPages(authorizedLeadIds, (after, size) => {
    const query = supabase.from('lead_markets')
      .select('id,lead_id,market_id,parent:leads!lead_markets_lead_id_fkey!inner(id)')
      .eq('organization_id', organizationId)
      .eq('parent.organization_id', organizationId)
      .order('id', { ascending: true })
      .limit(size);
    return after ? query.gt('id', after) : query;
  });
}
