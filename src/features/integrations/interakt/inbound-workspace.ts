import { unstable_cache } from 'next/cache';
import * as React from 'react';
import { canReadSharedStarkInbound } from './pending-assignment-access';
import { inboundWorkCacheTag } from './inbound-work-cache';

import { assessInteraktContact } from '@/features/integrations/interakt/qualification';
import type { InteraktInquiryEvidence, NormalizedInteraktContact } from '@/features/integrations/interakt/types';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { requireWorkspace } from '@/lib/workspace/auth';
import { createClient } from '@/lib/supabase/server';
import { classifyInboundAction, type InboundActionMessage } from './actionable-queue';
import { activeInboundQueue, ACTIVE_INBOUND_QUEUES, hasCompleteInboundQueuePage, InboundActionQueueUnavailableError, readInboundPageWithRolloutFallback, type ActiveInboundQueue, type InboundInboxFacet, type InboundQueueFilter } from './inbound-action-page';
import { readPackagingKpiPages } from '@/lib/reporting/packaging-kpis';

const STARK_PACKMATE_ORG_ID = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const STARK_PACKMATE_SLUG = 'starkpackmate';
const MANAGEMENT_ROLES = new Set(['owner', 'admin', 'manager']);
const ACTIVE_EXCLUSIONS = '(qualified,converted,duplicate,existing_customer,not_relevant,ignored,archived,closed)';
const SUPPORTED_PROVIDERS = ['interakt', 'indiamart'];
const inboundId = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

type WorkspaceAccess = Awaited<ReturnType<typeof requireWorkspace>>;
type StarkWorkspace = WorkspaceAccess & {
  organization: NonNullable<WorkspaceAccess['organization']>;
  user: NonNullable<WorkspaceAccess['user']>;
};

export type InboundWorkspaceQuery = {
  page?: number;
  pageSize?: number;
  q?: string | null;
  status?: string | null;
  guru?: string | null;
  source?: string | null;
  provider?: string | null;
  owner?: string | null;
  inboxScope?: string | null;
  sort?: string | null;
  queue?: string | null;
};

function clean(value: unknown) { return String(value ?? '').trim(); }
function safeSearch(value: unknown) { return clean(value).replace(/[,%()]/g, ' ').replace(/\s+/g, ' ').slice(0, 80); }
function providerLabel(value: unknown) { return clean(value).toLowerCase() === 'indiamart' ? 'IndiaMART' : 'Interakt'; }

async function requireStark(verifiedWorkspace?: WorkspaceAccess): Promise<StarkWorkspace> {
  const workspace = verifiedWorkspace ?? await requireWorkspace();
  const organization = workspace.organization;
  const user = workspace.user;
  const isStark = organization?.id === STARK_PACKMATE_ORG_ID || String(organization?.slug ?? '').toLowerCase() === STARK_PACKMATE_SLUG;
  if (!isStark || !user || !organization || !workspace.membership) throw new Error('This inbound lead workspace is restricted to Stark Packmate.');
  return { ...workspace, organization, user } as StarkWorkspace;
}

function inboundAssignmentScope(workspace: StarkWorkspace, sharedActive = false): string | null {
  const roles = workspace.currentRoles.map(role => String(role).toLowerCase());
  const canSeeTeam = Boolean(workspace.canAccessAdmin) || roles.some(role => MANAGEMENT_ROLES.has(role));
  if (canSeeTeam) return null;
  if (roles.includes('field_sales')) {
    if (sharedActive) throw new Error('Inbound Sales access is required.');
    return workspace.user.id;
  }
  if (sharedActive && canReadSharedStarkInbound(workspace)) return null;
  if (roles.includes('sales')) return workspace.user.id;
  throw new Error('Sales, Manager, Admin or Owner permission is required.');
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

async function readInboundRpc(
    rpcName: string,
    organizationId: string,
    scopedUserId: string | null,
    q: string | null,
    status: string,
    guru: string,
    source: string,
    provider: string,
    owner: string | null,
    sort: string,
    pageSize: number,
    offset: number,
    queue: InboundQueueFilter | null = null,
    countOnly = false,
  ) {
    const db: any = createAdminSupabaseClient();
    if (!db) throw new Error('Database admin client unavailable.');
    const { data, error } = await db.rpc(rpcName, {
      p_organization_id: organizationId,
      p_assigned_user_id: scopedUserId,
      p_q: q,
      p_status: status,
      p_guru: guru,
      p_source: source,
      p_provider: provider,
      p_owner: owner,
      p_sort: sort,
      p_limit: pageSize,
      p_offset: offset,
      ...(rpcName === 'stark_inbound_workspace_action_page' ? { p_action_queue: queue, p_count_only: countOnly } : {}),
    });
    if (error) throw Object.assign(new Error(String(error.message ?? 'unknown database error')), { code: error.code });
    return data ?? {};
}

function cachedInboundRead(kind: 'page' | 'summary', ...args: Parameters<typeof readInboundRpc>) {
  // Existing full arguments retain tenant, owner, scope, search and paging in the key.
  // Setu actions invalidate both readers; the TTL covers provider-side changes.
  return unstable_cache(readInboundRpc, ['stark-inbound-workspace-' + kind], {
    revalidate: kind === 'summary' ? 60 : 5,
    tags: [inboundWorkCacheTag(args[1])],
  })(...args);
}
const readInboundRpcCached = (...args: Parameters<typeof readInboundRpc>) => cachedInboundRead('page', ...args);
const readInboundSummaryCached = (...args: Parameters<typeof readInboundRpc>) => cachedInboundRead('summary', ...args);

type WorkloadRow = { userId: string | null; assigned: number; pending: number };
type ActionCounts = Record<keyof typeof ACTIVE_INBOUND_QUEUES, number>;
type InboxFacets = Record<InboundInboxFacet, number>;

function actionCountSummary(stats?: { actionCounts?: Partial<ActionCounts>; actionTotal?: number }) {
  const counts = stats?.actionCounts;
  if (!counts || Object.keys(ACTIVE_INBOUND_QUEUES).some(key => {
    const n = counts[key as ActiveInboundQueue];
    return typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0;
  })) return null;
  const total = stats?.actionTotal;
  if (typeof total !== 'number' || total !== Object.values(counts).reduce((sum, n) => sum + n, 0)) return null;
  return { counts: counts as ActionCounts, total };
}

function nonnegativeCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

// Report data and multiple Owner widgets share this request-scoped
// lookup; the persistent RPC cache still keys on the authorized tenant and role scope.
async function loadScopedInboundActionCounts() {
  const workspace = await requireStark();
  const payload = await readInboundSummaryCached('stark_inbound_workspace_action_page',
    workspace.organization.id, inboundAssignmentScope(workspace), null, 'all', 'all', 'all', 'all', null, 'recent', 1, 0, null, true);
  const summary = actionCountSummary(payload.stats);
  if (!summary) return null;
  const raw: unknown = payload.stats?.actionWorkload;
  const rows = Array.isArray(raw) && raw.every((row: WorkloadRow) => row
    && (row.userId === null || typeof row.userId === 'string' && inboundId.test(row.userId))
    && Number.isSafeInteger(row.assigned) && Number.isSafeInteger(row.pending)
    && row.pending >= 0 && row.assigned >= row.pending) ? raw as WorkloadRow[] : null;
  const workload = rows?.reduce((sum, row) => sum + row.assigned, 0) === summary.total ? rows : null;
  return { ...summary, workload, overdue: nonnegativeCount(payload.stats?.overdue) };
}

// Non-RSC consumers (for example isolated handlers) can use the same authorized
// reader without requiring the React server renderer's request-local cache.
export const readInboundActionCounts = typeof React.cache === 'function'
  ? React.cache(loadScopedInboundActionCounts) : loadScopedInboundActionCounts;

export async function readInboundWorkCounts(verifiedWorkspace?: WorkspaceAccess) {
  // A route that already authenticated this request can reuse that server-only
  // resolution rather than serially repeating auth, membership and role reads.
  const workspace = await requireStark(verifiedWorkspace);
  const organizationId = workspace.organization.id;
  const assignedUserId = inboundAssignmentScope(workspace);
  const payload = await unstable_cache(async (orgId: string, userId: string | null) => {
    const db: any = createAdminSupabaseClient();
    if (!db) throw new Error('Database admin client unavailable.');
    const { data, error } = await db.rpc('stark_inbound_work_counts', {
      p_organization_id: orgId, p_assigned_user_id: userId,
    });
    if (error) throw new Error(String(error.message ?? 'Inbound work counts unavailable'));
    return data ?? {};
  }, ['stark-inbound-work-counts'], {
    revalidate: 5, tags: [inboundWorkCacheTag(organizationId)],
  })(organizationId, assignedUserId);
  return {
    followUpsToday: nonnegativeCount(payload.stats?.dueToday),
    overdue: nonnegativeCount(payload.stats?.overdue),
  };
}

export async function readInboundWorkspace(input: InboundWorkspaceQuery = {}, verifiedWorkspace?: WorkspaceAccess) {
  const workspace = await requireStark(verifiedWorkspace);
  const organizationId = workspace.organization.id;
  const scopedUserId = inboundAssignmentScope(workspace, true);
  const canSeeAll = scopedUserId === null;
  const unassignedOnly = canSeeAll && input.inboxScope === 'unassigned';
  const effectiveUserId = canSeeAll && input.inboxScope === 'mine' ? workspace.user.id : scopedUserId;
  const pageSize = Math.max(10, Math.min(Number(input.pageSize ?? 15), 50));
  const page = Math.max(1, Number(input.page ?? 1));
  const q = safeSearch(input.q);
  const status = clean(input.status) || 'all';
  const guru = clean(input.guru) || 'all';
  const source = clean(input.source) || 'all';
  const requestedProvider = clean(input.provider).toLowerCase();
  const provider = ['interakt', 'indiamart'].includes(requestedProvider) ? requestedProvider : 'all';
  const owner = unassignedOnly ? '@unassigned' : canSeeAll && !effectiveUserId ? safeSearch(input.owner).replace(/^@/, '') : '';
  const sort = clean(input.sort) || 'recent';
  const queue = activeInboundQueue(input.queue);
  const offset = (page - 1) * pageSize;
  const readPage = (rpc: string) => readInboundRpcCached(rpc, organizationId, effectiveUserId,
    q || null, status, guru, source, provider, owner || null, sort, pageSize, offset, queue);
  const data = await readInboundPageWithRolloutFallback(readPage, Boolean(queue || unassignedOnly));
  const payload = (data ?? {}) as { rows?: any[]; stats?: Record<string, number> & { actionCounts?: ActionCounts; actionTotal?: number; inboxFacets?: InboxFacets } };
  const actionSummary = actionCountSummary(payload.stats);
  const rawFacets = payload.stats?.inboxFacets;
  const inboxFacets = rawFacets && actionSummary &&
    Number.isSafeInteger(rawFacets.reconnect) && rawFacets.reconnect >= 0 &&
    Number.isSafeInteger(rawFacets.follow_up_work) && rawFacets.follow_up_work >= 0 &&
    rawFacets.reconnect + rawFacets.follow_up_work === actionSummary.counts.follow_up ? rawFacets : null;
  const scopedQueueCount = queue === 'reconnect' || queue === 'follow_up_work' ? inboxFacets?.[queue] : queue ? actionSummary?.counts[queue] : undefined;
  if ((unassignedOnly && !inboxFacets) || (queue && !hasCompleteInboundQueuePage(queue, payload.stats?.filteredCount, scopedQueueCount, payload.rows, pageSize, offset))) {
    throw new InboundActionQueueUnavailableError();
  }
  const payloadRows = payload.rows ?? [];
  const priorConversationIds = new Set<string>();
  const latestNoteByIntake = new Map<string, any>();
  const actionEvidence = new Map<string, InboundActionMessage[]>();
  let actionCoverage: 'complete' | 'unavailable' = 'unavailable';
  const asOf = new Date().toISOString();

  if (payloadRows.length) {
    const db: any = createAdminSupabaseClient();
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const ids = payloadRows.map((row: any) => row.id);
    const [priorResult, noteResult, classifiedEvidence] = await Promise.all([
      db.from('lead_intake_messages')
        .select('intake_id,sent_at,received_at,created_at')
        .eq('organization_id', organizationId)
        .eq('direction', 'outbound')
        .in('intake_id', ids)
        .or(`sent_at.lte.${cutoff},received_at.lte.${cutoff},created_at.lte.${cutoff}`)
        .limit(1000),
      db.from('lead_intake_messages')
        .select('intake_id,message_text,actor_name,sent_at,created_at')
        .eq('organization_id', organizationId)
        .eq('event_type', 'internal_note')
        .in('intake_id', ids)
        .order('sent_at', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false })
        .limit(1000),
      actionSummary ? Promise.resolve(null) : readPackagingKpiPages<InboundActionMessage>(async after => {
        let messages = db.from('lead_intake_messages')
          .select('id,organization_id,intake_id,provider,event_type,direction,actor_type,message_type,status,received_at,sent_at,updated_at,external_message_id,callback_data')
          .eq('organization_id', organizationId).in('intake_id', ids).in('direction', ['inbound','outbound'])
          .order('id', { ascending: true }).limit(400);
        if (after) messages = messages.gt('id', after);
        const { data, error } = await messages;
        if (error || !Array.isArray(data)) throw new Error('Inbound action evidence unavailable');
        return data;
      }, { size: 400, maxPages: 5 }).catch(() => null),
    ]);
    if (classifiedEvidence) {
      actionCoverage = 'complete';
      for (const msg of classifiedEvidence) {
        const group = actionEvidence.get(msg.intake_id) ?? [];
        group.push(msg);
        actionEvidence.set(msg.intake_id, group);
      }
    }
    const { data: priorMessages, error: priorError } = priorResult;
    const { data: noteMessages, error: noteError } = noteResult;

    if (priorError) throw new Error(`Unable to classify inbound relationship age: ${String(priorError.message ?? 'unknown database error')}`);
    if (noteError) throw new Error(`Unable to load inbound notes: ${String(noteError.message ?? 'unknown database error')}`);
    for (const message of priorMessages ?? []) {
      if (message?.intake_id) priorConversationIds.add(String(message.intake_id));
    }
    for (const note of noteMessages ?? []) {
      const key = String(note?.intake_id ?? '');
      if (key && !latestNoteByIntake.has(key)) latestNoteByIntake.set(key, note);
    }
  }

  const rows = payloadRows.map((row: any) => {
    const assessment = assessInteraktContact(contactFromRow(row), new Date(), evidenceFromRow(row));
    const setuAssignee = clean(row.setu_assigned_name || row.setu_assigned_email) || 'Unassigned';
    const providerName = providerLabel(row.source_provider);
    const latestNote = latestNoteByIntake.get(String(row.id));
    return {
      ...row,
      computed_score: row.qualification_score ?? assessment.score,
      computed_band: assessment.bandLabel,
      computed_source: `${providerName} · ${assessment.source.label} · Assigned to ${setuAssignee}`,
      provider_label: providerName,
      last_note: latestNote?.message_text ?? null,
      last_note_at: latestNote?.sent_at ?? latestNote?.created_at ?? null,
      last_note_actor: latestNote?.actor_name ?? null,
      has_prior_conversation_24h: Boolean(row.qualified_lead_id) || priorConversationIds.has(String(row.id)),
      missing_fields: assessment.leadBlockers,
      lead_blockers: assessment.leadBlockers,
      later_enrichment: assessment.laterEnrichment,
      next_action: actionSummary ? row.next_action : classifyInboundAction({
        nowUtc: asOf,
        organizationId,
        intake: row,
        messages: actionEvidence.get(String(row.id)) ?? [],
        coverage: actionCoverage,
        manualReview: row.action_review_at ? { active: true, reason: row.action_review_reason, markedAt: row.action_review_at } : null,
        followUp: row.follow_up_id ? { status: row.follow_up_status, scheduled_at: row.follow_up_scheduled_at } : null,
      }),
    };
  });

  const stats = payload.stats ?? {};
  const filteredCount = Number(stats.filteredCount ?? 0);
  return {
    rows, count: filteredCount, page, pageSize, actionSummary, inboxFacets, canSeeTeam: canSeeAll,
    totalPages: Math.max(1, Math.ceil(filteredCount / pageSize)),
    kpis: {
      active: Number(stats.active ?? 0), needsReply: Number(stats.needsReply ?? 0), needsInfo: Number(stats.needsInfo ?? 0),
      ready: Number(stats.ready ?? 0), evaluated: Number(stats.evaluated ?? 0), pending: Number(stats.pending ?? 0),
      newEvidence: Number(stats.newEvidence ?? 0), inquiries: Number(stats.inquiries ?? 0),
      followUps: Number(stats.followUps ?? 0), overdue: Number(stats.overdue ?? 0), dueToday: Number(stats.dueToday ?? 0),
      browsingHidden: Number(stats.browsingHidden ?? 0),
    },
  };
}

/** Look up one active inquiry independently of list filters. Keep the session's row access in effect. */
export async function readExactActiveInboundInquiry(rawId: string) {
  const id = clean(rawId);
  if (!inboundId.test(id)) return null;
  const workspace = await requireStark();
  const assignedUserId = inboundAssignmentScope(workspace, true);
  const db = await createClient();
  let query = db.from('lead_intake_staging')
    .select('*')
    .eq('organization_id', workspace.organization.id)
    .eq('id', id)
    .in('source_provider', SUPPORTED_PROVIDERS)
    .eq('sales_queue_suppressed', false)
    .is('bad_inquiry_at', null)
    .is('qualified_lead_id', null)
    .not('intake_status', 'in', ACTIVE_EXCLUSIONS);
  if (assignedUserId) query = query.eq('setu_assigned_user_id', assignedUserId);
  const { data, error } = await query.maybeSingle();
  // The staging table is not in the generated client schema.
  const row = data as (Record<string, unknown> & {
    id: string;
    qualification_score?: number | null;
    person_name?: string | null;
    contact_name?: string | null;
    company_name?: string | null;
    email?: string | null;
    full_phone_number?: string | null;
  }) | null;
  if (error || !row || row.id !== id.toLowerCase()) return null;
  const assessment = assessInteraktContact(contactFromRow(row), new Date(), evidenceFromRow(row));
  const provider = providerLabel(row.source_provider);
  const assignee = clean(row.setu_assigned_name || row.setu_assigned_email) || 'Unassigned';
  let followUpQuery = (db as any).from('inbound_follow_ups')
    .select('id,scheduled_at,notes,status,assigned_user_id')
    .eq('organization_id', workspace.organization.id)
    .eq('inbound_staging_id', row.id)
    .eq('status', 'scheduled');
  if (assignedUserId) followUpQuery = followUpQuery.eq('assigned_user_id', assignedUserId);
  const result = await followUpQuery.order('scheduled_at', { ascending: true })
    .order('id', { ascending: true }).limit(1).maybeSingle();
  const followUpUnavailable = Boolean(result.error);
  const followUp = followUpUnavailable ? null : result.data;
  return {
    ...row,
    follow_up_unavailable: followUpUnavailable,
    follow_up_id: followUp?.id ?? null,
    follow_up_scheduled_at: followUp?.scheduled_at ?? null,
    follow_up_notes: followUp?.notes ?? null,
    follow_up_status: followUp?.status ?? null,
    follow_up_assigned_user_id: followUp?.assigned_user_id ?? null,
    computed_score: row.qualification_score ?? assessment.score,
    computed_band: assessment.bandLabel,
    computed_source: `${provider} · ${assessment.source.label} · Assigned to ${assignee}`,
    lead_blockers: assessment.leadBlockers,
    later_enrichment: assessment.laterEnrichment,
  };
}

/** Converted records are available only as history, never as actionable queue records. */
export async function readLinkedInboundHistory(rawId: string) {
  const id = clean(rawId).toLowerCase();
  if (!inboundId.test(id)) return null;
  const workspace = await requireStark();
  const assignedUserId = inboundAssignmentScope(workspace);
  const db = await createClient();
  let query = db.from('lead_intake_staging').select('id,qualified_lead_id,person_name,contact_name')
    .eq('organization_id', workspace.organization.id).eq('id', id)
    .in('source_provider', SUPPORTED_PROVIDERS).not('qualified_lead_id', 'is', null);
  if (assignedUserId) query = query.eq('setu_assigned_user_id', assignedUserId);
  const { data, error } = await query.maybeSingle();
  const row = data as { id: string; qualified_lead_id: string; person_name: string | null; contact_name: string | null } | null;
  if (error || row?.id !== id || !inboundId.test(row.qualified_lead_id)) return null;
  const linked = await db.from('leads').select('id')
    .eq('organization_id', workspace.organization.id).eq('id', row.qualified_lead_id).maybeSingle();
  const visible = linked.data as { id: string } | null;
  if (linked.error || visible?.id !== row.qualified_lead_id) return null;
  return { id: row.id, customerName: row.person_name || row.contact_name || 'Customer',
    leadId: !linked.error && visible?.id === row.qualified_lead_id ? visible.id : null };
}
