'use server';

import { revalidatePath } from 'next/cache';
import { STARK_PACKMATE_ID } from '@/lib/quotes/stark-label-gst';
import { STARK_PROOF_ESTIMATE_ITEMS, STARK_PROOF_ESTIMATE_ROLES, isStarkProofEstimatePreview, starkProofEstimateInput } from '@/lib/quotes/stark-proof-estimate';
import { createClient } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/service-role';
import { enforceTrialAction } from '@/lib/trial/enforcement';
import { getWorkspaceAccess } from '@/lib/workspace/auth';
import { hasCanonicalWorkspaceRole } from '@/lib/workspace/roles';

export async function saveStarkProofEstimateDraft(raw: unknown): Promise<{ quoteId?: string; error?: string }> {
  if (!isStarkProofEstimatePreview()) return { error: 'Proofing estimates are not enabled on this build.' };
  const workspace = await getWorkspaceAccess();
  if (workspace.organization?.id !== STARK_PACKMATE_ID || !workspace.membership?.is_active ||
      !workspace.user?.id || workspace.membership.user_id !== workspace.user.id ||
      !hasCanonicalWorkspaceRole(workspace.currentRoles, STARK_PROOF_ESTIMATE_ROLES)) {
    return { error: 'You need an active Stark sales or owner role to create this estimate.' };
  }

  const parsed = starkProofEstimateInput.safeParse(raw);
  if (!parsed.success) return { error: 'Check the estimate fields, quantities, confirmed rates and GST for each line.' };
  const input = parsed.data;
  const user = await createClient();
  const { data: leadData } = await user.from('leads').select('id,company_name,lead_type')
    .eq('organization_id', STARK_PACKMATE_ID).eq('id', input.leadId).maybeSingle();
  const lead = leadData as { id: string; company_name: string | null; lead_type: string | null } | null;
  if (!lead?.id || !lead.company_name?.trim() || String(lead.lead_type ?? '').toLowerCase() === 'supplier') {
    return { error: 'Choose an accessible customer lead with a company name.' };
  }
  const trial = await enforceTrialAction({ organizationId: STARK_PACKMATE_ID, action: 'create_quote', client: user });
  if (!trial.allowed) return { error: trial.reason ?? 'Quote creation is unavailable on this workspace.' };

  const db = createServiceRoleClient();
  if (!db) return { error: 'Estimate save is unavailable on this Preview.' };
  const rows = input.rows.map((row) => ({
    ...row,
    product: STARK_PROOF_ESTIMATE_ITEMS[row.kind].label,
    unit: STARK_PROOF_ESTIMATE_ITEMS[row.kind].unit,
  }));
  const payload = { ...input, rows };
  const { data, error } = await db.rpc('app_s52_stark_create_proof_draft_tx', {
    p_organization_id: STARK_PACKMATE_ID, p_lead_id: input.leadId, p_actor: workspace.user.id,
    p_request_id: input.requestKey, p_payload: payload,
  });
  if (error || typeof data !== 'string') {
    return { error: 'The estimate could not be saved. No new request is needed; check the details and retry.' };
  }

  revalidatePath('/quotes');
  revalidatePath('/leads/' + input.leadId);
  revalidatePath('/leads/' + input.leadId + '/quote');
  return { quoteId: data };
}
