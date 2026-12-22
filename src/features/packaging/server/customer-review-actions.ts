'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { canShareStarkCustomerQuote } from '@/lib/workspace/permissions';
import { STARK_PACKMATE_ID } from '@/lib/quotes/stark-label-gst';
import { issueStarkQuoteCustomerPackage } from '@/lib/quotes/stark-quote-package.server';
import { recordStarkIssuedQuoteEmail } from '@/lib/quotes/stark-quote-issuance';
import { requireWorkspace } from '@/lib/workspace/auth';
import { isPackagingOrganization } from '@/lib/verticals/capability';

const RESEND_API = 'https://api.resend.com/emails';

type ShareError = { ok: false; error: string };
type ShareResult = ShareError | { ok: true; reviewUrl: string; pdfUrl?: string; sentAt?: string; testOnly?: boolean };
type PackageEmailResult = ShareError | { ok: true; email: string; reviewUrl: string; sentAt: string; warning?: string | null };
type ProviderResult = ShareError | { ok: true; id: string | null };

function escapeHtml(value: unknown) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function appOrigin() {
  return String(process.env.NEXT_PUBLIC_APP_URL || 'https://setuflowcrm.com').replace(/\/$/, '');
}

function fromAddress() {
  return String(process.env.RESEND_FROM_EMAIL || process.env.SETU_NOTIFICATION_FROM_EMAIL || '').trim();
}

async function sendEmail(
  to: string, subject: string, html: string, attachment?: { filename: string; bytes: Uint8Array },
): Promise<ProviderResult> {
  const apiKey = String(process.env.RESEND_API_KEY || '').trim();
  const from = fromAddress();
  if (!apiKey || !from) return { ok: false, error: 'Customer email delivery is not configured.' };
  const response = await fetch(RESEND_API, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from, to: [to], subject, html,
      ...(attachment ? { attachments: [{
        filename: attachment.filename,
        content: Buffer.from(attachment.bytes).toString('base64'),
        content_type: 'application/pdf',
      }] } : {}),
    }),
    signal: AbortSignal.timeout(15000),
  });
  const payload = await response.json().catch(() => ({})) as any;
  if (!response.ok) return { ok: false, error: payload?.message || payload?.error || `Email provider returned ${response.status}.` };
  return { ok: true, id: typeof payload?.id === 'string' ? payload.id : null };
}

async function context() {
  const workspace = await requireWorkspace();
  if (!workspace?.organization || !workspace?.user) throw new Error('Not authenticated.');
  const supabase = (await createClient()) as any;
  const organizationId = workspace.organization.id;
  if (!(await isPackagingOrganization(organizationId, supabase))) throw new Error('Packaging is not enabled for this workspace.');
  return { workspace, supabase, organizationId, userId: workspace.user.id };
}

const STARK_TEST_PREFIX = /^TEST(?:[^a-z0-9]|$)/i;
const emailPattern = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

function isStarkCommercialPreview() {
  return process.env.VERCEL_ENV
    ? process.env.VERCEL_ENV !== 'production'
    : process.env.NODE_ENV !== 'production';
}

function starkTestRecipients() {
  return new Set(String(process.env.STARK_QUOTE_PREVIEW_EMAIL_ALLOWLIST ?? '')
    .split(/[\s,;]+/).map((email) => email.trim().toLowerCase()).filter(Boolean));
}

function quoteEmailFilename(quoteNumber: unknown) {
  const safe = String(quoteNumber ?? '').trim().replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '').slice(0, 90);
  return `Stark-Packmate-${safe || 'Quotation'}.pdf`;
}

// Only the existing protected Sprint 52 deployment admits active platform
// support as a test sender. This does not grant a role or change lead routing.
function isSprint52SupportQuoteTest() {
  return process.env.VERCEL_ENV === 'preview' &&
    process.env.VERCEL_GIT_COMMIT_REF === 'feature/s52-packaging-business-intelligence';
}

async function requireStarkQuoteSendAccess(workspace: Awaited<ReturnType<typeof context>>['workspace']) {
  if (workspace.organization?.id !== STARK_PACKMATE_ID || !workspace.user?.id
    || workspace.membership?.organization_id !== workspace.organization.id
    || workspace.membership?.user_id !== workspace.user.id
    || workspace.membership?.is_active !== true) {
    throw new Error('Your role cannot share Stark Packmate commercial quotes.');
  }
  const canShare = canShareStarkCustomerQuote(workspace.organization.id, workspace.currentRoles);
  // Outside the pilot, retain the existing early denial for other roles.
  const supportTest = isSprint52SupportQuoteTest();
  if (!canShare && !supportTest) throw new Error('Your role cannot share Stark Packmate commercial quotes.');
  const admin = createAdminSupabaseClient();
  if (!admin) throw new Error('Quote membership could not be verified.');
  const { data: support, error } = await (admin as any).from('platform_support_users').select('user_id')
    .eq('user_id', workspace.user.id).eq('is_active', true).maybeSingle();
  if (error) throw new Error('Quote membership could not be verified.');
  if (support) {
    if (supportTest) return; // Existing TEST-only record and mailbox checks run before issuing.
    throw new Error('Platform Support cannot share Stark Packmate commercial quotes outside the Sprint 52 test preview.');
  }
  if (!canShare) throw new Error('Your role cannot share Stark Packmate commercial quotes.');
}

function requireTestStarkPackage(quoteNumber: unknown, companyName: unknown) {
  if (isStarkCommercialPreview() && ![quoteNumber, companyName]
    .some((value) => STARK_TEST_PREFIX.test(String(value ?? '').trim()))) {
    throw new Error('Only TEST-prefixed quotes or test companies can be shared from this preview.');
  }
}

async function sendStarkQuoteEmail(
  {workspace, supabase, organizationId, userId}: Awaited<ReturnType<typeof context>>,
  quote: { id: string; quote_number?: string | null },
  lead: { id: string; company_name?: string | null; contact_name?: string | null; email?: string | null; phone?: string | null; whatsapp_number?: string | null },
  email: string,
): Promise<PackageEmailResult> {
  requireTestStarkPackage(quote.quote_number, lead.company_name);
  if (!emailPattern.test(email)) return { ok: false, error: 'The lead does not have a valid customer email address.' };
  if (isStarkCommercialPreview() && !starkTestRecipients().has(email)) {
    return { ok: false, error: 'Preview email is restricted to configured internal test recipients.' };
  }
  if (!fromAddress() || !String(process.env.RESEND_API_KEY ?? '').trim()) {
    return { ok: false, error: 'Customer email delivery is not configured.' };
  }
  const admin = createAdminSupabaseClient();
  const issued = await issueStarkQuoteCustomerPackage({
    admin, organizationId, quoteId: quote.id, leadId: lead.id, actorId: userId, buyer: lead,
  });
  const testPrefix = isStarkCommercialPreview() ? 'TEST: ' : '';
  const subject = `${testPrefix}Stark Packmate quote ${quote.quote_number ?? ''} | review package`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:660px;margin:auto;color:#0f172a">
    <h2>${testPrefix}Your Stark Packmate quotation is ready</h2>
    <p>Hello ${escapeHtml(lead.contact_name || lead.company_name || 'there')},</p>
    <p>Your quotation and the applicable Stark Packmate Terms &amp; Conditions are attached as one PDF. You can open the same quotation and record your response using the secure link below.</p>
    <p><a href="${escapeHtml(issued.reviewUrl)}" style="display:inline-block;padding:12px 18px;background:#0f766e;color:white;text-decoration:none">Review your quotation</a></p>
    <p>Artwork approval, if applicable, uses a separate Design Collaboration link.</p>
  </div>`;
  let sent;
  try {
    sent = await sendEmail(email, subject, html, { filename: quoteEmailFilename(quote.quote_number), bytes: issued.bytes });
  } catch {
    return { ok: false, error: 'Email delivery could not be confirmed. Check the provider before sending this quotation again.' };
  }
  if (!sent.ok) return sent;

  const now = new Date().toISOString();
  const providerId = typeof sent.id === 'string' && sent.id.trim() ? sent.id : null;
  // A provider response is distinct from the commercial customer decision. Never
  // replace quote metadata or write a legacy token pointing at current draft data.
  const audit = await Promise.allSettled([
    providerId
      ? recordStarkIssuedQuoteEmail(admin, { quoteId: quote.id, issuanceId: issued.issuanceId, actorId: userId, recipient: email, providerId })
      : Promise.reject(new Error('Email provider did not return a receipt.')),
    (async () => {
      const { error } = await supabase.from('communications').insert({
        organization_id: organizationId, lead_id: lead.id, related_entity: 'quote', related_id: quote.id,
        communication_type: 'quote_message', direction: 'outbound', channel: 'email', subject,
        body: 'Version-pinned commercial quotation and approved terms emailed as a PDF.',
        summary: 'Commercial quote review package sent.', draft_source: 'system', status: 'sent',
        sent_at: now, created_by: userId, provider_payload: providerId ? { provider_id: providerId } : {},
        metadata: { package_type: 'stark_issued_quote', issuance_id: issued.issuanceId, quote_version_id: issued.quoteVersionId },
      });
      if (error) throw new Error('Email timeline was not updated.');
    })(),
  ]);
  revalidatePath(`/leads/${lead.id}/quote`);
  const warning = audit.some((result) => result.status === 'rejected')
    ? 'The email provider accepted the message, but its activity record could not be fully confirmed. Do not resend solely for this warning.'
    : null;
  return { ok: true, email, reviewUrl: issued.reviewUrl, sentAt: now, warning };
}

export async function preparePackagingQuoteCustomerShare(input: { leadId: string; quoteId: string }): Promise<ShareResult> {
  try{
    const {workspace,supabase,organizationId,userId}=await context();
    const {data:quote,error:quoteError}=await supabase.from('quotes')
      .select('id,quote_number,status,current_version_id,approval_required,industry_metadata')
      .eq('organization_id',organizationId).eq('lead_id',input.leadId).eq('id',input.quoteId).maybeSingle();
    if(quoteError) throw new Error(quoteError.message);
    if(!quote?.id||!quote.current_version_id) return {ok:false,error:'Quote is not ready to share.'};
    const status=String(quote.status??'').toLowerCase();
    if(['accepted','rejected','expired','cancelled','declined'].includes(status)) return {ok:false,error:'This quote is closed and cannot be shared as a new customer decision.'};
    if(Boolean(quote.approval_required)) return {ok:false,error:'Pricing approval is required before this quote can be shared.'};

    if (organizationId === STARK_PACKMATE_ID) {
      await requireStarkQuoteSendAccess(workspace);
      if (quote.industry_metadata?.customer_review_token) {
        return { ok: false, error: 'This quote already has a legacy customer link. Create and price a revision to share the new PDF.' };
      }
      // Always verify lead visibility with the caller's session before issuing
      // with the admin client. Field Sales lead assignment remains enforced by RLS.
      const { data: lead, error: leadError } = await supabase.from('leads').select('company_name,contact_name,email,phone,whatsapp_number')
        .eq('organization_id', organizationId).eq('id', input.leadId).maybeSingle();
      if (leadError || !lead) return { ok: false, error: 'Quote lead is not available.' };
      requireTestStarkPackage(quote.quote_number, lead.company_name);
      const issued = await issueStarkQuoteCustomerPackage({
        admin: createAdminSupabaseClient(), organizationId, quoteId: quote.id, leadId: input.leadId, actorId: userId, buyer: lead,
      });
      // Issuance does not mark the quote or a timeline communication as sent.
      return {
        ok: true, reviewUrl: issued.reviewUrl, testOnly: isStarkCommercialPreview(),
        pdfUrl: `/api/quotes/${encodeURIComponent(quote.id)}/pdf?issuance=${encodeURIComponent(issued.issuanceId)}&download=1`,
      };
    }

    const {data:versionLines,error:lineError}=await supabase.from('quote_version_line_items')
      .select('id,final_unit_price,moq,is_overridden,calculation_meta')
      .eq('quote_version_id',quote.current_version_id);
    if(lineError) throw new Error(lineError.message);
    const priced=(versionLines??[]).filter((line:any)=>Number(line.final_unit_price??0)>0&&Number(line.moq??0)>0);
    if(!priced.length) return {ok:false,error:'Add at least one priced quote item before sharing.'};
    // Check the actual saved commercial lines. Legacy unselected lead requirements
    // are not quote items; every selected customer item must have approved pricing.
    const {data:commercialLines,error:commercialError}=await supabase.from('quote_line_items')
      .select('id,quantity,unit_price,input_snapshot_json').eq('quote_id',quote.id);
    if(commercialError) throw new Error('Unable to verify quotation lines: '+commercialError.message);
    const selectedLines=(commercialLines??[]).filter((line:any)=>
      !(line.input_snapshot_json?.source==='lead_requirement'&&Number(line.unit_price??0)<=0));
    if(!selectedLines.length) return {ok:false,error:'Add a priced product before sharing the quote.'};
    if(selectedLines.some((line:any)=>Number(line.unit_price??0)<=0||Number(line.quantity??0)<=0))
      return {ok:false,error:'An included quote line is unpriced. Price or remove every selected item before sharing.'};

    if((versionLines??[]).some((line:any)=>line?.calculation_meta?.approval_required===true)) return {ok:false,error:'Pricing approval is required before this quote can be shared.'};

    // Preparing or manually sharing the customer review link does not lock the quote.
    // The active version remains editable while Sales and the customer are reviewing it.
    // The version is finalized as sent only when the customer approves it.


    const existingMeta=quote.industry_metadata??{};
    const token=String(existingMeta.customer_review_token||'').trim()||`${crypto.randomUUID().replace(/-/g,'')}${crypto.randomUUID().replace(/-/g,'')}`;
    const now=new Date().toISOString();
    const reviewUrl=`${appOrigin()}/public/quote-review/${token}`;
    const nextMeta={...existingMeta,customer_review_token:token,customer_review_shared_at:now,customer_review_shared_by:userId};
    const {error:updateError}=await supabase.from('quotes').update({industry_metadata:nextMeta}).eq('id',quote.id).eq('organization_id',organizationId);
    if(updateError) throw new Error(updateError.message);

    await supabase.from('communications').insert({
      organization_id:organizationId,
      lead_id:input.leadId,
      related_entity:'quote',
      related_id:quote.id,
      communication_type:'quote_message',
      direction:'outbound',
      channel:'system',
      subject:`Quote ${quote.quote_number??''} customer link prepared`,
      body:`Customer quote link prepared: ${reviewUrl}`,
      summary:'Customer quote link prepared for manual sharing.',
      draft_source:'system',
      status:'sent',
      sent_at:now,
      created_by:userId,
      provider_payload:{},
      metadata:{customer_review_url:reviewUrl,package_type:'packaging_quote_review',delivery_mode:'manual_share'},
    });

    revalidatePath(`/leads/${input.leadId}/quote`);
    return {ok:true,reviewUrl,sentAt:now};
  }catch(error){
    return {ok:false,error:error instanceof Error?error.message:'Could not prepare customer quote link.'};
  }
}

export async function sendPackagingQuoteCustomerPackage(input: { leadId: string; quoteId: string }): Promise<PackageEmailResult> {
  try {
    const quoteContext = await context();
    const { workspace, supabase, organizationId, userId } = quoteContext;
    if (organizationId === STARK_PACKMATE_ID) await requireStarkQuoteSendAccess(workspace);
    const { data: quote, error: quoteError } = await supabase
      .from('quotes')
      .select('id,quote_number,status,industry_metadata')
      .eq('organization_id', organizationId)
      .eq('lead_id', input.leadId)
      .eq('id', input.quoteId)
      .maybeSingle();
    if (quoteError) throw new Error(quoteError.message);
    if (!quote?.id) return { ok: false, error: 'Quote was not found.' };
    if (organizationId === STARK_PACKMATE_ID && quote.industry_metadata?.customer_review_token) {
      return { ok: false, error: 'This quote already has a legacy customer link. Create and price a revision to share the new PDF.' };
    }
    const {data:shareLines,error:shareLinesError}=await supabase.from('quote_line_items')
      .select('id,quantity,unit_price,input_snapshot_json').eq('quote_id',quote.id);
    if(shareLinesError) throw new Error('Unable to verify quote lines: '+shareLinesError.message);
    const selectedShareLines=(shareLines??[]).filter((line:any)=>
      !(line.input_snapshot_json?.source==='lead_requirement'&&Number(line.unit_price??0)<=0));
    if(!selectedShareLines.length||selectedShareLines.some((line:any)=>Number(line.quantity??0)<=0||Number(line.unit_price??0)<=0))
      return {ok:false,error:'Price all selected quotation items before emailing the customer.'};


    const { data: lead, error: leadError } = await supabase
      .from('leads')
      .select('id,company_name,contact_name,email,phone,whatsapp_number')
      .eq('organization_id', organizationId)
      .eq('id', input.leadId)
      .maybeSingle();
    if (leadError) throw new Error(leadError.message);
    const email = String(lead?.email || '').trim().toLowerCase();
    if (!email) return { ok: false, error: 'The lead does not have a customer email address.' };
    if (organizationId === STARK_PACKMATE_ID) return await sendStarkQuoteEmail(quoteContext, quote, lead, email);

    const existingMeta = quote.industry_metadata ?? {};
    const token = String(existingMeta.customer_review_token || '').trim() || `${crypto.randomUUID().replace(/-/g, '')}${crypto.randomUUID().replace(/-/g, '')}`;
    const now = new Date().toISOString();
    const reviewUrl = `${appOrigin()}/public/quote-review/${token}`;
    const {data:quoteLines,error:quoteLinesError}=await supabase.from('quote_line_items')
      .select('id,packaging_family_id,unit_price,input_snapshot_json').eq('quote_id',quote.id);
    if(quoteLinesError) throw new Error('Unable to check customer brochure mappings: '+quoteLinesError.message);
    const familyIds=[...new Set((quoteLines??[]).filter((l:any)=>Number(l.unit_price??0)>0).map((l:any)=>String(l.packaging_family_id??'')).filter(Boolean))];
    const {data:brochureMappings,error:brochureMappingError}=familyIds.length
      ? await supabase.from('catalog_brochure_families').select('packaging_family_id,brochure_id').in('packaging_family_id',familyIds)
      : {data:[],error:null};
    if(brochureMappingError) throw new Error('Unable to check approved brochures: '+brochureMappingError.message);
    const brochureIds=[...new Set((brochureMappings??[]).map((m:any)=>String(m.brochure_id)))];
    const {data:brochures,error:brochureError}=brochureIds.length
      ? await supabase.from('catalog_brochures').select('id,name').eq('organization_id',organizationId).eq('is_active',true).in('id',brochureIds)
      : {data:[],error:null};
    if(brochureError) throw new Error('Unable to check approved brochures: '+brochureError.message);
    const activeIds=new Set((brochures??[]).map((b:any)=>String(b.id)));
    const matchingFamilies=new Set((brochureMappings??[]).filter((m:any)=>activeIds.has(String(m.brochure_id))).map((m:any)=>String(m.packaging_family_id)));
    const brochureLinks=(quoteLines??[]).filter((l:any)=>Number(l.unit_price??0)>0&&matchingFamilies.has(String(l.packaging_family_id)))
      .map((l:any)=>{
        const mapping=(brochureMappings??[]).find((m:any)=>String(m.packaging_family_id)===String(l.packaging_family_id)&&activeIds.has(String(m.brochure_id)));
        const brochure=(brochures??[]).find((b:any)=>String(b.id)===String(mapping?.brochure_id));
        return mapping&&brochure?`<li style="padding:4px 0"><a href="${appOrigin()}/public/quote-review/${token}/brochure/${encodeURIComponent(String(l.id))}" style="color:#0f766e;text-decoration:underline">${escapeHtml(String(brochure.name??'Product brochure').replace(/brocher|brochuer/gi,'Brochure'))}</a></li>`:'';
      }).filter(Boolean).join('');
    const brochureSection=brochureLinks?`<div style="margin-top:22px;padding:18px;background:#f0fdfa;border-radius:12px"><h3 style="margin:0 0 8px;color:#134e4a">Brochures for your quoted products</h3><ul style="margin:0;padding-left:22px">${brochureLinks}</ul></div>`:'';
    const subject = `Stark Packmate quote ${quote.quote_number ?? ''} — review package`;
    const html = `<div style="font-family:Arial,sans-serif;max-width:660px;margin:auto;color:#0f172a"><div style="padding:22px;border:1px solid #e2e8f0;border-radius:18px"><p style="font-size:12px;font-weight:800;letter-spacing:.12em;color:#0f766e;text-transform:uppercase;margin:0 0 8px">Stark Packmate</p><h2 style="margin:0 0 10px">Your packaging quote is ready</h2><p style="color:#475569">Hello ${escapeHtml(lead?.contact_name || lead?.company_name || 'there')},</p><p style="color:#475569">Thank you for considering Stark Packmate. Your tailored quotation is ready for review. Brochures for the products in your quotation are provided below when available. Please contact our team with any questions.</p>${brochureSection}<p style="margin:24px 0"><a href="${reviewUrl}" style="display:inline-block;padding:12px 18px;border-radius:10px;background:#0f766e;color:white;text-decoration:none;font-weight:800">Review Quote Package</a></p><p style="font-size:12px;color:#94a3b8">This secure link is for commercial quote review. Design collaboration uses a separate persistent link.</p></div></div>`;
    const sent = await sendEmail(email, subject, html);
    if (!sent.ok) return sent;

    const nextMeta = {
      ...existingMeta,
      customer_review_token: token,
      customer_review_sent_at: now,
      customer_review_sent_to: email,
      customer_review_sent_by: userId,
      customer_review_provider_id: sent.id,
    };
    const { error: updateError } = await supabase.from('quotes').update({ industry_metadata: nextMeta }).eq('id', quote.id).eq('organization_id', organizationId);
    if (updateError) throw new Error(updateError.message);

    await supabase.from('communications').insert({
      organization_id: organizationId,
      lead_id: input.leadId,
      related_entity: 'quote',
      related_id: quote.id,
      communication_type: 'quote_message',
      direction: 'outbound',
      channel: 'email',
      subject,
      body: `Customer quote package sent: ${reviewUrl}`,
      summary: 'Commercial quote review package sent.',
      draft_source: 'system',
      status: 'sent',
      sent_at: now,
      created_by: userId,
      provider_payload: sent.id ? { provider_id: sent.id } : {},
      metadata: { customer_review_url: reviewUrl, package_type: 'packaging_quote_review' },
    });

    revalidatePath(`/leads/${input.leadId}/quote`);
    return { ok: true, email, reviewUrl, sentAt: now };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not send customer quote package.' };
  }
}

async function designCollaborationContext(supabase: any, organizationId: string, quoteLineItemId: string) {
  const { data: line, error: lineError } = await supabase
    .from('quote_line_items')
    .select('id,quote_id,input_snapshot_json')
    .eq('id', quoteLineItemId)
    .maybeSingle();
  if (lineError) throw new Error(lineError.message);
  if (!line?.quote_id) return null;

  const { data: quote, error: quoteError } = await supabase
    .from('quotes')
    .select('id,lead_id,quote_number,status')
    .eq('id', line.quote_id)
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (quoteError) throw new Error(quoteError.message);
  if (!quote?.lead_id) return null;

  const { data: lead, error: leadError } = await supabase
    .from('leads')
    .select('company_name,contact_name,email')
    .eq('id', quote.lead_id)
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (leadError) throw new Error(leadError.message);

  const token = String(line.input_snapshot_json?.design_request?.customer_review_token || '').trim();
  return { line, quote, lead, token };
}

export async function sendPackagingDesignCollaborationEmail(input: { quoteLineItemId: string }) {
  try {
    const { supabase, organizationId, userId } = await context();
    const detail = await designCollaborationContext(supabase, organizationId, input.quoteLineItemId);
    if (!detail) return { ok: false, error: 'Design job was not found.' };
    if (!detail.token) return { ok: false, error: 'Start or update the Design request first so a Design Collaboration link can be created.' };

    const email = String(detail.lead?.email || '').trim().toLowerCase();
    if (!email) return { ok: false, error: 'The lead does not have a customer email address.' };

    const reviewUrl = `${appOrigin()}/public/design-review/${detail.token}`;
    const subject = `Stark Packmate design collaboration — ${detail.quote.quote_number ?? 'packaging job'}`;
    const html = `<div style="font-family:Arial,sans-serif;max-width:660px;margin:auto;color:#0f172a"><div style="padding:22px;border:1px solid #e2e8f0;border-radius:18px"><p style="font-size:12px;font-weight:800;letter-spacing:.12em;color:#6d28d9;text-transform:uppercase;margin:0 0 8px">Stark Packmate · Design Team</p><h2 style="margin:0 0 10px">Your design collaboration workspace is ready</h2><p style="color:#475569">Hello ${escapeHtml(detail.lead?.contact_name || detail.lead?.company_name || 'there')},</p><p style="color:#475569">Use this separate design link throughout the artwork process. You can see supplied artwork and design progress, review the latest proof, request changes, add comments and approve the final design. The same link stays active across revisions whether design starts before or after quote approval.</p><p style="margin:24px 0"><a href="${reviewUrl}" style="display:inline-block;padding:12px 18px;border-radius:10px;background:#6d28d9;color:white;text-decoration:none;font-weight:800">Open Design Collaboration</a></p><p style="font-size:12px;color:#94a3b8">Keep this link for the full design process. Your commercial quote review remains separate.</p></div></div>`;
    const sent = await sendEmail(email, subject, html);
    if (!sent.ok) return sent;

    const now = new Date().toISOString();
    await supabase.from('communications').insert({
      organization_id: organizationId,
      lead_id: detail.quote.lead_id,
      related_entity: 'quote',
      related_id: detail.quote.id,
      communication_type: 'quote_message',
      direction: 'outbound',
      channel: 'email',
      subject,
      body: `Design Collaboration link sent: ${reviewUrl}`,
      summary: 'Persistent Design Collaboration workspace sent to customer.',
      draft_source: 'system',
      status: 'sent',
      sent_at: now,
      created_by: userId,
      provider_payload: sent.id ? { provider_id: sent.id } : {},
      metadata: { quote_line_item_id: input.quoteLineItemId, review_url: reviewUrl, package_type: 'packaging_design_collaboration' },
    });

    return { ok: true, email, reviewUrl, sentAt: now };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not send the Design Collaboration link.' };
  }
}

export async function sendPackagingProofReviewEmail(input: { quoteLineItemId: string; proofId: string }) {
  try {
    const { supabase, organizationId, userId } = await context();
    const { data: proof, error: proofError } = await supabase
      .from('packaging_proofs')
      .select('id,quote_line_item_id,version,approval_token,status')
      .eq('organization_id', organizationId)
      .eq('id', input.proofId)
      .eq('quote_line_item_id', input.quoteLineItemId)
      .maybeSingle();
    if (proofError) throw new Error(proofError.message);
    if (!proof?.id) return { ok: false, error: 'Proof was not found.' };
    if (proof.status === 'approved') return { ok: false, error: 'This proof is already approved.' };

    const detail = await designCollaborationContext(supabase, organizationId, input.quoteLineItemId);
    if (!detail) return { ok: false, error: 'Quote is no longer available.' };
    const email = String(detail.lead?.email || '').trim().toLowerCase();
    if (!email) return { ok: false, error: 'The lead does not have a customer email address.' };

    const reviewUrl = detail.token
      ? `${appOrigin()}/public/design-review/${detail.token}`
      : `${appOrigin()}/public/proof-approval/${proof.approval_token}`;
    const subject = `Stark Packmate design proof v${proof.version} — review requested`;
    const html = `<div style="font-family:Arial,sans-serif;max-width:660px;margin:auto;color:#0f172a"><div style="padding:22px;border:1px solid #e2e8f0;border-radius:18px"><p style="font-size:12px;font-weight:800;letter-spacing:.12em;color:#6d28d9;text-transform:uppercase;margin:0 0 8px">Stark Packmate · Design Team</p><h2 style="margin:0 0 10px">A new design proof is ready</h2><p style="color:#475569">Hello ${escapeHtml(detail.lead?.contact_name || detail.lead?.company_name || 'there')},</p><p style="color:#475569">Proof v${proof.version} is ready in your Design Collaboration workspace. Review the current version, approve it or request changes with comments. Keep using the same design link for future revisions.</p><p style="margin:24px 0"><a href="${reviewUrl}" style="display:inline-block;padding:12px 18px;border-radius:10px;background:#6d28d9;color:white;text-decoration:none;font-weight:800">Open Design Collaboration</a></p><p style="font-size:12px;color:#94a3b8">No login is required. Your commercial quote link is separate.</p></div></div>`;
    const sent = await sendEmail(email, subject, html);
    if (!sent.ok) return sent;

    const now = new Date().toISOString();
    await supabase.from('communications').insert({
      organization_id: organizationId,
      lead_id: detail.quote.lead_id,
      related_entity: 'quote',
      related_id: detail.quote.id,
      communication_type: 'quote_message',
      direction: 'outbound',
      channel: 'email',
      subject,
      body: `Design proof v${proof.version} review sent through Design Collaboration: ${reviewUrl}`,
      summary: `Design proof v${proof.version} sent to customer for review.`,
      draft_source: 'system',
      status: 'sent',
      sent_at: now,
      created_by: userId,
      provider_payload: sent.id ? { provider_id: sent.id } : {},
      metadata: { proof_id: proof.id, proof_version: proof.version, review_url: reviewUrl, package_type: detail.token ? 'packaging_design_collaboration' : 'packaging_proof_review' },
    });
    return { ok: true, email, reviewUrl, sentAt: now };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not send proof review.' };
  }
}
