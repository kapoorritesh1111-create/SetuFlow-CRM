'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { STARK_PACKMATE_ID } from '@/lib/quotes/stark-label-gst';
import { createClient } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/service-role';
import { requireWorkspace } from '@/lib/workspace/auth';
import { canShareStarkCustomerQuote } from '@/lib/workspace/permissions';
import { requestDiscountCard } from '@/features/setu-chat/discount-approval.server';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const fingerprintPattern = /^[a-f0-9]{64}$/;
const reviewStatuses = ['not_required', 'required', 'pending', 'approved', 'rejected', 'blocked'] as const;
type ReviewStatus = typeof reviewStatuses[number];

export type StarkNamedDiscountReview = {
  status: ReviewStatus;
  fingerprint: string | null;
  isApprover: boolean;
  isConfigured: boolean;
  terms: string;
};

async function memberContext() {
  const ws = await requireWorkspace();
  const member = ws.membership as (typeof ws.membership & {is_internal_support?: boolean});
  if (!ws.user || ws.organization?.id !== STARK_PACKMATE_ID || !member ||
      member.user_id !== ws.user.id || member.organization_id !== STARK_PACKMATE_ID ||
      member.is_active !== true || member.is_internal_support !== false) return null;
  return { ws, actor: ws.user.id };
}

async function reviewContext(quoteId: string, leadId: string) {
  if (!uuid.test(quoteId) || !uuid.test(leadId)) return null;
  const actorContext = await memberContext();
  if (!actorContext) return null;
  const client = await createClient();
  const [q, l] = await Promise.all([
    client.from('quotes').select('id').eq('organization_id', STARK_PACKMATE_ID)
      .eq('id',quoteId).eq('lead_id',leadId).maybeSingle(),
    client.from('leads').select('id').eq('organization_id',STARK_PACKMATE_ID).eq('id',leadId).maybeSingle(),
  ]);
  const admin = createServiceRoleClient();
  if (q.error || l.error || !q.data || !l.data || !admin) return null;
  return { ...actorContext, admin };
}

async function callReview(
  ctx: NonNullable<Awaited<ReturnType<typeof reviewContext>>>,
  quoteId: string, leadId: string, command: 'status'|'request'|'approve'|'reject', fingerprint: string|null,
): Promise<StarkNamedDiscountReview|null> {
  const {data,error}=await (ctx.admin as any).rpc('app_stark_quote_discount_review',{
    p_org:STARK_PACKMATE_ID,p_quote:quoteId,p_lead:leadId,p_actor:ctx.actor,
    p_command:command,p_expected_fingerprint:fingerprint,
  });
  const row = Array.isArray(data) ? data[0] : null;
  if (error || !row || !reviewStatuses.includes(row.review_status)) return null;
  return {status:row.review_status,fingerprint:fingerprintPattern.test(row.fingerprint ?? '')?row.fingerprint:null,
    isApprover:row.is_approver===true,isConfigured:row.is_configured===true,
    terms:typeof row.commercial_terms==='string'?row.commercial_terms:''};
}

export async function getStarkNamedDiscountReview(quoteId:string,leadId:string) {
  const ctx = await reviewContext(quoteId,leadId);
  return ctx ? callReview(ctx,quoteId,leadId,'status',null) : null;
}

export async function submitStarkNamedDiscountReview(form: FormData) {
  const quoteId = String(form.get('quote_id') ?? ''), leadId = String(form.get('lead_id') ?? '');
  const fingerprint = String(form.get('expected_fingerprint') ?? '');
  const command = String(form.get('discount_command') ?? '');
  if (!uuid.test(quoteId) || !uuid.test(leadId)) redirect('/quotes');
  const path = `/leads/${leadId}/quote`;
  const params = new URLSearchParams({quoteId,step:'5'});
  if (command==='request-chat') {
    const card = await requestDiscountCard(quoteId,leadId,fingerprint).catch(() => null);
    if (card) {
      revalidatePath(path);
      revalidatePath('/quotes/stark-discount-approvals');
      params.set('chatApproval',card.id);
      redirect(`${path}?${params}`);
    }
    params.set('quoteActionError','Chat request not sent. Refresh and check your access and the saved prices and terms.');
    redirect(`${path}?${params}`);
  }
  const ctx = await reviewContext(quoteId,leadId);
  let changed = false;
  if (ctx && fingerprintPattern.test(fingerprint) && (command==='request'||command==='approve'||command==='reject')) {
    if (command!=='request' || canShareStarkCustomerQuote(STARK_PACKMATE_ID,ctx.ws.currentRoles)) {
      changed = Boolean(await callReview(ctx,quoteId,leadId,command,fingerprint));
    }
  }
  if (changed) {
    revalidatePath(path);
    revalidatePath('/quotes/stark-discount-approvals');
  } else {
    params.set('quoteActionError','Approval action not saved. Refresh the quote and check your access, prices and terms.');
  }
  redirect(`${path}?${params}`);
}

export async function getStarkDiscountInbox() {
  const ctx = await memberContext();
  const admin = createServiceRoleClient();
  if (!ctx || !admin) return null;
  const a = admin as any;
  const {data:assignment,error:assignmentError}=await a.from('stark_quote_discount_approvers')
    .select('user_id').eq('organization_id',STARK_PACKMATE_ID).maybeSingle();
  if (assignmentError || assignment?.user_id!==ctx.actor) return null;
  const {data,error}=await a.from('stark_quote_discount_decisions').select('id,quote_id,source_fingerprint,requested_at')
    .eq('organization_id',STARK_PACKMATE_ID).eq('status','pending').order('requested_at',{ascending:false}).limit(50);
  if (error) return null;
  const ids = [...new Set<string>((data ?? []).map((r:any)=>r.quote_id))];
  if (!ids.length) return [];
  const client=await createClient();
  const {data:quotes,error:quoteError}=await (client as any).from('quotes').select('id,lead_id,quote_number')
    .eq('organization_id',STARK_PACKMATE_ID).in('id',ids);
  if (quoteError) return null;
  // RLS filters the source quote before we send even a reference to the UI.
  return ((quotes ?? []) as {id:string;lead_id:string|null;quote_number:string|null}[]).flatMap((quote) => {
    if (!quote.lead_id) return [];
    const request=(data ?? []).find((r:any)=>r.quote_id===quote.id);
    return [{quoteId:quote.id,leadId:quote.lead_id,quoteNumber:quote.quote_number||'Quote',requestedAt:String(request.requested_at)}];
  });
}
