import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { STARK_PACKMATE_ID } from './stark-label-gst';
import { normalizeIndianHsn } from './stark-item-identity';

export function starkHsnReviewTable() {
  return (createAdminSupabaseClient() as any)?.from('stark_packaging_hsn_reviews');
}

export async function readStarkHsnReviews(keys: string[], storage = starkHsnReviewTable()) {
  const unique = [...new Set(keys)];
  if (!unique.length) return { codes:new Map<string,string>(), available:true };
  if (!storage) return { codes:new Map<string,string>(), available:false };
  const {data,error} = await storage.select('identity_key,hsn_code')
    .eq('organization_id',STARK_PACKMATE_ID).in('identity_key',unique);
  const codes = new Map<string,string>();
  for (const row of data ?? []) {
    const hsn = normalizeIndianHsn(row.hsn_code);
    if (hsn) codes.set(row.identity_key, hsn);
  }
  return { codes, available:!error };
}
