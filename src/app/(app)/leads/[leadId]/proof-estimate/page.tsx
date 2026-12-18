import Link from 'next/link';
import { notFound } from 'next/navigation';
import { STARK_PACKMATE_ID } from '@/lib/quotes/stark-label-gst';
import { isStarkProofEstimatePreview, STARK_PROOF_ESTIMATE_ROLES } from '@/lib/quotes/stark-proof-estimate';
import { createClient } from '@/lib/supabase/server';
import { getWorkspaceAccess } from '@/lib/workspace/auth';
import { hasCanonicalWorkspaceRole } from '@/lib/workspace/roles';
import StarkProofEstimateEditor from '@/features/packaging/components/stark-proof-estimate-editor';

export default async function StarkProofEstimatePage({ params }: { params: { leadId: string } }) {
  if (!isStarkProofEstimatePreview()) notFound();
  const workspace = await getWorkspaceAccess();
  if (workspace.organization?.id !== STARK_PACKMATE_ID || !workspace.membership?.is_active ||
      !hasCanonicalWorkspaceRole(workspace.currentRoles, STARK_PROOF_ESTIMATE_ROLES)) notFound();
  const db = await createClient();
  const { data: leadData } = await db.from('leads').select('id, company_name, lead_type')
    .eq('organization_id', STARK_PACKMATE_ID).eq('id', params.leadId).maybeSingle();
  const lead = leadData as { id: string; company_name: string | null; lead_type: string | null } | null;
  if (!lead?.company_name?.trim() || String(lead.lead_type ?? '').toLowerCase() === 'supplier') notFound();

  return <main className="mx-auto max-w-5xl space-y-4 pb-12">
    <Link href={`/leads/${lead.id}`} className="text-sm font-semibold text-brand-700">← Back to lead</Link>
    <header className="rounded-panel border border-line bg-surface-1 p-5">
      <h1 className="text-2xl font-bold text-content-primary">Proofing &amp; Mock-up Estimate</h1>
      <p className="mt-2 text-sm text-content-muted">{lead.company_name} · INR · Draft only</p>
      <p className="mt-2 text-sm text-content-muted">Use the confirmed job rates. Sample counts and billed quantities can differ. Saving a draft won’t send it or open a manufacturing order.</p>
    </header>
    <StarkProofEstimateEditor leadId={lead.id} />
  </main>;
}
