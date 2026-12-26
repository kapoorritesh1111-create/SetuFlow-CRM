'use server';

import { canReadSharedStarkInbound } from './pending-assignment-access';
import { revalidatePath } from 'next/cache';
import { revalidateInboundWork } from './inbound-work-cache';
import { isInboundSupportAssignee } from '@/features/integrations/interakt/inbound-owner-policy';
import { redirect } from 'next/navigation';

import { assessInteraktContact } from '@/features/integrations/interakt/qualification';
import type { InteraktInquiryEvidence, NormalizedInteraktContact } from '@/features/integrations/interakt/types';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { requireWorkspace } from '@/lib/workspace/auth';

const STARK_PACKMATE_ORG_ID = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const STARK_PACKMATE_SLUG = 'starkpackmate';
const SUPPORTED_PROVIDERS = ['interakt', 'indiamart'] as const;
const INBOUND_PATH = '/leads/inbound';
const WRITE_ROLES = new Set(['owner', 'admin', 'manager', 'sales']);
const MANAGER_ROLES = new Set(['owner', 'admin', 'manager']);

type WorkspaceAccess = Awaited<ReturnType<typeof requireWorkspace>>;
type StarkWorkspace = WorkspaceAccess & {
  organization: NonNullable<WorkspaceAccess['organization']>;
  user: NonNullable<WorkspaceAccess['user']>;
};

function clean(value: unknown) { return String(value ?? '').trim(); }
function splitPersonName(value: unknown) { const parts=clean(value).split(/\s+/).filter(Boolean); return { firstName:parts[0]??'', lastName:parts.slice(1).join(' ') }; }
function nullable(value: unknown) { const text = clean(value); return text || null; }
function nowIso() { return new Date().toISOString(); }
function isSupportedProvider(value: unknown): value is (typeof SUPPORTED_PROVIDERS)[number] {
  return SUPPORTED_PROVIDERS.includes(clean(value).toLowerCase() as (typeof SUPPORTED_PROVIDERS)[number]);
}
function providerLabel(value: unknown) { return clean(value).toLowerCase() === 'indiamart' ? 'IndiaMART' : 'Interakt'; }

function canManageInboundAssignments(workspace: StarkWorkspace) {
  return workspace.currentRoles.some((role) => MANAGER_ROLES.has(clean(role).toLowerCase()));
}

function requireAssignedInboundWriter(workspace: StarkWorkspace, assignedUserId: unknown) {
  if (!canManageInboundAssignments(workspace) && clean(assignedUserId) !== workspace.user.id) {
    throw new Error('This inbound inquiry is not assigned to you.');
  }
}

async function readInboundInternalNotes(db: any, organizationId: string, intakeId: string) {
  const { data, error } = await db.from('lead_intake_messages')
    .select('id,message_text,actor_name,message_payload,sent_at,created_at')
    .eq('organization_id', organizationId)
    .eq('intake_id', intakeId)
    .eq('event_type', 'internal_note')
    .order('sent_at', { ascending: true, nullsFirst: true })
    .order('created_at', { ascending: true });
  if (error) throw new Error(`Unable to load inbound notes: ${String(error.message ?? 'unknown database error')}`);
  return (data ?? []).filter((note: any) => clean(note.message_text));
}

async function transferInboundInternalNotesToLead(db: any, organizationId: string, leadId: string, notes: any[], fallbackUserId: string) {
  if (!notes.length) return;
  const activities = notes.map((note: any) => ({
    organization_id: organizationId,
    lead_id: leadId,
    actor_user_id: clean(note.message_payload?.actor_user_id) || fallbackUserId,
    kind: 'crm_note',
    message: clean(note.message_text),
    occurred_at: note.sent_at || note.created_at || nowIso(),
  }));
  const { error } = await db.from('lead_activities').insert(activities);
  if (error) throw new Error(`Lead was created, but inbound notes could not be transferred: ${String(error.message ?? 'unknown database error')}`);
}

async function transferInboundFollowUpsToLead(db: any, organizationId: string, intakeId: string, leadId: string, userId: string, now: string) {
  const { data: scheduled } = await db.from('inbound_follow_ups')
    .select('id,assigned_user_id,scheduled_at,notes,created_by')
    .eq('organization_id', organizationId).eq('inbound_staging_id', intakeId).eq('status', 'scheduled')
    .order('scheduled_at', { ascending: true });
  let firstTransferred: string | null = null;
  for (const followUp of scheduled ?? []) {
    const { error } = await db.from('lead_follow_ups').insert({
      organization_id: organizationId, lead_id: leadId, assigned_user_id: followUp.assigned_user_id,
      scheduled_at: followUp.scheduled_at, status: 'scheduled', notes: followUp.notes,
      created_by: followUp.created_by ?? userId,
    });
    if (error) continue;
    firstTransferred ??= followUp.scheduled_at;
    await db.from('inbound_follow_ups').update({ status: 'transferred', updated_at: now })
      .eq('organization_id', organizationId).eq('inbound_staging_id', intakeId).eq('id', followUp.id).eq('status','scheduled');
  }
  if (firstTransferred) {
    // On an existing lead the imported task must not replace an earlier reminder.
    await db.from('leads').update({ next_follow_up_at: firstTransferred, updated_by: userId })
      .eq('organization_id', organizationId).eq('id', leadId)
      .or(`next_follow_up_at.is.null,next_follow_up_at.gt.${firstTransferred}`);
  }
}

async function recordInboundInternalAction(formData: FormData, action: 'note' | 'review' | 'clear_review') {
  const workspace = await requireStarkWriteAccess();
  const db = createAdminSupabaseClient() as any;
  if (!db) throw new Error('Database admin client unavailable.');
  const rowId = clean(formData.get('rowId'));
  const isNote = action === 'note';
  const body = clean(formData.get(isNote ? 'note' : 'reason')).slice(0, isNote ? 2000 : 400);
  if (!rowId || (action !== 'clear_review' && !body)) {
    throw new Error(isNote ? 'Add a note before saving.' : 'Add a reason before marking for review.');
  }
  const { error } = await db.rpc('record_stark_inbound_internal_action', {
    p_organization_id: workspace.organization.id,
    p_intake_id: rowId,
    p_actor_user_id: workspace.user.id,
    p_actor_name: clean(workspace.profile?.full_name) || clean(workspace.user.email) || 'Stark Packmate user',
    p_action: action,
    p_body: body,
    p_manager: canManageInboundAssignments(workspace),
  });
  if (error) {
    if (error.code === '42501') throw new Error('This inbound inquiry is not assigned to you.');
    if (error.code === 'P0002') throw new Error('Inbound inquiry not found.');
    if (error.code === '22023') throw new Error('This inquiry does not accept that action.');
    throw new Error(isNote ? 'Unable to save the inbound note.' : 'Unable to update the review state.');
  }
  revalidateInboundWork(workspace.organization.id);
  if (isNote) revalidatePath('/leads/[leadId]', 'page');
}

export async function addStarkInboundQuickNote(formData: FormData): Promise<void> {
  await recordInboundInternalAction(formData, 'note');
}

export async function setStarkInboundReview(formData: FormData): Promise<void> {
  await recordInboundInternalAction(formData, 'review');
}

export async function clearStarkInboundReview(formData: FormData): Promise<void> {
  await recordInboundInternalAction(formData, 'clear_review');
}

async function requireStarkWriteAccess(): Promise<StarkWorkspace> {
  const workspace = await requireWorkspace();
  const organization = workspace.organization;
  const user = workspace.user;
  const isStark = organization?.id === STARK_PACKMATE_ORG_ID || String(organization?.slug ?? '').toLowerCase() === STARK_PACKMATE_SLUG;
  if (!isStark || !user || !organization) throw new Error('This inbound lead workspace is restricted to Stark Packmate.');
  if (!workspace.currentRoles.some((role) => WRITE_ROLES.has(String(role)))) throw new Error('Sales, Manager, Admin or Owner permission is required.');
  return { ...workspace, organization, user } as StarkWorkspace;
}

function tagsFrom(value: unknown) {
  if (!value) return [] as string[];
  if (Array.isArray(value)) return value.map((item) => typeof item === 'string' ? item.trim() : '').filter(Boolean);
  if (typeof value === 'string') return value.split(',').map((item) => item.trim()).filter(Boolean);
  return [] as string[];
}

function contactFromRow(row: any): NormalizedInteraktContact {
  const raw = row.raw_payload && typeof row.raw_payload === 'object' ? row.raw_payload : {};
  const traits = row.traits && typeof row.traits === 'object' ? row.traits : {};
  return {
    externalContactId: String(row.external_contact_id), externalUserId: row.external_user_id ?? null,
    phoneNumber: row.phone_number ?? null, countryCode: row.country_code ?? null, fullPhoneNumber: row.full_phone_number ?? null,
    contactName: row.contact_name ?? null, email: row.email ?? null, whatsappOptedIn: row.whatsapp_opted_in ?? null,
    sourceCreatedAt: row.source_created_at ?? null, sourceModifiedAt: row.source_modified_at ?? null,
    sourceCreatedVia: row.source_created_via ?? null, tags: tagsFrom(raw.tags ?? traits.tags), traits, rawPayload: raw,
  };
}

function evidenceFromRow(row: any): InteraktInquiryEvidence {
  const traits = row.traits && typeof row.traits === 'object' ? row.traits : {};
  const indiaMartProduct = clean(traits.query_product_name);
  const indiaMartMessage = clean(traits.query_message);
  const rawMessage = row.raw_payload?.message?.message;
  const interaktMessage = typeof rawMessage === 'string' && !rawMessage.trim().startsWith('{') ? rawMessage.trim() : '';
  const companyEvidence = row.company_evidence && typeof row.company_evidence === 'object' ? row.company_evidence : {};
  const evidenceHistory = [
    ...(Array.isArray(companyEvidence.history) ? companyEvidence.history : []),
    ...(companyEvidence.latest ? [companyEvidence.latest] : []),
  ]
    .map((entry: any) => clean(entry?.evidence))
    .filter(Boolean);
  return {
    personName: row.person_name,
    companyName: row.company_name,
    brandName: row.brand_name,
    packagingType: row.packaging_type || indiaMartProduct || null,
    pouchType: row.pouch_type,
    quantityText: row.quantity_text,
    dimensionsPrint: row.dimensions_print,
    deliveryLocation: row.delivery_location,
    buyingTimeline: row.buying_timeline,
    industry: row.industry,
    firstInquiryAt: row.first_inquiry_at,
    lastInboundAt: row.last_inbound_at,
    channelSource: row.channel_source,
    acquisitionType: row.acquisition_type,
    adNetwork: row.ad_network,
    adPlatform: row.ad_platform,
    adUrl: row.ad_url,
    inboundMessageTexts: [indiaMartMessage, ...evidenceHistory, interaktMessage].filter(Boolean),
    workflowAnswerCount: [row.company_name, row.packaging_type || indiaMartProduct, row.pouch_type, row.quantity_text, row.industry, indiaMartMessage].filter(Boolean).length,
  };
}

export async function evaluateStarkInteraktPage(formData: FormData): Promise<void> {
  const workspace = await requireStarkWriteAccess();
  const organizationId = workspace.organization.id;
  const db = createAdminSupabaseClient() as any;
  if (!db) throw new Error('Database admin client unavailable.');
  const rawIds = clean(formData.get('rowIds'));
  const ids = rawIds.split(',').map((item) => item.trim()).filter(Boolean).slice(0, 50);
  if (!ids.length) return;
  const { data: rows, error } = await db.from('lead_intake_staging').select('*').eq('organization_id', organizationId).in('source_provider', [...SUPPORTED_PROVIDERS]).in('id', ids);
  if (error) throw new Error(`Unable to load inquiries for Setu Guru: ${String(error.message ?? 'unknown database error')}`);
  const now = nowIso();
  for (const row of rows ?? []) {
    if (row.sales_queue_suppressed || row.qualified_lead_id || (!canManageInboundAssignments(workspace) && row.setu_assigned_user_id !== workspace.user.id)) continue;
    const hasConversationEvidence = Boolean(row.first_inquiry_at || row.last_inbound_at || row.packaging_type || row.pouch_type || row.quantity_text || row.industry || row.company_intelligence_updated_at || row.traits?.query_product_name || row.traits?.query_message);
    const assessment = assessInteraktContact(contactFromRow(row), new Date(), evidenceFromRow(row));
    if (!hasConversationEvidence) {
      await db.from('lead_intake_staging').update({
        qualification_score: assessment.score,
        guru_evaluation_status: 'partial_history',
        guru_evaluated_at: null,
        guru_last_evidence_at: null,
        updated_at: now,
      }).eq('id', row.id).eq('organization_id', organizationId);
      continue;
    }
    const evidenceAt = row.last_inbound_at ?? row.first_inquiry_at ?? row.company_intelligence_updated_at ?? now;
    await db.from('lead_intake_staging').update({ qualification_score: assessment.score, guru_evaluation_status: 'evaluated', guru_evaluated_at: now, guru_last_evidence_at: evidenceAt, updated_at: now }).eq('id', row.id).eq('organization_id', organizationId);
    await db.from('lead_intake_inquiries').update({
      guru_evaluation_status: 'evaluated', guru_evaluated_at: now, guru_last_evidence_at: evidenceAt,
      guru_score: assessment.score, guru_band: assessment.bandLabel, guru_missing_fields: assessment.leadBlockers,
      guru_evaluation: { reason: assessment.scoreReason, next_step: assessment.nextStep, source: providerLabel(row.source_provider), lead_blockers: assessment.leadBlockers, later_enrichment: assessment.laterEnrichment },
      updated_at: now,
    }).eq('organization_id', organizationId).eq('intake_id', row.id).is('ended_at', null);
  }
  revalidateInboundWork(workspace.organization.id);
}

async function findDuplicateLead(db: any, organizationId: string, email: string | null, phone: string | null) {
  if (email) {
    const { data } = await db.from('leads').select('id, company_name, contact_name').eq('organization_id', organizationId).ilike('email', email).limit(1).maybeSingle();
    if (data?.id) return data;
  }
  if (phone) {
    const { data: phoneMatch } = await db.from('leads').select('id, company_name, contact_name').eq('organization_id', organizationId).eq('phone', phone).limit(1).maybeSingle();
    if (phoneMatch?.id) return phoneMatch;
    const { data: waMatch } = await db.from('leads').select('id, company_name, contact_name').eq('organization_id', organizationId).eq('whatsapp_number', phone).limit(1).maybeSingle();
    if (waMatch?.id) return waMatch;
  }
  return null;
}

async function resolveInboundLeadOwnerUserId(db: any, organizationId: string, row: any) {
  const assignedUserId = clean(row.setu_assigned_user_id);
  if (!assignedUserId) {
    throw new Error('Assign this inbound inquiry to an active Sales user before creating a Setu Lead.');
  }

  const { data: member, error: memberError } = await db
    .from('organization_members')
    .select('id,user_id,is_active,is_internal_support')
    .eq('organization_id', organizationId)
    .eq('user_id', assignedUserId)
    .eq('is_active', true)
    .maybeSingle();
  if (memberError || !member?.id) {
    throw new Error('The assigned inbound owner is not an active Stark Packmate user. Reassign the inquiry before creating a Lead.');
  }

  const { data: roleLinks, error: roleLinkError } = await db
    .from('user_roles')
    .select('role_id')
    .eq('organization_member_id', member.id);
  if (roleLinkError) throw new Error('Unable to validate the assigned sales owner.');

  const roleIds = (roleLinks ?? []).map((link: any) => link.role_id).filter(Boolean);
  const { data: roles, error: rolesError } = roleIds.length
    ? await db.from('roles').select('id,name').in('id', roleIds)
    : { data: [], error: null };
  if (rolesError) throw new Error('Unable to validate the assigned sales owner.');

  const eligibleRole = (roles ?? []).some((role: any) => clean(role.name).toLowerCase() === 'sales') && ["4898db58-98ec-487f-a11f-15e2ed30d102","f5f75158-493a-4827-8b6c-721d440ebd85"].includes(assignedUserId);
  const { data: profile, error: profileError } = await db.from('profiles').select('id,email,full_name').eq('id', assignedUserId).maybeSingle();
  if (profileError || !profile?.id) throw new Error('Unable to validate the assigned sales owner.');
  // Support can perform the action under its workspace role, but may never receive ownership.
  if (!eligibleRole || isInboundSupportAssignee({ internalSupport: member.is_internal_support, email: profile.email, name: profile.full_name })) {
    throw new Error('The inbound owner must be an active Sales user. Support accounts cannot own converted leads.');
  }

  return assignedUserId;
}

export async function createStarkInteraktLeadOverride(formData: FormData): Promise<void> {
  const workspace = await requireStarkWriteAccess();
  const organizationId = workspace.organization.id;
  const userId = workspace.user.id;
  const db = createAdminSupabaseClient() as any;
  if (!db) throw new Error('Database admin client unavailable.');
  const rowId = clean(formData.get('rowId'));
  const overrideReason = nullable(formData.get('overrideReason'));
  if (!rowId) throw new Error('Inbound inquiry is required.');

  const { data: row, error } = await db.from('lead_intake_staging').select('*').eq('id', rowId).eq('organization_id', organizationId).maybeSingle();
  if (error || !row?.id || !isSupportedProvider(row.source_provider)) throw new Error('Inbound inquiry not found.');
  const canManageAllInbound = canManageInboundAssignments(workspace);
  if (!canManageAllInbound) {
    const assignedUserId = clean(row.setu_assigned_user_id);
    if (!assignedUserId) throw new Error('Assign this inbound inquiry to an active Sales user before creating a Setu Lead.');
    if (assignedUserId !== userId) {
      const assignedName = clean(row.setu_assigned_name) || clean(row.interakt_assignee_name) || 'another Sales user';
      redirect(`${INBOUND_PATH}?assignmentChanged=1&assigned=${encodeURIComponent(assignedName)}`);
    }
  }
  if (row.qualified_lead_id) redirect(`/leads/${row.qualified_lead_id}`);
  if (row.sales_queue_suppressed) throw new Error('This contact is browsing only. Wait for meaningful requirement details before creating a Lead.');

  const inboundInternalNotes = await readInboundInternalNotes(db, organizationId, row.id);
  const duplicate = await findDuplicateLead(db, organizationId, row.email ?? null, row.full_phone_number ?? null);
  if (duplicate?.id) {
    const now = nowIso();
    // Claim the intake before touching notes or inquiry history. A concurrent
    // reassignment or conversion must not leave changes on the matched CRM lead.
    let claim = db.from('lead_intake_staging').update({
      intake_status: 'duplicate',
      qualified_lead_id: duplicate.id,
      qualified_at: now,
      qualified_by: userId,
      qualification_notes: [row.qualification_notes, overrideReason ? `Lead creation override: ${overrideReason}` : null].filter(Boolean).join('\n'),
      updated_at: now,
    }).eq('organization_id', organizationId).eq('id', row.id).is('qualified_lead_id', null);
    if (!canManageAllInbound) claim = claim.eq('setu_assigned_user_id', userId);
    const { data: claimed, error: claimError } = await claim.select('id').maybeSingle();
    if (claimError) throw new Error('Unable to link this inbound inquiry to the existing Lead.');
    if (!claimed?.id) throw new Error('This inquiry changed. Reopen it before creating a Lead.');

    await transferInboundInternalNotesToLead(db, organizationId, duplicate.id, inboundInternalNotes, userId);
    if (inboundInternalNotes.length) {
      const { data: duplicateLead } = await db.from('leads').select('notes').eq('organization_id', organizationId).eq('id', duplicate.id).maybeSingle();
      const carriedNotes = inboundInternalNotes.map((note: any) => `• ${clean(note.message_text)}`).join('\n');
      const nextNotes = [clean(duplicateLead?.notes), carriedNotes ? `Inbound notes:\n${carriedNotes}` : null].filter(Boolean).join('\n\n');
      await db.from('leads').update({ notes: nextNotes, updated_by: userId }).eq('organization_id', organizationId).eq('id', duplicate.id);
    }
    await transferInboundFollowUpsToLead(db, organizationId, row.id, duplicate.id, userId, now);
    await db.from('lead_intake_inquiries').update({ status: 'duplicate', qualified_lead_id: duplicate.id, qualified_at: now, qualified_by: userId, updated_at: now }).eq('organization_id', organizationId).eq('intake_id', row.id).is('ended_at', null);
    revalidatePath('/leads');
    revalidateInboundWork(workspace.organization.id);
    redirect(`/leads/${duplicate.id}?source=inbound-duplicate`);
  }

  const { data: pipeline } = await db.from('pipelines').select('id, pipeline_stages(id,name,sort_order)').eq('organization_id', organizationId).eq('lead_type', 'buyer').eq('is_default', true).maybeSingle();
  const stages = Array.isArray(pipeline?.pipeline_stages) ? pipeline.pipeline_stages : [];
  const firstStage = [...stages].sort((a: any, b: any) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0))[0] ?? null;
  const provider = clean(row.source_provider).toLowerCase();
  const sourceLabel = provider === 'indiamart'
    ? 'IndiaMART'
    : ([row.ad_network === 'meta' ? 'Meta' : null, row.acquisition_type === 'ctwa' ? 'CTWA' : null, row.ad_platform ? String(row.ad_platform) : null].filter(Boolean).join(' · ') || 'Interakt');
  const indiaMartProduct = provider === 'indiamart' ? clean(row.traits?.query_product_name) : '';
  const indiaMartMessage = provider === 'indiamart' ? clean(row.traits?.query_message) : '';
  const needs = [row.packaging_type, row.pouch_type, row.quantity_text, row.dimensions_print, indiaMartProduct || null].filter(Boolean).join(' · ');
  const companyName = row.company_name || row.contact_name || row.person_name || `${providerLabel(provider)} inbound inquiry`;
  const productInterestLabel = row.pouch_type || row.packaging_type || indiaMartProduct || null;
  const assessment = assessInteraktContact(contactFromRow(row), new Date(), evidenceFromRow(row));
  const inboundNoteText = inboundInternalNotes.length
    ? `Inbound notes:\n${inboundInternalNotes.map((note: any) => `• ${clean(note.message_text)}`).join('\n')}`
    : null;
  const notes = [
    row.qualification_notes,
    inboundNoteText,
    row.brand_name ? `Brand: ${row.brand_name}` : null,
    `Inbound source: ${sourceLabel}`,
    indiaMartMessage ? `IndiaMART enquiry: ${indiaMartMessage}` : null,
    row.ad_url ? `Ad URL: ${row.ad_url}` : null,
    row.delivery_location ? `Delivery: ${row.delivery_location}` : null,
    row.buying_timeline ? `Buying timeline: ${row.buying_timeline}` : null,
    row.industry ? `Industry: ${row.industry}` : null,
    overrideReason ? `Setu Guru override reason: ${overrideReason}` : null,
    `Setu Guru at conversion: ${assessment.score}/100 · ${assessment.bandLabel}`,
    assessment.leadBlockers.length ? `Sales handoff blockers at conversion: ${assessment.leadBlockers.join(', ')}` : null,
    assessment.laterEnrichment.length ? `Can collect during quote preparation: ${assessment.laterEnrichment.join(', ')}` : null,
    `${providerLabel(provider)} intake: ${row.id}`,
  ].filter(Boolean).join('\n');
  const now = nowIso();
  const leadOwnerUserId = await resolveInboundLeadOwnerUserId(db, organizationId, row);
  const { data: lead, error: leadError } = await db.from('leads').insert({
    organization_id: organizationId, lead_type: 'buyer', owner_user_id: leadOwnerUserId,
    created_by: userId, updated_by: userId, company_name: companyName,
    contact_name: row.person_name || row.contact_name, email: row.email, phone: row.full_phone_number,
    whatsapp_number: row.full_phone_number, product_type: productInterestLabel,
    products_or_needs: needs || null, pipeline_id: pipeline?.id ?? null, stage_id: firstStage?.id ?? null,
    source_type: provider, source_label: sourceLabel, notes, last_contacted_at: row.last_inbound_at,
    industry_metadata: {
      inbound_provider: provider, intake_id: row.id, inbound_assigned_user_id: leadOwnerUserId, inbound_assigned_name: row.setu_assigned_name ?? null, acquisition_type: row.acquisition_type, ad_network: row.ad_network,
      ad_platform: row.ad_platform, ad_url: row.ad_url, meta_campaign_id: row.meta_campaign_id,
      meta_adset_id: row.meta_adset_id, meta_ad_id: row.meta_ad_id, packaging_type: row.packaging_type,
      pouch_type: row.pouch_type, quantity_text: row.quantity_text, brand_name: row.brand_name,
      indiamart_query_product: indiaMartProduct || null, indiamart_query_message: indiaMartMessage || null,
      setu_guru_score_at_conversion: assessment.score, setu_guru_band_at_conversion: assessment.bandLabel,
      setu_guru_missing_at_conversion: assessment.leadBlockers,
      setu_guru_lead_blockers_at_conversion: assessment.leadBlockers,
      setu_guru_later_enrichment_at_conversion: assessment.laterEnrichment,
      manual_override: assessment.leadBlockers.length > 0,
      manual_override_reason: overrideReason,
      quantity_is_advisory: true,
      moq_override_allowed: true,
    },
  }).select('id').single();
  if (leadError || !lead?.id) throw new Error(`Unable to create Lead: ${String(leadError?.message ?? 'unknown database error')}`);
  await transferInboundInternalNotesToLead(db, organizationId, lead.id, inboundInternalNotes, userId);

  const primaryEmail = clean(row.email).toLowerCase();
  if (primaryEmail) {
    const { data: existingContact } = await db.from('contacts').select('id').eq('organization_id', organizationId).eq('normalized_email', primaryEmail).maybeSingle();
    let contactId = existingContact?.id ?? null;
    if (!contactId) {
      const person = splitPersonName(row.person_name || row.contact_name);
      const { data: createdContact } = await db.from('contacts').insert({
        organization_id: organizationId, first_name: person.firstName, last_name: person.lastName,
        company: companyName, job_title: null, department: 'Purchasing / Procurement', contact_role: 'Buyer / Purchasing Contact',
        email: primaryEmail, phone: row.full_phone_number, whatsapp_number: row.full_phone_number,
        relationship_type: 'buyer', created_by: userId,
      }).select('id').single();
      contactId = createdContact?.id ?? null;
    }
    if (contactId) {
      await db.from('contact_crm_links').update({ is_primary: false }).eq('organization_id', organizationId).eq('entity_id', lead.id).eq('is_primary', true);
      await db.from('contact_crm_links').upsert({
        organization_id: organizationId, contact_id: contactId, entity_type: 'buyer', entity_id: lead.id,
        created_by: userId, is_primary: true,
      }, { onConflict: 'contact_id,entity_type,entity_id' });
    }
  }

  if (productInterestLabel) {
    const { error: interestError } = await db.from('lead_product_interests').insert({
      organization_id: organizationId,
      lead_id: lead.id,
      product_id: null,
      label: productInterestLabel,
      interest_type: 'captured_requirement',
      source_context: {
        source: `${provider}_inbound`, intake_id: row.id, packaging_type: row.packaging_type,
        pouch_type: row.pouch_type, quantity_text: row.quantity_text, industry: row.industry,
        indiamart_query_product: indiaMartProduct || null,
        quantity_is_advisory: true, moq_override_allowed: true,
      },
    });
    if (interestError) {
      await db.from('leads').delete().eq('id', lead.id).eq('organization_id', organizationId);
      throw new Error(`Lead requirement could not be carried into quote preparation: ${String(interestError.message ?? 'unknown database error')}`);
    }
  }

  await transferInboundFollowUpsToLead(db, organizationId, row.id, lead.id, userId, now);

  await db.from('lead_intake_staging').update({ intake_status: 'qualified', qualified_lead_id: lead.id, qualified_at: now, qualified_by: userId, qualification_score: assessment.score, qualification_notes: [row.qualification_notes, overrideReason ? `Lead creation override: ${overrideReason}` : null].filter(Boolean).join('\n'), updated_at: now }).eq('id', row.id);
  await db.from('lead_intake_inquiries').update({ status: 'qualified', qualified_lead_id: lead.id, qualified_at: now, qualified_by: userId, guru_score: assessment.score, guru_band: assessment.bandLabel, guru_missing_fields: assessment.leadBlockers, guru_evaluation: { lead_blockers: assessment.leadBlockers, later_enrichment: assessment.laterEnrichment }, updated_at: now }).eq('organization_id', organizationId).eq('intake_id', row.id).is('ended_at', null);
  revalidatePath('/leads');
  revalidateInboundWork(workspace.organization.id);

  if (!canManageAllInbound) {
    const { data: finalAssignment } = await db
      .from('lead_intake_staging')
      .select('setu_assigned_user_id,setu_assigned_name,interakt_assignee_name')
      .eq('id', row.id)
      .eq('organization_id', organizationId)
      .maybeSingle();
    const stillOwnedByCreator = clean(finalAssignment?.setu_assigned_user_id) === userId;
    if (!stillOwnedByCreator) {
      const assignedName = clean(finalAssignment?.setu_assigned_name) || clean(finalAssignment?.interakt_assignee_name) || clean(row.setu_assigned_name) || 'Sales';
      redirect(`${INBOUND_PATH}?converted=${lead.id}&assigned=${encodeURIComponent(assignedName)}`);
    }
  }

  redirect(`/leads/${lead.id}?source=inbound-qualified`);
}


export async function markStarkInboundBadInquiry(formData: FormData): Promise<void> {
  const workspace = await requireStarkWriteAccess();
  const organizationId = workspace.organization.id;
  const db = createAdminSupabaseClient() as any;
  if (!db) throw new Error('Database admin client unavailable.');
  const rowId = clean(formData.get('rowId'));
  const confirmed = clean(formData.get('confirmBadInquiry')) === 'yes';
  if (!rowId || !confirmed) throw new Error('Check “Mark as bad inquiry” before hiding this inquiry.');

  const { data: row, error: rowError } = await db.from('lead_intake_staging')
    .select('id,source_provider,setu_assigned_user_id')
    .eq('organization_id', organizationId)
    .eq('id', rowId)
    .maybeSingle();
  if (rowError || !row?.id || !isSupportedProvider(row.source_provider)) throw new Error('Inbound inquiry not found.');
  requireAssignedInboundWriter(workspace, row.setu_assigned_user_id);

  const now = nowIso();
  let update = db.from('lead_intake_staging')
    .update({ bad_inquiry_at: now, bad_inquiry_by: workspace.user.id, updated_at: now })
    .eq('organization_id', organizationId)
    .eq('id', rowId);
  if (!canManageInboundAssignments(workspace)) update = update.eq('setu_assigned_user_id', workspace.user.id);
  const { data: updated, error } = await update.select('id').maybeSingle();
  if (error) throw new Error(`Unable to mark inquiry as bad: ${String(error.message ?? 'unknown database error')}`);
  if (!updated?.id) throw new Error('This inbound inquiry is no longer available to you.');

  revalidateInboundWork(workspace.organization.id);
  redirect(`${INBOUND_PATH}?view=list&badInquiry=1`);
}

/** Explicit opt-in claim; the database atomically rejects claims on assigned or converted inquiries. */
export async function claimStarkSharedInboundInquiry(formData: FormData): Promise<void> {
  const workspace = await requireStarkWriteAccess();
  if (!canReadSharedStarkInbound(workspace)) throw new Error('Shared inbound Sales access is required.');
  const rowId = clean(formData.get('rowId'));
  if (!/^[0-9a-f-]{36}$/i.test(rowId)) throw new Error('Inbound inquiry is required.');
  const db = createAdminSupabaseClient() as any;
  if (!db) throw new Error('Database admin client unavailable.');
  const { data, error } = await db.rpc('claim_stark_shared_inbound_inquiry', {
    p_organization_id: workspace.organization.id, p_intake_id: rowId, p_user_id: workspace.user.id,
  });
  if (error || data !== true) throw new Error('This inquiry was already assigned or is no longer available. Refresh the inbox.');
  revalidateInboundWork(workspace.organization.id);
  revalidatePath(INBOUND_PATH);
  redirect(`${INBOUND_PATH}?review=${encodeURIComponent(rowId)}`);
}
