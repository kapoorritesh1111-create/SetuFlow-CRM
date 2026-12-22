import 'server-only';

import { createHash } from 'node:crypto';

import { recordedInboundOperatorReply, type InboundActionMessage } from '@/features/integrations/interakt/actionable-queue';
import { readInboundActionCounts } from '@/features/integrations/interakt/inbound-workspace';
import { createClient } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/service-role';
import { getOrganizationVerticals } from '@/lib/verticals/capability';
import { getWorkspaceAccess } from '@/lib/workspace/auth';
import { isVerifiedPlatformSupport } from '@/lib/workspace/platform-support';
import { STARK_PACKMATE_ID } from '@/lib/quotes/stark-label-gst';
import { createPackagingIdentityLookup, normalizePackagingChannel, selectFirstPackagingWins, type PackagingMemberIdentity, type PackagingProfileIdentity, type PackagingWinTransition as AttributedWin } from './packaging-attribution';
import { summarizePackagingPipeline, type PackagingPipelineLead, type PackagingPipelineStage, type PackagingPipelineTransition } from './packaging-pipeline';
import { summarizePackagingFollowups, type PackagingFollowup } from './packaging-followups';
import { readStoredPackagingExtendedAmount, summarizePackagingQuotes, type PackagingQuoteRow, type PackagingQuoteVersion, type PackagingQuoteCommunication, type PackagingQuoteContract, type PackagingQuoteFamily, type PackagingQuoteLifecycleEvent } from './packaging-quotes';
import { canViewStarkSalesRatings, summarizeStarkSalesRatings } from './stark-sales-ratings';
import { summarizePackagingCurrentRoleActivity, summarizePackagingScorecard, type PackagingScorecardObservation } from './packaging-scorecard';
import { summarizePackagingMeetings, type PackagingMeetingLink, type PackagingMeetingRow } from './packaging-meetings';
import { assignedPackagingRestriction, resolvePackagingVisibility, type PackagingAssignedScope, type AssignedPackagingRestriction } from './packaging-record-scope';
import { summarizeCustomerInteractions, type LoggedCall } from './packaging-interactions';
import { buildPackagingTrendBuckets, type PackagingTrendBucket } from './packaging-trends';
import { packagingCalendarQueueHorizon, type PackagingDatePreset } from './packaging-dates';
import { parsePackagingReportRequest, type PackagingReportSearch } from './packaging-request';
import { applyPackagingFilters, matchesPackagingCommercialCohort, matchesPackagingPipelineCohort, parsePackagingFilters, selectPackagingFilteredEvidenceIds, selectPackagingOutcomeEvidence, supportsPackagingDetailFilters, supportsPackagingKpiFilter, unavailablePackagingFilter, type FilterOption, type FilterableFacts, type FilterableKpiFact, type PackagingFilterOptions, type PackagingFilterRequest, type PackagingFilters } from './packaging-filters';
import { assertKpiWindow, countPackagingKpis, firstPackagingWinFacts, readPackagingKpiPages, PACKAGING_KPI_KEYS, type PackagingKpiKey, type PackagingKpiFacts, type PackagingKpiWindow, type PackagingWinTransition, type TimedKpiFact } from './packaging-kpis';

type Id = { id: string };
type TimedRow = Id & { created_at: string; created_by: string | null };
type LeadKpiRow = TimedRow & { stage_id: string | null; inbound_intake_id?: string | null };
type QuoteKpiRow = TimedRow & { lead_id: string | null; status: string | null; current_version_id: string | null };
type InquiryRow = Id & { started_at: string; provider: string | null; qualified_lead_id: string | null; status: string | null };
type QualifiedRow = Id & { intake_id: string; qualified_lead_id: string | null; qualified_at: string | null; qualified_by: string | null; status: string | null; provider: string | null };
type LinkRow = Id & { qualified_lead_id: string | null };
type Source = 'leads' | 'quotes' | 'lead_intake_inquiries' | 'lead_intake_staging' | 'lead_stage_history' | 'pipelines' | 'calendar_events' | 'calendar_event_links' | 'organization_members' | 'lead_intake_messages' | 'communications' | 'contracts' | 'quote_lifecycle_events' | 'packaging_service_families' | 'lead_follow_ups' | 'inbound_follow_ups' | 'trade_event_entries' | 'orders';
type WindowFilter = { column: string; period: PackagingKpiWindow };
type WorkspaceAccess = Awaited<ReturnType<typeof getWorkspaceAccess>>;
type FirstWinReadBudget = { remaining: number; signal: AbortSignal };
type Scope = { organizationId: string; organizationName: string; canViewSalesRatings: boolean; allowExports: boolean; canViewTrade: boolean; canViewProduction: boolean; visibility: PackagingAssignedScope; db: Awaited<ReturnType<typeof createClient>>; readBudget?: FirstWinReadBudget };

function boundedRead<Q extends { abortSignal(signal: AbortSignal): Q }>(query: Q, budget?: FirstWinReadBudget): Q {
  if (!budget) return query;
  if (budget.signal.aborted || budget.remaining-- <= 0) throw new Error('First-win lookup exceeded its safe query budget.');
  return query.abortSignal(budget.signal);
}

async function authorizedScope(options: { workspace: WorkspaceAccess; budget: FirstWinReadBudget } | null = null, access?: 'stark-owner-dashboard'): Promise<Scope | null> {
  const workspace = options?.workspace ?? await getWorkspaceAccess();
  const organization = workspace.organization;
  if (!organization || !workspace.user) return null;
  const organizationId = organization.id;
  const member = workspace.membership as (NonNullable<WorkspaceAccess['membership']> & { is_internal_support?: boolean }) | null;
  const verifiedStarkOwnerDashboardSupport = access === 'stark-owner-dashboard'
    && organizationId === STARK_PACKMATE_ID && member?.organization_id === organizationId
    && member.user_id === workspace.user.id && member.is_active === true && member.is_internal_support === true
    && await isVerifiedPlatformSupport(workspace.user.id).catch(() => false);
  if (access === 'stark-owner-dashboard' && member?.is_internal_support === true && !verifiedStarkOwnerDashboardSupport) return null;
  // Never derive the org from a query parameter or the browser's report request.
  const visibility = resolvePackagingVisibility({
    organizationId, userId: workspace.user.id, membership: workspace.membership,
    roles: workspace.currentRoles, verifiedStarkOwnerDashboardSupport,
    configuredOrganizationIds: (process.env.SETU_PACKAGING_BI_ORGANIZATIONS ?? '').split(',').map(id => id.trim()).filter(Boolean),
  });
  if (!visibility || (options && visibility.tier !== 'corporate')) return null;

  const db = await createClient();
  const grantQuery = boundedRead(db.from('org_module_grants').select('module_key,enabled').eq('organization_id', organizationId).in('module_key', ['analytics', 'full_crm', 'orders_compliance', 'trade_show']), options?.budget) as unknown as PromiseLike<{ data: { module_key: string; enabled: boolean }[] | null; error: unknown }>;
  const exportQuery = !options
    ? db.from('client_entitlement_profiles').select('allow_exports').eq('organization_id', organizationId).maybeSingle() as unknown as PromiseLike<{ data: { allow_exports: boolean } | null; error: unknown }>
    : { data: null, error: null };
  const [verticals, grant, exports] = await Promise.all([getOrganizationVerticals(organizationId, db), grantQuery, exportQuery]);
  if (!verticals.packagingEnabled || grant.error || !['analytics', 'full_crm'].every(key => grant.data?.some(row => row.module_key === key && row.enabled === true))) return null;
  const authScope: PackagingAssignedScope = visibility;
  if (visibility.tier === 'assigned') {
    // Bootstrap only IDs with explicit current assignment; the guard validated UUIDs.
    const bootstrap = async (table: 'leads' | 'lead_intake_staging') => readPackagingKpiPages<Id>(async (after, size) => {
      let qry = (db as any).from(table).select('id').eq('organization_id', organizationId);
      qry = table === 'leads'
        ? qry.or('owner_user_id.eq.' + visibility.userId + ',coordinator_user_id.eq.' + visibility.userId)
        : qry.eq('setu_assigned_user_id', visibility.userId);
      if (after !== null) qry = qry.gt('id', after);
      const { data, error } = await qry.order('id', { ascending: true }).limit(size);
      if (error || !Array.isArray(data)) throw new Error('Assignment scope could not be verified.');
      return data as Id[];
    });
    const [leads, intake] = await Promise.allSettled([bootstrap('leads'), bootstrap('lead_intake_staging')]);
    if (leads.status !== 'fulfilled' || intake.status !== 'fulfilled') return null;
    authScope.leadIds = leads.value.map(row => row.id);
    authScope.intakeIds = intake.value.map(row => row.id);
  }
  return { db, organizationId, organizationName: organization.name, visibility: authScope,
    canViewSalesRatings: canViewStarkSalesRatings(organizationId, workspace.currentRoles,
      workspace.membership?.is_active === true, (workspace.membership as { is_internal_support?: boolean } | null)?.is_internal_support !== false), readBudget: options?.budget,
    canViewTrade: visibility.tier === 'corporate' && Boolean(grant.data?.some(row => row.module_key === 'trade_show' && row.enabled === true)),
    canViewProduction: visibility.tier === 'corporate' && Boolean(grant.data?.some(row => row.module_key === 'orders_compliance' && row.enabled === true)),
    allowExports: !verifiedStarkOwnerDashboardSupport && visibility.tier === 'corporate' && !exports.error && exports.data?.allow_exports === true };

}

async function readRows<T extends Id>(
  { db, organizationId, visibility, readBudget }: Scope,
  table: Source,
  columns: string,
  filters: { window?: WindowFilter; in?: { column: string; ids: string[] }; provider?: 'interakt'; eq?: { column: string; value: string | boolean }; notNull?: string } = {},
): Promise<T[]> {
  if (filters.in && filters.in.ids.length === 0) return [];
  const restriction = visibility.tier === 'assigned' ? assignedPackagingRestriction(table, visibility) : null;
  if (restriction?.kind === 'deny') {
    if (restriction.reason === 'no_assigned_records') return [];
    throw new Error('This fact source is not available in assigned-record scope.');
  }
  if (restriction && restriction.organizationId !== organizationId) throw new Error('Fact scope mismatch.');
  const selections: Array<Exclude<AssignedPackagingRestriction, { kind: 'deny' }> | null> = restriction?.kind === 'in'
    ? chunks(restriction.values).map(values => ({ ...restriction, values })) : [restriction];
  const rows: T[] = [];
  for (const selection of selections) {
    rows.push(...await readPackagingKpiPages(async (after, size) => {
      // These table and column identifiers are defined by this module, never accepted from a request.
      let query = (db as any).from(table).select(columns).eq('organization_id', organizationId);
      if (selection?.kind === 'in') query = query.in(selection.column, selection.values);
      else if (selection?.kind === 'eq') query = query.eq(selection.column, selection.value);
      if (filters.window) {
        const { column, period } = filters.window;
        if (period.startUtc !== null) query = query.gte(column, period.startUtc);
        query = query.lt(column, period.endUtc);
      }
      if (filters.in) query = query.in(filters.in.column, filters.in.ids);
      if (filters.provider) query = query.eq('provider', filters.provider);
      if (filters.eq) query = query.eq(filters.eq.column, filters.eq.value);
      if (filters.notNull) query = query.not(filters.notNull, 'is', null);
      if (after !== null) query = query.gt('id', after);
      const { data, error } = await boundedRead(query.order('id', { ascending: true }).limit(size), readBudget);
      if (error || !Array.isArray(data)) throw new Error('Unable to read packaging KPI fact source.');
      return data as T[];
    }));
  }
  return rows;

}

function chunks<T>(values: readonly T[], size = 80): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < values.length; i += size) result.push(values.slice(i, i + size));
  return result;
}

async function recordedWins(scope: Scope, period: PackagingKpiWindow, includeInbound = true) {
  const pipelineIds = (await readRows<Id>(scope, 'pipelines', 'id')).map(row => row.id);
  const winStageIds: string[] = [];
  for (const batch of chunks(pipelineIds)) {
    const { data, error } = await boundedRead((scope.db as any).from('pipeline_stages').select('id').in('pipeline_id', batch).eq('is_won', true)
      .order('id', { ascending: true }).limit(501), scope.readBudget);
    if (error || !Array.isArray(data) || data.length > 500) throw new Error('Unable to resolve winning stages safely.');
    winStageIds.push(...data.map((row: Id) => row.id));
  }
  const transitions: AttributedWin[] = [];
  for (const ids of chunks(winStageIds)) {
    // Pre-period wins are intentionally retained so reopened deals are not re-counted.
    const rows = await readRows<AttributedWin & { from_stage_id: string | null }>(scope, 'lead_stage_history',
      'id,organization_id,lead_id,changed_at,changed_by,from_stage_id', {
        in: { column: 'to_stage_id', ids }, window: { column: 'changed_at', period: { startUtc: null, endUtc: period.endUtc } },
      });
    const wonIds = new Set(winStageIds);
    transitions.push(...rows.map(row => ({ ...row, is_won: true, from_is_won: Boolean(row.from_stage_id && wonIds.has(row.from_stage_id)) })));
  }
  const evidence = selectFirstPackagingWins(scope.organizationId, transitions);
  const all = evidence.map(row => ({ id: row.lead_id, occurredAt: row.changed_at, actorId: row.changed_by, customerRecordId: row.lead_id }));
  if (!includeInbound) return { all, inbound: null, evidence };
  const periodFloor = period.startUtc === null ? -Infinity : Date.parse(period.startUtc);
  const selectedIds = all.filter(row => Date.parse(row.occurredAt) >= periodFloor).map(row => row.id);
  let inbound: FilterableKpiFact[] | null;
  try {
    const linked = new Set<string>();
    for (const ids of chunks(selectedIds)) {
      const batches = await Promise.all([
        readRows<LinkRow>(scope, 'lead_intake_inquiries', 'id,qualified_lead_id', { in: { column: 'qualified_lead_id', ids } }),
        readRows<LinkRow>(scope, 'lead_intake_staging', 'id,qualified_lead_id', { in: { column: 'qualified_lead_id', ids } }),
      ]);
      for (const batch of batches) for (const row of batch) if (row.qualified_lead_id) linked.add(row.qualified_lead_id);
    }
    inbound = all.filter(row => linked.has(row.id));
  } catch {
    inbound = null;
  }
  return { all, inbound, evidence };
}

async function available<T>(fn: () => Promise<T>): Promise<T | null> {
  try { return await fn(); } catch { return null; }
}

/** Authoritative server-only count base; UI receives aggregate counts, not histories/records. */
async function loadScopedPackagingKpiSummary(scope: Scope, current: PackagingKpiWindow, comparison: PackagingKpiWindow | null, filters: PackagingFilterRequest, trend?: { metric: PackagingKpiKey; buckets: PackagingTrendBucket[] }, includePeople = false) {
  assertKpiWindow(current);
  if (comparison) assertKpiWindow(comparison);

  const startUtc = !comparison ? current.startUtc
    : current.startUtc === null || comparison.startUtc === null ? null
      : Date.parse(current.startUtc) < Date.parse(comparison.startUtc) ? current.startUtc : comparison.startUtc;
  const endUtc = comparison && Date.parse(comparison.endUtc) > Date.parse(current.endUtc) ? comparison.endUtc : current.endUtc;
  const base = { startUtc, endUtc };

  const byCreation = { column: 'created_at', period: base };
  const supports = (key: PackagingKpiKey) => filters.ok && supportsPackagingKpiFilter(key, filters.filters);
  const [inquiries, leads, quotes, qualified, wins] = await Promise.all([
    supports('inquiriesStarted') ? available(() => readRows<InquiryRow>(scope, 'lead_intake_inquiries', 'id,started_at,provider,qualified_lead_id,status', { window: { column: 'started_at', period: base } })) : null,
    supports('opportunitiesCreated') ? available(() => readRows<LeadKpiRow>(scope, 'leads', 'id,created_at,created_by,stage_id,inbound_intake_id:industry_metadata->>intake_id', { window: byCreation })) : null,
    supports('quotesCreated') ? available(() => readRows<QuoteKpiRow>(scope, 'quotes', 'id,created_at,created_by,lead_id,status,current_version_id', { window: byCreation })) : null,
    supports('inboundQualified') ? available(() => readRows<QualifiedRow>(scope, 'lead_intake_inquiries', 'id,intake_id,qualified_lead_id,qualified_at,qualified_by,status,provider', {
      window: { column: 'qualified_at', period: base }, notNull: 'qualified_lead_id',
    })) : null,
    supports('salesWon') || supports('inboundSalesWon') ? available(() => recordedWins(scope, base)) : null,
  ]);
  const qualifiedFacts = qualified?.filter(row => row.status === 'qualified' || row.status === 'converted') ?? null;
  const selectedFamily = filters.ok ? filters.filters.productFamily : undefined;
  const productQuotes = selectedFamily && quotes
    ? await available(() => loadFrozenProductQuoteIds(scope, quotes, selectedFamily))
    : null;
  const filterable: FilterableFacts = {
    inquiriesStarted: inquiries?.map(row => ({
      id: row.id, occurredAt: row.started_at, provider: row.provider, customerRecordId: row.qualified_lead_id,
      stage: row.status ? { kind: 'inquiry', value: row.status.toLowerCase() } : undefined,
    })) ?? null,
    opportunitiesCreated: leads?.map(row => ({
      id: row.id, occurredAt: row.created_at, actorId: row.created_by, customerRecordId: row.id,
      stage: row.stage_id ? { kind: 'crm', value: row.stage_id } : undefined,
    })) ?? null,
    quotesCreated: selectedFamily && productQuotes === null ? null : quotes?.map(row => ({
      id: row.id, occurredAt: row.created_at, actorId: row.created_by, customerRecordId: row.lead_id,
      stage: row.status ? { kind: 'quotation', value: row.status.toLowerCase() } : undefined,
      productFamilyIds: selectedFamily && productQuotes?.has(row.id) ? [selectedFamily] : [],
    })) ?? null,
    inboundQualified: qualifiedFacts?.flatMap(row => row.qualified_at && row.qualified_lead_id ? [{
      id: row.qualified_lead_id, occurredAt: row.qualified_at, provider: row.provider,
      actorId: row.qualified_by, customerRecordId: row.qualified_lead_id,
      stage: row.status ? { kind: 'inquiry' as const, value: row.status.toLowerCase() } : undefined,
    }] : []) ?? null,
    salesWon: wins?.all ?? null, inboundSalesWon: wins?.inbound ?? null,
  };
  const facts = applyPackagingFilters(filterable, filters);
  function countTrend(period: PackagingKpiWindow, metric: PackagingKpiKey) {
    const rows = facts[metric];
    if (rows === null) return null;
    const min = period.startUtc === null ? -Infinity : Date.parse(period.startUtc);
    const max = Date.parse(period.endUtc);
    return new Set(rows.filter(row => {
      const at = Date.parse(row.occurredAt);
      return at >= min && at < max;
    }).map(row => row.id)).size;
  }
  const providerTotals = facts.inquiriesStarted ? new Map<string, { label: string; count: number }>() : null;
  const matchingInquiryIds = filters.active && facts.inquiriesStarted ? new Set(facts.inquiriesStarted.map(row => row.id)) : null;
  const currentFloor = current.startUtc === null ? -Infinity : Date.parse(current.startUtc);
  const currentCeiling = Date.parse(current.endUtc);
  for (const row of inquiries ?? []) {
    const at = Date.parse(row.started_at);
    if (!(at >= currentFloor && at < currentCeiling) || (matchingInquiryIds && !matchingInquiryIds.has(row.id))) continue;
    const provider = normalizePackagingChannel({ source_provider: row.provider }).provider;
    if (providerTotals) providerTotals.set(provider.key, { label: provider.label, count: 1 + (providerTotals.get(provider.key)?.count ?? 0) });
  }
  // The all-activity team report must not appear to reflect a narrowed cohort.
  const people = includePeople && !filters.active ? await available(() => loadPackagingPeople(scope, current, { leads, quotes, qualified: qualifiedFacts, wins })) : null;
  return { facts, summary: {
    scorecard: people?.all ?? null,
    inboundScorecard: people?.inbound ?? null,
    inboundWorkload: people?.workload ?? null,
    inboundReplyNow: people?.replyNow ?? null,
    providers: providerTotals ? [...providerTotals.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)) : null,
    current: countPackagingKpis(facts, current),
    comparison: comparison ? countPackagingKpis(facts, comparison) : null,
    trend: trend ? {
      metric: trend.metric,
      points: trend.buckets.map(bucket => ({
        label: bucket.label,
        current: countTrend(bucket.current, trend.metric),
        comparison: bucket.comparison ? countTrend(bucket.comparison, trend.metric) : null,
      })),
    } : null,
  } };
}

type PeopleSources = { leads: LeadKpiRow[] | null; quotes: TimedRow[] | null; qualified: QualifiedRow[] | null; wins: Awaited<ReturnType<typeof recordedWins>> | null };
type MemberRow = PackagingMemberIdentity & Id & { is_internal_support: boolean | null };
type InboundActivityRow = Id & { intake_id: string; sent_at: string; event_type: string; actor: string | null; disposition: string | null };

async function resolveReportIdentity(scope: Scope, members: readonly MemberRow[]) {
  const profiles: PackagingProfileIdentity[] = [];
  for (const ids of chunks(members.map(member => member.user_id).filter(Boolean))) {
    const { data, error } = await (scope.db as any).from('profiles').select('id,full_name').in('id', ids);
    if (!error && Array.isArray(data)) profiles.push(...data);
  }
  return createPackagingIdentityLookup(scope.organizationId, members, profiles);
}

async function readCompletedInboundMeetings(scope: Scope) {
  type Completed = Id & {
    status: string | null; created_by: string | null; completed_at: string | null; status_at: string | null;
    status_actor: string | null; booking_type: string | null; sales: string | null;
  };
  const [events, links] = await Promise.all([
    readRows<Completed>(scope, 'calendar_events',
      'id,status,created_by,completed_at:meeting_metadata->>completed_at,status_at:meeting_metadata->>status_updated_at,status_actor:meeting_metadata->>status_updated_by,booking_type:meeting_metadata->>booking_type,sales:meeting_metadata->>sales_meeting',
      { eq: { column:'meeting_metadata->>meeting_status',value:'completed' } }),
    readRows<Id & { event_id: string }>(scope, 'calendar_event_links', 'id,event_id',
      { eq: {column:'entity_type',value:'inbound_lead'} }),
  ]);
  const linked = new Set(links.map(row => row.event_id));
  return events.flatMap(row => {
    if (!linked.has(row.id) || row.sales !== 'true' || ['cancelled','canceled'].includes(row.status ?? '')) return [];
    const at = row.status_at ?? row.completed_at;
    if (!at) return [];
    return [{ id: row.id, at, actor: row.status_actor ?? (row.booking_type === 'walk_in' ? row.created_by : null) }];
  });
}

async function loadPackagingPeople(scope: Scope, period: PackagingKpiWindow, { leads, quotes, qualified, wins }: PeopleSources) {
  const [members, activities, actionCounts, outboundEvents, completedMeetings] = await Promise.all([
    readRows<MemberRow>(scope, 'organization_members', 'id,organization_id,user_id,display_name,is_active,is_internal_support'),
    available(() => readRows<InboundActivityRow>(scope, 'lead_intake_messages', 'id,intake_id,sent_at,event_type,actor:message_payload->>actor_user_id,disposition:message_payload->>disposition', {
      window: { column: 'sent_at', period }, in: { column: 'event_type', ids: ['call_logged','follow_up_completed','internal_note','inbound_manual_review','inbound_manual_review_cleared'] },
    })),
    scope.visibility.tier === 'corporate' ? available(readInboundActionCounts) : null,
    available(() => readRows<InboundActionMessage>(scope, 'lead_intake_messages',
      'id,organization_id,intake_id,provider,event_type,direction,actor_type,status,sent_at,external_message_id,callback_data', {
        window: { column: 'sent_at', period }, in: { column: 'event_type', ids: ['message_api_send_requested','message_api_sent','message_api_delivered','message_api_read'] },
      })),
    available(() => readCompletedInboundMeetings(scope)),

  ]);
  const calls = activities?.filter(row => row.event_type === 'call_logged');
  const completedFollowUps = activities?.filter(row => row.event_type === 'follow_up_completed');
  const observation = (id: string, occurredAt: string, userId: string | null, origin?: 'inbound', subjectId?: string): PackagingScorecardObservation =>
    ({ organizationId: scope.organizationId, id, occurredAt, userId, origin, subjectId });
  const linked = wins?.inbound ? new Set(wins.inbound.map(fact => fact.id)) : null;
  const identity = await resolveReportIdentity(scope, members);
  const supportUserIds = new Set(members.filter(member => member.is_internal_support).map(member => member.user_id));
  const common = { organizationId: scope.organizationId, period, resolveIdentity: identity, supportUserIds };
  // Same provider message may appear as sent, delivered and read. Deduplicate
  // the stable provider ID before counting, and keep conflicting actors unattributed.
  const replies = new Map<string, PackagingScorecardObservation>();
  for (const row of outboundEvents ?? []) {
    const fact = recordedInboundOperatorReply(row);
    if (!fact) continue;
    const previous = replies.get(fact.messageId);
    const next = observation(fact.messageId, fact.at, fact.userId, 'inbound', row.intake_id);
    if (!previous) replies.set(fact.messageId, next);
    else {
      if (previous.occurredAt > fact.at) previous.occurredAt = fact.at;
      if (previous.userId !== fact.userId) previous.userId = null;
    }
  }
  const humanReplies = outboundEvents === null ? null : [...replies.values()];
  const connected = calls?.filter(row => row.disposition?.trim().toLowerCase() === 'connected') ?? null;
  const workFacts = activities?.map(row => observation('activity:' + row.id, row.sent_at, row.actor, 'inbound', row.intake_id)) ?? null;
  const contactFacts = connected?.map(row => observation('call:' + row.id, row.sent_at, row.actor, 'inbound', row.intake_id)) ?? null;
  const qualifiedIntakesByLead = new Map<string, Set<string>>();
  for (const row of qualified ?? []) {
    if (!row.qualified_lead_id || !row.intake_id) continue;
    const intakes = qualifiedIntakesByLead.get(row.qualified_lead_id) ?? new Set<string>();
    intakes.add(row.intake_id);
    qualifiedIntakesByLead.set(row.qualified_lead_id, intakes);
  }
  const inboundEvents = {
    inquiryWorked: workFacts && humanReplies ? [...workFacts, ...humanReplies] : null,
    inquiryContacted: contactFacts && humanReplies ? [...contactFacts, ...humanReplies] : null,
    outboundMessage: humanReplies,
    meetingCompleted: completedMeetings?.map(row => observation(row.id, row.at, row.actor, 'inbound')) ?? null,
    inquiryConverted: qualified && leads ? leads.flatMap(row => row.inbound_intake_id && qualifiedIntakesByLead.get(row.id)?.has(row.inbound_intake_id)
      ? [observation(row.id, row.created_at, row.created_by, 'inbound', row.id)] : []) : null,
    inquiryQualified: qualified?.flatMap(row => row.qualified_at && row.qualified_lead_id
      ? [observation(row.id, row.qualified_at, row.qualified_by, 'inbound', row.qualified_lead_id)] : []) ?? null,
    callAttempted: calls?.map(row => observation(row.id, row.sent_at, row.actor, 'inbound')) ?? null,
    callConnected: calls?.filter(row => row.disposition?.trim().toLowerCase() === 'connected').map(row => observation(row.id, row.sent_at, row.actor, 'inbound')) ?? null,
    callUnanswered: calls?.filter(row => row.disposition?.trim().toLowerCase() === 'no answer').map(row => observation(row.id, row.sent_at, row.actor, 'inbound')) ?? null,
    followUpCompleted: completedFollowUps?.map(row => observation(row.id, row.sent_at, row.actor, 'inbound')) ?? null,
  };
  const firstWin = wins?.evidence.map(row => observation(row.id, row.changed_at, row.changed_by, linked?.has(row.lead_id) ? 'inbound' : undefined, row.lead_id)) ?? null;
  const workload = actionCounts?.workload?.map(row => ({
    label: row.userId ? identity(row.userId).label : 'Unassigned',
    internalSupport: row.userId !== null && supportUserIds.has(row.userId),
    assigned: row.assigned, pending: row.pending,
  })) ?? null;
  return {
    workload,
    replyNow: actionCounts?.counts.reply_now ?? null,
    all: summarizePackagingScorecard({ ...common, population: 'all', events: {
      ...inboundEvents, firstWin,
      crmCreated: leads?.map(row => observation(row.id, row.created_at, row.created_by)) ?? null,
      quoteCreated: quotes?.map(row => observation(row.id, row.created_at, row.created_by)) ?? null,
    } }),
    inbound: scope.visibility.tier === 'corporate' ? summarizePackagingScorecard({
      ...common, population: 'inbound', events: { ...inboundEvents, firstWin: linked ? firstWin : null },
    }) : null,
  };
}

async function loadPackagingPipelineReport(scope: Scope, period: PackagingKpiWindow, now: Date, filters: PackagingFilters = {}) {
  const [pipelines, leads, inquiries, intake, identity] = await Promise.all([
    readRows<Id>(scope, 'pipelines', 'id'),
    available(() => readRows<PackagingPipelineLead>(scope, 'leads',
      'id,organization_id,pipeline_id,stage_id,created_at,updated_at,owner_user_id,coordinator_user_id,deal_value,deal_currency')),
    available(() => readRows<LinkRow>(scope, 'lead_intake_inquiries', 'id,qualified_lead_id', { notNull: 'qualified_lead_id' })),
    available(() => readRows<LinkRow>(scope, 'lead_intake_staging', 'id,qualified_lead_id', { notNull: 'qualified_lead_id' })),
    available(async () => resolveReportIdentity(scope, await readRows<MemberRow>(scope, 'organization_members',
      'id,organization_id,user_id,display_name,is_active,is_internal_support'))),
  ]);
  const stages = await available(async () => {
    const found: PackagingPipelineStage[] = [];
    for (const ids of chunks(pipelines.map(row => row.id))) {
      found.push(...await readPackagingKpiPages(async (after, size) => {
        let q = (scope.db as any).from('pipeline_stages').select('id,pipeline_id,name,sort_order,is_closed,is_won,is_lost').in('pipeline_id', ids);
        if (after !== null) q = q.gt('id', after);
        const { data, error } = await q.order('id', { ascending: true }).limit(size);
        if (error || !Array.isArray(data)) throw new Error('Pipeline stages are unavailable.');
        return data as PackagingPipelineStage[];
      }));
    }
    return found;
  });
  const transitions = stages ? await available(async () => {
    const result: PackagingPipelineTransition[] = [];
    for (const ids of chunks(stages.filter(stage => stage.is_won || stage.is_lost).map(stage => stage.id))) {
      result.push(...await readRows<PackagingPipelineTransition>(scope, 'lead_stage_history',
        'id,organization_id,lead_id,from_stage_id,to_stage_id,changed_at,changed_by,note', {
          in: { column: 'to_stage_id', ids }, window: { column: 'changed_at', period: { startUtc: null, endUtc: period.endUtc } },
        }));
    }
    return result;
  }) : null;
  const inboundLinkedLeadIds = inquiries && intake ? new Set([...inquiries, ...intake].flatMap(row => row.qualified_lead_id ? [row.qualified_lead_id] : [])) : null;
  const data = summarizePackagingPipeline({ organizationId: scope.organizationId, period, asOfUtc: now.toISOString(), leads: leads?.filter(row => matchesPackagingPipelineCohort(row, filters)) ?? null, stages, transitions, inboundLinkedLeadIds });
  const named = (rows: {userId:string|null;count:number}[] | null) => rows?.map((row) => ({
    label: row.userId ? (identity?.(row.userId).label ?? 'Unknown user') : 'Not assigned',
    count: row.count,
  })) ?? null;
  return { ...data, currentOwnerRows: named(data.snapshot?.openByCurrentOwner ?? null),
    currentCoordinatorRows: named(data.snapshot?.openByCurrentCoordinator ?? null) };
}

type VersionLine = Id & {
  quote_version_id: string; display_currency: string; final_case_price: number | string | null;
  line_type: string | null; basis_applied: string | null; source: string | null; source_line_id: string | null;
  frozen_family_id: string | null;
  spec_width?: string | null; spec_height?: string | null; construction_name?: string | null; supply_form?: string | null;
  min_run_m?: string | null; quoted_quantity?: string | null; quantity_unit?: string | null;
};
type PricingContext = Id & { quote_version_id: string; v4: Record<string, { family_id?: string }> | null; v5: Record<string, { family_id?: string }> | null };
type MinimalQuote = PackagingQuoteRow & { lead_id: string | null; status: string | null; current_version_id: string | null; review_provider: string | null; review_at: string | null };
type MinimalComm = PackagingQuoteCommunication & { manual: string | null; delivery_mode: string | null; package_type: string | null; external_confirmed: string | null; provider_id: string | null };
type MinimalOutcome = PackagingQuoteLifecycleEvent & { next_status: string | null; version_id: string | null };

async function readQuoteChildren<T extends Id>(
  scope: Scope, table: 'quote_versions' | 'quote_version_line_items' | 'quote_pricing_snapshots',
  foreignColumn: 'id' | 'quote_version_id', authorityIds: readonly string[], columns: string,
): Promise<T[]> {
  const all: T[] = [];
  // The verified IDs are derived from authorized parent quotes, not input parameters.
  for (const idBatch of chunks([...new Set(authorityIds)])) {
    all.push(...await readPackagingKpiPages(async (after, size) => {
      let query = (scope.db as any).from(table).select(columns).in(foreignColumn, idBatch);
      if (after !== null) query = query.gt('id', after);
      const result = await query.order('id', { ascending: true }).limit(size);
      if (result.error || !Array.isArray(result.data)) throw new Error('Commercial version evidence could not be read.');
      return result.data as T[];
    }));
  }
  return all;
}

/** Product matching uses frozen quote-version evidence, not mutable catalog text. */
async function loadFrozenProductQuoteIds(scope: Scope, quotes: readonly Pick<QuoteKpiRow, 'id'|'current_version_id'>[], familyId: string) {
  const parentByVersion = new Map(quotes.flatMap(quote => quote.current_version_id ? [[quote.current_version_id, quote.id] as const] : []));
  const versionIds = [...parentByVersion.keys()];
  const [versions, lines, snapshots] = await Promise.all([
    readQuoteChildren<Id & { quote_id: string }>(scope, 'quote_versions', 'id', versionIds, 'id,quote_id'),
    readQuoteChildren<VersionLine>(scope, 'quote_version_line_items', 'quote_version_id', versionIds,
      'id,quote_version_id,line_type,basis_applied,source:calculation_meta->>source,source_line_id:calculation_meta->>source_quote_line_id,frozen_family_id:calculation_meta->input_snapshot->>family_id'),
    readQuoteChildren<PricingContext>(scope, 'quote_pricing_snapshots', 'quote_version_id', versionIds,
      'id,quote_version_id,v4:quote_context->packaging_pricing_v4,v5:quote_context->packaging_pricing_v5'),
  ]);
  const verified = new Map(versions.flatMap(version => parentByVersion.get(version.id) === version.quote_id ? [[version.id, version.quote_id] as const] : []));
  const byVersion = new Map(snapshots.map(snapshot => [snapshot.quote_version_id, snapshot]));
  return new Set(lines.flatMap(line => {
    const quoteId = verified.get(line.quote_version_id);
    if (!quoteId || line.basis_applied === 'service_fee' || line.source === 'packaging_pricing_v4_charge' || line.line_type === 'charge') return [];
    const context = byVersion.get(line.quote_version_id);
    const key = line.source_line_id ?? '';
    const frozenId = line.frozen_family_id ?? context?.v5?.[key]?.family_id ?? context?.v4?.[key]?.family_id;
    return frozenId === familyId ? [quoteId] : [];
  }));
}

async function loadPackagingCommercialReport(scope: Scope, period: PackagingKpiWindow, now: Date, filters: PackagingFilters = {}, sendingOnly = false, compareSends?: PackagingKpiWindow | null) {
  const createdThroughNow = { startUtc: null, endUtc: now.toISOString() };
  const [allParents, commRows, contracts, lifecycleRows, families] = await Promise.all([
    readRows<MinimalQuote>(scope, 'quotes',
      'id,organization_id,lead_id,status,created_at,updated_at,sent_at,archived_at,current_version_id,sent_version_id,accepted_version_id,review_provider:industry_metadata->>customer_review_provider_id,review_at:industry_metadata->>customer_review_sent_at',
      { window: { column: 'created_at', period: createdThroughNow } }),
    available(() => readRows<MinimalComm>(scope, 'communications',
      'id,organization_id,quote_id,related_entity,related_id,channel,direction,status,sent_at,created_at,provider_message_id,email_message_id,email_delivery_status,email_delivered_at,manual:metadata->>manual_send_required,delivery_mode:metadata->>delivery_mode,package_type:metadata->>package_type,external_confirmed:provider_payload->>external_delivery_confirmed,provider_id:provider_payload->>provider_id',
      { window: { column: 'created_at', period: createdThroughNow }, eq: { column: 'direction', value: 'outbound' } })),
    sendingOnly ? null : available(() => readRows<PackagingQuoteContract>(scope, 'contracts', 'id,organization_id,quote_id,accepted_quote_version_id,accepted_at', {
      window: { column: 'accepted_at', period },
    })),
    sendingOnly ? null : available(() => readRows<MinimalOutcome>(scope, 'quote_lifecycle_events',
      'id,organization_id,quote_id,event_type,outcome,created_at,next_status:metadata->>next_status,version_id:metadata->>quote_version_id', {
        window: { column: 'created_at', period }, eq: { column: 'outcome', value: 'accepted_handoff' },
      })),
    sendingOnly ? null : available(() => readRows<PackagingQuoteFamily>(scope, 'packaging_service_families', 'id,organization_id,name')),
  ]);
  const eligible = allParents.filter(row => matchesPackagingCommercialCohort(row, filters));
  const familyMatch = filters.productFamily ? await loadFrozenProductQuoteIds(scope, eligible, filters.productFamily) : null;
  const parents = familyMatch ? eligible.filter(row => familyMatch.has(row.id)) : eligible;
  const start = period.startUtc === null ? -Infinity : Date.parse(period.startUtc);
  const end = Date.parse(period.endUtc);
  const quotesById = new Map(parents.map(row => [row.id, row]));
  const acceptedQuoteIds = new Set([...(contracts ?? []).map(row => row.quote_id), ...(lifecycleRows ?? []).map(row => row.quote_id)]);
  const versionIds = new Set<string>();
  for (const row of parents) {
    const created = Date.parse(row.created_at ?? '');
    if (created >= start && created < end && row.current_version_id) versionIds.add(row.current_version_id);
    if (acceptedQuoteIds.has(row.id) && row.accepted_version_id) versionIds.add(row.accepted_version_id);
  }
  const versions = sendingOnly ? null : await available(async () => (await readQuoteChildren<PackagingQuoteVersion>(
    scope, 'quote_versions', 'id', [...versionIds], 'id,quote_id,status,display_currency,total_line_count,created_at',
  )).filter(version => {
    const parent = quotesById.get(version.quote_id);
    return parent?.current_version_id === version.id || parent?.accepted_version_id === version.id;
  }));
  const [rawLines, contexts] = versions ? await Promise.all([
    available(() => readQuoteChildren<VersionLine>(scope, 'quote_version_line_items', 'quote_version_id', versions.map(row => row.id),
      'id,quote_version_id,display_currency,final_case_price,line_type,basis_applied,source:calculation_meta->>source,source_line_id:calculation_meta->>source_quote_line_id,frozen_family_id:calculation_meta->input_snapshot->>family_id,spec_width:calculation_meta->customer_requirement->>width_mm,spec_height:calculation_meta->customer_requirement->>height_mm,construction_name:calculation_meta->construction->>name,supply_form:calculation_meta->customer_requirement->>supply_form,min_run_m:calculation_meta->smart_moq->>minimum_run_length_m,quoted_quantity:calculation_meta->customer_requirement->>quantity,quantity_unit:calculation_meta->customer_requirement->>quantity_unit')),
    available(() => readQuoteChildren<PricingContext>(scope, 'quote_pricing_snapshots', 'quote_version_id', versions.map(row => row.id),
      'id,quote_version_id,v4:quote_context->packaging_pricing_v4,v5:quote_context->packaging_pricing_v5')),
  ]) : [null, null];
  const byVersion = new Map((contexts ?? []).map(row => [row.quote_version_id, row]));
  const membersOf = new Set((families ?? []).map(row => row.id));
  const normalizedQuotes = parents.map(row => ({
    ...row, industry_metadata: { customer_review_provider_id: row.review_provider, customer_review_sent_at: row.review_at },
  }));
  const normalizedCommunications = commRows?.map(row => ({
    ...row,
    metadata: { manual_send_required: row.manual === 'true', delivery_mode: row.delivery_mode, package_type: row.package_type },
    provider_payload: { provider_id: row.provider_id, external_delivery_confirmed: row.external_confirmed === null ? undefined : row.external_confirmed === 'true' },
  })) ?? null;
  const rollup = summarizePackagingQuotes({
    organizationId: scope.organizationId, period, nowUtc: now.toISOString(),
    quotes: normalizedQuotes,
    versions,
    versionLines: rawLines?.map(row => {
      const context = byVersion.get(row.quote_version_id);
      const key = row.source_line_id ?? '';
      const verifiedId = row.frozen_family_id ?? context?.v5?.[key]?.family_id ?? context?.v4?.[key]?.family_id;
      return {
        id: row.id, quote_version_id: row.quote_version_id, display_currency: row.display_currency,
        extended_amount: readStoredPackagingExtendedAmount({ final_case_price: row.final_case_price, calculation_meta: { source: row.source } }),
        packaging_family_id: verifiedId && membersOf.has(verifiedId) ? verifiedId : null,
        line_type: row.line_type,
        quantity: row.quoted_quantity,
        quantity_unit: row.quantity_unit ?? (row.supply_form?.endsWith('_pouch') ? 'pcs' : null),
        specification: { width: row.spec_width, height: row.spec_height, construction: row.construction_name,
          supplyForm: row.supply_form, minimumRunM: row.min_run_m },
        line_role: row.basis_applied === 'service_fee' || row.source === 'packaging_pricing_v4_charge' ? 'charge' : 'product',
      };
    }) ?? null,
    communications: normalizedCommunications,
    contracts,
    lifecycleEvents: lifecycleRows?.map(row => ({ ...row, metadata: { next_status: row.next_status, quote_version_id: row.version_id } })) ?? null,
    families,
  });
  // Compare the same evidence with the same filters, without rereading rows or using a
  // created/sent-status proxy for a provider-confirmed send.
  const previousConfirmedSendCount = compareSends && normalizedCommunications
    ? summarizePackagingQuotes({
        organizationId: scope.organizationId, period: compareSends, nowUtc: now.toISOString(),
        quotes: normalizedQuotes, communications: normalizedCommunications,
        contracts: null, lifecycleEvents: null, families: null, versions: null, versionLines: null,
      }).confirmedSendFacts?.length ?? null
    : null;
  return filters.productFamily
    ? { ...rollup, previousConfirmedSendCount, products: { ...rollup.products, rows: rollup.products.rows.filter(row => row.familyId === filters.productFamily) } }
    : { ...rollup, previousConfirmedSendCount };
}

/**
 * Read signed buyer outcomes bounded to the owner brief period. Existing workspace and
 * RLS authorization remains in force for records. An existing narrow service RPC
 * corroborates an immutable signed decision, without reading review tokens or PDFs.
 */
export async function loadStarkOwnerSalesRatings(period: PackagingKpiWindow) {
  const scope = await authorizedScope();
  if (!scope?.canViewSalesRatings || scope.visibility.tier !== 'corporate') return null;
  return available(async () => {
    const [members, contracts] = await Promise.all([
      readRows<MemberRow & { user_roles: { roles: { name: string } | null }[] }>(scope, 'organization_members',
        'id,organization_id,user_id,display_name,is_active,is_internal_support,user_roles!user_roles_organization_member_id_fkey(roles(name))',
        { eq: { column: 'is_active', value: true } }),
      readRows<PackagingQuoteContract>(scope, 'contracts', 'id,organization_id,quote_id,accepted_quote_version_id,accepted_at',
        { window: { column: 'accepted_at', period } }),
    ]);

    const eligibleMembers = members.filter(row => row.is_internal_support === false);
    const identity = createPackagingIdentityLookup(scope.organizationId, eligibleMembers);
    type Parent = Id & { organization_id: string; lead_id: string | null; quote_number: string | null;
      created_by: string | null; accepted_version_id: string | null };
    const parents = (await Promise.all(chunks([...new Set(contracts.map(row => row.quote_id))]).map(ids =>
      readRows<Parent>(scope, 'quotes', 'id,organization_id,lead_id,quote_number,created_by,accepted_version_id',
        { in: { column: 'id', ids } }),
    ))).flat();
    const parentByQuote = new Map(parents.map(parent => [parent.id, parent]));
    const contractsByQuote = new Map<string, PackagingQuoteContract>();
    for (const contract of contracts) {
      const parent = parentByQuote.get(contract.quote_id);
      if (!contract.accepted_at || !parent?.accepted_version_id || parent.accepted_version_id !== contract.accepted_quote_version_id) continue;
      const current = contractsByQuote.get(contract.quote_id);
      if (!current?.accepted_at || Date.parse(contract.accepted_at) < Date.parse(current.accepted_at)) {
        contractsByQuote.set(contract.quote_id, contract);
      }
    }
    const candidates = [...contractsByQuote.values()];
    // Fail closed rather than reporting partial totals if the owner-period check exceeds its budget.
    if (candidates.length > 500) throw new Error('Sales-rating evidence exceeded the owner-period query budget.');
    const service = candidates.length ? createServiceRoleClient() : null;
    if (candidates.length && !service) throw new Error('Signed quotation evidence is unavailable.');
    const confirmed: { quoteId: string; versionId: string; occurredAt: string }[] = [];
    for (const batch of chunks(candidates, 8)) {
      const checks = await Promise.all(batch.map(async contract => {
        // Normal RLS authorized the quote above. For a bound, accepted version,
        // this existing RPC returns an ID only when the archived buyer decision is approved.
        const { data, error } = await (service as any).rpc('app_s52_stark_quote_latest_issued_id', {
          p_organization_id: scope.organizationId, p_quote_id: contract.quote_id,
          p_quote_version_id: contract.accepted_quote_version_id,
        });
        if (error || !Array.isArray(data) || data.length > 1) throw new Error('Buyer approval could not be verified.');
        if (!data.length) return null;
        if (typeof data[0]?.issuance_id !== 'string' || !data[0].issuance_id) throw new Error('Buyer approval receipt was missing.');
        return { quoteId: contract.quote_id, versionId: contract.accepted_quote_version_id!, occurredAt: contract.accepted_at! };
      }));
      confirmed.push(...checks.filter(check => check !== null));
    }
    const acceptedIds = confirmed.map(item => item.versionId);
    const leadIds = [...new Set(parents.flatMap(row => row.lead_id ? [row.lead_id] : []))];
    const [leads, versions, versionLines] = await Promise.all([
      Promise.all(chunks(leadIds).map(ids =>
        readRows<Id & { company_name: string | null }>(scope, 'leads', 'id,company_name', { in: { column: 'id', ids } }),
      )).then(rows => rows.flat()),
      readQuoteChildren<Id & { quote_id: string; status: string; total_line_count: number | null; created_at: string }>(
        scope, 'quote_versions', 'id', acceptedIds, 'id,quote_id,status,total_line_count,created_at',
      ),
      readQuoteChildren<Id & { quote_version_id: string; line_type: string | null; basis_applied: string | null;
        source: string | null; final: string | null; base: string | null; original: string | null;
        currency: string | null; display_currency: string | null }>(
        scope, 'quote_version_line_items', 'quote_version_id', acceptedIds,
        'id,quote_version_id,line_type,basis_applied,display_currency,final:final_unit_price::text,source:calculation_meta->>source,base:catalog_price_snapshot->>base_price,original:catalog_price_snapshot->>unit_price,currency:catalog_price_snapshot->>currency',
      ),
    ]);
    const companyByLead = new Map(leads.map(row => [row.id, row.company_name]));
    return summarizeStarkSalesRatings({
      period,
      members: eligibleMembers.map(row => ({
        userId: row.user_id, label: identity(row.user_id).label,
        roles: (row.user_roles ?? []).flatMap(link => link.roles?.name ? [link.roles.name] : []),
      })),
      quotes: parents.map(row => ({
        id: row.id, organizationId: row.organization_id, creatorId: row.created_by, acceptedVersionId: row.accepted_version_id,
        quoteNumber: row.quote_number, companyName: (row.lead_id && companyByLead.get(row.lead_id)) || '',
      })),
      decisions: confirmed.map(row => ({
        organizationId: scope.organizationId, quoteId: row.quoteId, occurredAt: row.occurredAt, versionId: row.versionId,
        eventType: 'quote_outcome', outcome: 'accepted_handoff', actorType: 'customer',
        source: 'public_stark_issued_quote_review', decision: 'approved',
      })),
      versions: versions.map(row => ({
        id: row.id, quoteId: row.quote_id, status: row.status, createdAt: row.created_at, totalLines: row.total_line_count,
      })),
      lines: versionLines.map(row => ({
        id: row.id, versionId: row.quote_version_id, kind: row.line_type, basis: row.basis_applied, source: row.source,
        finalUnitPrice: row.final, adjustedBase: row.base, originalUnitPrice: row.original,
        snapshotCurrency: row.currency, displayCurrency: row.display_currency,
      })),
    });
  });
}

async function loadScopedPackagingMeetings(scope: Scope, period: PackagingKpiWindow, now: Date, timeZone: string) {
  const events = await readRows<PackagingMeetingRow>(scope, 'calendar_events',
    'id,organization_id,status,created_at,starts_at,ends_at,updated_at,cancelled_at,meeting_metadata',
    { eq: { column: 'meeting_metadata->>sales_meeting', value: 'true' } });
  const links = await available(async () => {
    const all: PackagingMeetingLink[] = [];
    for (const ids of chunks(events.map(event => event.id))) {
      all.push(...await readRows<PackagingMeetingLink & Id>(scope, 'calendar_event_links',
        'id,organization_id,event_id,entity_type',
        { in: { column: 'event_id', ids }, eq: { column: 'entity_type', value: 'inbound_lead' } }));
    }
    return all;
  });
  return summarizePackagingMeetings({ organizationId: scope.organizationId, events, links, period, nowUtc: now.toISOString(), ...packagingCalendarQueueHorizon(timeZone, now) });
}

async function loadEntitledOperations(scope: Scope, period: PackagingKpiWindow, productionOnly = false) {
  const [trade, production] = await Promise.all([
    scope.canViewTrade && !productionOnly ? available(async () => {
      const [captured, converted] = await Promise.all([
        readRows<Id & { duplicate_of_entry_id: string | null }>(scope, 'trade_event_entries', 'id,duplicate_of_entry_id', { window: { column: 'captured_at', period } }),
        readRows<Id & { converted_lead_id: string | null }>(scope, 'trade_event_entries', 'id,converted_lead_id', { window: { column: 'converted_at', period }, notNull: 'converted_lead_id' }),
      ]);
      return {
        captured: captured.filter(row => row.duplicate_of_entry_id === null).length,
        markedDuplicate: captured.filter(row => row.duplicate_of_entry_id !== null).length,
        converted: new Set(converted.flatMap(row => row.converted_lead_id ? [row.converted_lead_id] : [])).size,
      };
    }) : null,
    scope.canViewProduction ? available(async () => {
      const [opened, completed] = await Promise.all([
        readRows<Id>(scope, 'orders', 'id', { window: { column: 'created_at', period } }),
        readRows<Id>(scope, 'orders', 'id', { window: { column: 'completed_at', period } }),
      ]);
      return { opened: opened.length, completed: completed.length };
    }) : null,
  ]);
  return { enabledTrade: scope.canViewTrade && !productionOnly, enabledProduction: scope.canViewProduction, trade, production };
}

async function loadPackagingFilterOptions(scope: Scope): Promise<PackagingFilterOptions> {
  if (scope.visibility.tier === 'assigned') {
    return { employees: [{ value: scope.visibility.userId, label: 'My recorded activity' }], productFamilies: null, crmStages: null, recentCustomers: null };
  }
  const cleanOptions = (options: FilterOption[]) => [...new Map(options.map(option => [option.value, option])).values()]
    .sort((left, right) => left.label.localeCompare(right.label) || left.value.localeCompare(right.value));
  const [employees, productFamilies, crmStages, recentCustomers] = await Promise.all([
    available(async () => {
      const members = await readRows<MemberRow>(scope, 'organization_members', 'id,organization_id,user_id,display_name,is_active,is_internal_support');
      const label = createPackagingIdentityLookup(scope.organizationId, members);
      return cleanOptions(members.map(row => ({ value: row.user_id, label: label(row.user_id).label })));
    }),
    available(async () => cleanOptions((await readRows<PackagingQuoteFamily>(scope, 'packaging_service_families', 'id,organization_id,name'))
      .map(row => ({ value: row.id, label: row.name })))),
    available(async () => {
      const pipelines = await readRows<Id>(scope, 'pipelines', 'id');
      const rows: FilterOption[] = [];
      for (const ids of chunks(pipelines.map(row => row.id))) {
        const stages = await readPackagingKpiPages<Id & { name: string }>(async (after, size) => {
          let q = (scope.db as any).from('pipeline_stages').select('id,name').in('pipeline_id', ids);
          if (after !== null) q = q.gt('id', after);
          const { data, error } = await q.order('id', { ascending: true }).limit(size);
          if (error || !Array.isArray(data)) throw new Error('Pipeline stage filter options unavailable.');
          return data;
        });
        rows.push(...stages.map(stage => ({ value: stage.id, label: stage.name })));
      }
      return cleanOptions(rows);
    }),
    available(async () => {
      // Recent suggestions are a bounded convenience, not a customer master list.
      // The selected CRM record is independently looked up under the real report scope.
      const { data, error } = await (scope.db as any).from('leads').select('id,company_name')
        .eq('organization_id', scope.organizationId).not('company_name', 'is', null)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(50);
      if (error || !Array.isArray(data)) throw new Error('Recent CRM record choices unavailable.');
      return cleanOptions((data as (Id & { company_name: string })[]).flatMap(row => {
        const name = row.company_name?.trim().replace(/\s+/g, ' ');
        return name && !/@|https?:\/\/|^\+?[\d().\s-]+$/i.test(name)
          ? [{ value: row.id, label: name.slice(0, 70) + ' · ' + row.id.slice(0, 8) }] : [];
      }));
    }),
  ]);
  return { employees, productFamilies, crmStages, recentCustomers };
}

async function validatePackagingFilterScope(scope: Scope, request: PackagingFilterRequest, options: PackagingFilterOptions) {
  if (!request.ok) return request;
  const { employee, productFamily, stage, customer } = request.filters;
  if ((employee && !options.employees?.some(row => row.value === employee)) ||
      (productFamily && !options.productFamilies?.some(row => row.value === productFamily)) ||
      (stage?.kind === 'crm' && !options.crmStages?.some(row => row.value === stage.value))) {
    return unavailablePackagingFilter(request);
  }
  if (customer) {
    const rows = await available(() => readRows<Id>(scope, 'leads', 'id', { eq: { column: 'id', value: customer } }));
    if (!rows?.length) return unavailablePackagingFilter(request);
  }
  return request;
}

async function loadPackagingRecordEvidence(scope: Scope, period: PackagingKpiWindow, query?: PackagingReportSearch, facts?: PackagingKpiFacts, applyRecordFilters = false, confirmedQuoteSends: readonly TimedKpiFact[] | null = null) {
  const wanted = typeof query?.biEvidence === 'string' ? query.biEvidence : '';
  const dimension = wanted === 'leads' || wanted === 'quotes' || wanted === 'quoteSends' ? wanted : 'inquiries';
  const quoteDimension = dimension === 'quotes' || dimension === 'quoteSends';
  const metric = query?.biMetric;
  const outcomeMetric: 'inboundQualified' | 'salesWon' | 'inboundSalesWon' | null = dimension === 'leads' && (metric === 'inboundQualified' || metric === 'salesWon' || metric === 'inboundSalesWon') ? metric : null;
  const rawPage = typeof query?.biEvidencePage === 'string' && /^[0-9]{1,4}$/.test(query.biEvidencePage) ? Number(query.biEvidencePage) : 1;
  const page = Math.max(1, rawPage);
  const size = 20;
  const table = dimension === 'leads' ? 'leads' : quoteDimension ? 'quotes' : 'lead_intake_inquiries';
  const clock = dimension === 'inquiries' ? 'started_at' : 'created_at';
  // Evidence is intentionally aggregate-neutral: only a stable reference, date and label from the selected source.
  const columns = dimension === 'leads' ? 'id,created_at' : quoteDimension ? 'id,created_at,quote_number' : 'id,started_at,intake_id,provider';
  let filteredHasMore = false;
  let outcomeDates: Map<string,string> | null = null;
  const raw = await available(async () => {
    if (scope.visibility.tier === 'assigned') return null;
    const start = (page - 1) * size;
    if (dimension === 'quoteSends' || (facts && (applyRecordFilters || outcomeMetric))) {
      const key = dimension === 'inquiries' ? 'inquiriesStarted' : dimension === 'leads' ? 'opportunitiesCreated' : 'quotesCreated';
      const timed = dimension === 'quoteSends' || outcomeMetric;
      const outcomeEvidence = dimension === 'quoteSends'
        ? selectPackagingOutcomeEvidence(confirmedQuoteSends, period, page, size)
        : outcomeMetric ? selectPackagingOutcomeEvidence(facts?.[outcomeMetric] ?? null, period, page, size) : null;
      outcomeDates = outcomeEvidence?.dates ?? null;
      const evidencePage = timed ? outcomeEvidence : selectPackagingFilteredEvidenceIds(facts?.[key] ?? null, period, page, size);
      if (!evidencePage) return null;
      filteredHasMore = evidencePage.hasMore;
      const rows = await readRows<Id & { started_at?: string; created_at?: string; intake_id?: string; provider?: string; quote_number?: string }>(
        scope, table, columns, { in: { column: 'id', ids: evidencePage.ids } },
      );
      const byId = new Map(rows.map(row => [row.id, row]));
      return evidencePage.ids.flatMap(id => {
        const row = byId.get(id);
        return row ? [row] : [];
      });
    }
    let q = (scope.db as any).from(table).select(columns).eq('organization_id', scope.organizationId).lt(clock, period.endUtc);
    if (period.startUtc !== null) q = q.gte(clock, period.startUtc);
    const res = await q.order(clock, { ascending: false }).order('id', { ascending: false }).range(start, start + size);
    if (res.error || !Array.isArray(res.data)) throw new Error('Unable to load reporting evidence.');
    return res.data as Array<Id & { started_at?: string; created_at?: string; intake_id?: string; provider?: string; quote_number?: string }>;
  });
  return {
    dimension, outcomeMetric, page, hasMore: Boolean(raw && (filteredHasMore || raw.length > size)),
    rows: raw?.slice(0, size).map(row => ({
      id: row.id,
      timestamp: outcomeMetric || dimension === 'quoteSends' ? outcomeDates?.get(row.id) ?? '' : row.started_at ?? row.created_at ?? '',
      reference: quoteDimension ? row.quote_number ?? row.id.slice(0, 8) : row.id.slice(0, 8),
      context: dimension === 'inquiries' ? normalizePackagingChannel({ source_provider: row.provider }).provider.label : null,
      target: dimension === 'leads' ? '/leads/' + encodeURIComponent(row.id)
        : quoteDimension ? '/quotes?quoteId=' + encodeURIComponent(row.id)
        : dimension === 'inquiries' && row.intake_id ? '/leads/inbound?review=' + encodeURIComponent(row.intake_id) : null,
    })) ?? null,
  };
}

function packagingReportingConfig(organizationId: string) {
  // Configuration is per organization, never a guess from client input or server locale.
  const configText = process.env.SETU_PACKAGING_BI_REPORTING_CONFIG ?? '';
  let configured: unknown;
  try { configured = JSON.parse(configText); } catch { return null; }
  if (!configured || typeof configured !== 'object' || !Object.prototype.hasOwnProperty.call(configured, organizationId)) return null;
  const config = (configured as Record<string, { timeZone?: unknown; fiscalYearStartMonth?: unknown }>)[organizationId];
  if (!config || typeof config.timeZone !== 'string' || !config.timeZone) return null;
  return {
    timeZone: config.timeZone,
    fiscalYearStartMonth: typeof config.fiscalYearStartMonth === 'number' ? config.fiscalYearStartMonth : undefined,
  };
}

/** The same dated first-win fact and permission gate as the report, without its
 * unrelated datasets. Only complete, bounded reads can produce a count. */
export async function loadPackagingFirstWinCount(workspace: WorkspaceAccess, preset: PackagingDatePreset) {
  const organizationId = workspace.organization?.id;
  const config = organizationId ? packagingReportingConfig(organizationId) : null;
  if (!config) return null;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<null>(resolve => {
    timer = setTimeout(() => { controller.abort(); resolve(null); }, 3500);
  });
  try {
    return await Promise.race([expired, available(async () => {
      const request = parsePackagingReportRequest({ biPeriod: preset, biCompare: 'none' }, config);
      if (request.error || request.preset !== preset) return null;
      const scope = await authorizedScope({ workspace, budget: { remaining: 24, signal: controller.signal } });
      if (!scope || controller.signal.aborted) return null;
      const { all } = await recordedWins(scope, request.current, false);
      const value = countPackagingKpis({
        inquiriesStarted: null, opportunitiesCreated: null, quotesCreated: null,
        inboundQualified: null, inboundSalesWon: null, salesWon: all,
      }, request.current).salesWon;
      return value.status === 'available' ? { count: value.count, reportingTimeZone: config.timeZone } : null;
    })]);
  } finally {
    clearTimeout(timer);
  }
}

async function loadCustomerInteractions(scope: Scope, period: PackagingKpiWindow, buckets: PackagingTrendBucket[]) {
  const columns = 'id,organization_id,intake_id,provider,event_type,direction,actor_type,message_type,status,received_at,sent_at,external_message_id,callback_data';
  const [incoming, outgoing, calls] = await Promise.all([
    available(() => readRows<InboundActionMessage>(scope, 'lead_intake_messages', columns, {
      provider: 'interakt', window: { column: 'received_at', period }, eq: { column: 'event_type', value: 'message_received' },
    })),
    available(() => readRows<InboundActionMessage>(scope, 'lead_intake_messages', columns, {
      provider: 'interakt', window: { column: 'sent_at', period },
      in: { column: 'event_type', ids: ['message_api_send_requested', 'message_api_sent', 'message_api_delivered', 'message_api_read'] },
    })),
    available(() => readRows<LoggedCall>(scope, 'lead_intake_messages', 'id,organization_id,sent_at,disposition:message_payload->>disposition', {
      window: { column: 'sent_at', period }, eq: { column: 'event_type', value: 'call_logged' },
    })),
  ]);
  return summarizeCustomerInteractions(scope.organizationId, buckets, incoming, outgoing, calls);
}

export async function loadPackagingReport(query?: PackagingReportSearch, purpose: 'view' | 'export' = 'view', detail: 'commercial' | 'pipeline' | 'operations' | 'evidence' | 'dashboard' | 'mobile-dashboard' | 'owner-overview' | 'owner-people' | null = null, includeInteractions = false, access?: 'stark-owner-dashboard') {
  const scope = await authorizedScope(null, purpose === 'view' ? access : undefined);
  if (!scope || (purpose === 'export' && !scope.allowExports)) return null;
  const config = packagingReportingConfig(scope.organizationId);
  if (!config) return null;
  const now = new Date();
  let request: ReturnType<typeof parsePackagingReportRequest>;
  try { request = parsePackagingReportRequest(query, config, now); }
  catch { return null; }
  const requestedFilters = parsePackagingFilters(query);
  const filterOptions = purpose === 'view' || requestedFilters.active ? await loadPackagingFilterOptions(scope) : { employees: null, productFamilies: null, crmStages: null, recentCustomers: null };
  const filters = await validatePackagingFilterScope(scope, requestedFilters, filterOptions);
  const showCombined = !filters.active;
  const detailOmittedByFilters = (detail === 'commercial' || detail === 'pipeline' || detail === 'operations')
    && !supportsPackagingDetailFilters(detail, filters);
  const corporate = scope.visibility.tier === 'corporate';
  const startedFromSends = detail === 'evidence' && query?.biEvidence === 'quoteSends';
  const sendEvidenceAllowed = startedFromSends && supportsPackagingDetailFilters('commercial', filters);
  const liteCommercial = detail === 'mobile-dashboard' || sendEvidenceAllowed;
  const ownerDashboard = detail === 'dashboard' || detail === 'mobile-dashboard' || detail === 'owner-overview';
  const appliedDetailFilters = showCombined ? {} : filters.filters;
  const metricRequest = Array.isArray(query?.biMetric) ? query?.biMetric[0] : query?.biMetric;
  const metric = PACKAGING_KPI_KEYS.find(key => key === metricRequest) ?? 'inquiriesStarted';
  const buckets = purpose === 'view' ? buildPackagingTrendBuckets(request.current, request.comparison, config.timeZone) : [];
  const followup = async (table: 'lead_follow_ups' | 'inbound_follow_ups') => summarizePackagingFollowups(
    await available(() => readRows<PackagingFollowup>(scope, table, 'id,organization_id,scheduled_at,completed_at,status')),
    scope.organizationId, request.current, now.toISOString(),
  );
  const [loadedKpis, meetings, commercial, pipeline, followups, operations, interactions, currentRoleDirectory] = await Promise.all([
    loadScopedPackagingKpiSummary(scope, request.current, request.comparison, filters, buckets.length ? { metric, buckets } : undefined, purpose === 'view' && (detail === null || detail === 'owner-people')),
    showCombined && purpose === 'view' ? available(() => loadScopedPackagingMeetings(scope, request.current, now, config.timeZone as string)) : null,
    corporate && ((showCombined && ownerDashboard)
      || (detail === 'commercial' && !detailOmittedByFilters) || sendEvidenceAllowed)
      ? available(() => loadPackagingCommercialReport(scope, request.current, now, appliedDetailFilters, liteCommercial, detail === 'mobile-dashboard' || detail === 'owner-overview' ? request.comparison : null)) : null,
    corporate && ((showCombined && detail === 'dashboard') || (detail === 'pipeline' && !detailOmittedByFilters))
      ? available(() => loadPackagingPipelineReport(scope, request.current, now, appliedDetailFilters)) : null,
    showCombined && purpose === 'view' ? Promise.all([followup('lead_follow_ups'), followup('inbound_follow_ups')]) : null,
    showCombined && corporate && (detail === 'operations' || (ownerDashboard && scope.canViewProduction))
      ? loadEntitledOperations(scope, request.current, ownerDashboard) : null,
    includeInteractions && purpose === 'view' && corporate && scope.organizationId === 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'
      && showCombined && !request.error && buckets.length
      ? available(() => loadCustomerInteractions(scope, request.current, buckets)) : null,
    purpose === 'view' && detail === 'owner-people' && corporate && showCombined && !request.error
      ? available(() => readRows<Id & { user_id: string; is_internal_support: boolean | null; user_roles: { roles: { name: string } | null }[] | null }>(
        scope, 'organization_members', 'id,user_id,is_internal_support,user_roles!user_roles_organization_member_id_fkey(roles(name))',
        { eq: { column: 'is_active', value: true } },
      )) : null,
  ]);
  const evidence = purpose === 'view' && detail === 'evidence'
    ? await loadPackagingRecordEvidence(scope, request.current, query, loadedKpis.facts, filters.active, commercial?.confirmedSendFacts ?? null) : null;
  const currentRoleActivity = currentRoleDirectory?.length && loadedKpis.summary.scorecard
    ? summarizePackagingCurrentRoleActivity(loadedKpis.summary.scorecard, currentRoleDirectory.flatMap(row => row.is_internal_support === false
      ? [{ userId: row.user_id, roles: (row.user_roles ?? []).flatMap(role => role.roles?.name ? [role.roles.name] : []) }]
      : []))
    : null;
  return { request, summary: loadedKpis.summary, currentRoleActivity, interactions, filters, filterOptions, detailOmittedByFilters, meetings, commercial, pipeline, followups, operations, evidence, reportingTimeZone: config.timeZone, enabledOperations: scope.canViewTrade || scope.canViewProduction, organizationName: scope.organizationName, bookmarkOwnerKey: createHash('sha256').update(scope.organizationId + ':' + scope.visibility.userId).digest('hex'), assignedOnly: scope.visibility.tier === 'assigned', allowExports: scope.allowExports };
}
