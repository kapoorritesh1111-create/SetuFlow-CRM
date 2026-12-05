'use client';

import { GuruAvatar } from '@/components/ui/guru-avatar';
import { setSetuGuruWorkspaceContext } from '@/lib/setu-guru/page-context';

import Link from 'next/link';
import * as React from 'react';
import { useEffect, useMemo, useRef, useState, useTransition, type KeyboardEvent, type SVGProps } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { LeadDrawer } from '@/features/leads/components/lead-drawer';
import { subscribeQuickLeadDrawer } from '@/features/leads/lib/quick-lead-channel';
import LeadsFiltersPanel from '@/features/leads/components/LeadsFiltersPanel';
import { SavedViewsBar, ToolbarActionButton, ToolbarSearchInput, ToolbarStat } from '@/components/ui/workspace-toolbar';
import { WorkspaceState } from '@/components/ui/workspace-state';
import { StateMessage } from '@/components/ui/state-message';
import { NoticeToast } from '@/components/ui/notice-toast';
import { batchScheduleLeadFollowUps, batchMoveLeadsToStage, batchDeleteLeads, deleteLead, scheduleLeadFollowUp, completeLeadFollowUp, openOrCreateLeadQuoteDraft, saveLeadQuoteDraftPreview, recordLeadQuoteApprovalRequest, approveLeadQuoteAdjustment, rejectLeadQuoteAdjustment } from '@/features/leads/server/actions';
import { assignLeadCoordination } from '@/features/leads/server/coordination-actions';
import { markQuoteAsDirectOrder } from '@/features/quotes/server/actions';
import { getFollowUpBadgeClasses, getFollowUpLabel, getFollowUpVisualState } from '@/lib/lead-status';
import { computeLeadHealth, compareLeadHealthPriority } from '@/lib/lead-health';
import { JOURNEY_COPY, isPipelineInJourney, type LeadJourney } from '@/lib/journey';
import { PRODUCT_ROUTES } from '@/lib/product-contract';
import { formatDateTime } from '@/lib/utils';
import { navigateToLeadCommandCenter } from '@/lib/lead-command-center-navigation';
import { buildLeadCommercialReadiness, getPricingReadinessLabel, type LeadCommercialReadiness } from '@/lib/catalog-pricing-model';
import { buildLeadDocumentRequirementState, type DocumentRequirementRule, type LeadRequirementDocument } from '@/lib/document-requirements';
import { AlertTriangle, ArrowUpRight, BadgeCheck, CalendarCheck, CheckCircle, Clock, ExternalLink, Handshake, Package, Phone, Snowflake, Sparkles, Trophy, XCircle } from '@/features/leads/ui/lead-workspace-icons';
import { WorkspaceWorkflowShell } from '@/features/workspace/components/WorkspaceWorkflowShell';
import { CollapsiblePanel } from '@/components/ui/collapsible-panel';
import { workspaceInsetClass, workspaceTableShellClass } from '@/components/ui/workspace-surfaces';
import { buildTodayLayerState } from '@/features/workspace/today';
import { LeadTableRow, LeadTableHeader, type LeadTableRowProps } from '@/features/leads/ui/lead-table-row';
import { InlineCoverageResolverRuntime, openInlineCoverageResolver } from '@/components/shell/InlineCoverageResolverRuntime';
import type { LeadDrawerLead, LeadDrawerSavePayload, LeadsWorkspaceProps } from '@/features/leads/types/workspace';
import type {
  TodayFilterKey,
  TodayLayerState,
  WorkspaceMode
} from '@/features/workspace/types';

/* unchanged type definitions omitted for brevity in explanation, but keep them exactly from current file */
import type {
  Activity,
  ComplianceDefinition,
  ComplianceItem,
  Country,
  DrawerMode,
  FollowUp,
  FormState,
  IconComponent,
  LeadDocument,
  LeadOpenStep,
  LeadRow,
  Option,
  Pipeline,
  Price,
  PricingRule,
  Product,
  ProductCategory,
  Profile,
  Quote,
  QuoteLineItem,
  QuotePreviewSavePayload,
  QuoteVersion,
  Rfq,
  RfqLineItem,
  SavedView,
  SignalTone,
  SortMode,
  Stage,
  StageHistory,
  Variant,
} from "./leads-workspace-types";
import {
  QUOTE_ADJUSTMENT_OPTIONS,
  applyQuoteAdjustment,
  buildAiLeadBrief,
  countryCurrency,
  defaultQuoteQuantity,
  formatPreviewAmount,
  getHealthIcon,
  getHealthTone,
  getIncotermHelp,
  getReadinessTone,
  getStableFollowUpVisualState,
  getStageIcon,
  getStageTone,
  quoteAdjustmentDeltaPercent,
  uniqueCurrencyOptions,
  variantPackSummary,
  variantPricingUnit,
} from "./leads-workspace-helpers";

import { InlineLeadWorkspace, InlineCommandCenter } from '@/features/leads/components/workspace/LeadsCommandCenter';
import { LeadQueueStat, LeadMobileCard, LeadSpotlightCard } from '@/features/leads/components/workspace/LeadsListView';
import { StarkSalesWorkQueueTabs } from '@/features/sales-meetings/StarkSalesWorkQueueTabs';
import { matchesPlatformSearch } from '@/lib/search/platform-search';


export function SignalPill({ label, tone, icon: Icon }: { label: string; tone: SignalTone; icon: IconComponent }) {
  const classes =
    tone === 'blue'
      ? 'border-blue-100 bg-blue-50 text-blue-700'
      : tone === 'emerald'
        ? 'border-emerald-100 bg-emerald-50 text-emerald-700'
        : tone === 'amber'
          ? 'border-amber-100 bg-amber-50 text-amber-700'
          : tone === 'rose'
            ? 'border-rose-100 bg-rose-50 text-rose-700'
            : tone === 'violet'
              ? 'border-violet-100 bg-violet-50 text-violet-700'
              : 'border-slate-200 bg-slate-100 text-slate-700';

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${classes}`}>
      <Icon className="h-3.5 w-3.5" />
      {label}
    </span>
  );
}

type DrawerState = {
  open: boolean;
  mode: DrawerMode;
  leadId: string | null;
  initialStepId?: LeadOpenStep;
};

function getDefaultFollowUpLocalValue() {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setSeconds(0, 0);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function getPreferredTodayFilter(state?: TodayLayerState) {
  if (!state) return 'overdue' as TodayFilterKey;
  if (state.counts.overdue > 0) return 'overdue' as TodayFilterKey;
  if (state.counts.dueToday > 0) return 'due-today' as TodayFilterKey;
  if (state.counts.waiting > 0) return 'waiting' as TodayFilterKey;
  if (state.counts.blocked > 0) return 'blocked' as TodayFilterKey;
  return 'all-open' as TodayFilterKey;
}

export function getLeadInitials(companyName: string) {
  return companyName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

function labelForProfile(profile?: Profile) {
  if (!profile) return 'Unassigned';
  return profile.full_name ?? profile.username ?? 'Unassigned';
}

export function getLeadCommandCenterHref(leadId: string, initialStepId: LeadOpenStep = 'basics', mode?: string) {
  const focus = initialStepId === 'quotes' ? 'focus=commercial' : '';
  const modeParam = mode ? `mode=${encodeURIComponent(mode)}` : '';
  const query = [focus, modeParam].filter(Boolean).join('&');
  return `/leads/${leadId}${query ? `?${query}` : ''}`;
}


function normalizeContactNumber(value?: string | null) {
  const digits = String(value ?? '').replace(/[^0-9]/g, '');
  return digits.length >= 7 ? digits : '';
}

export function getLeadEmailHref(lead: Pick<LeadRow, 'email' | 'company_name' | 'contact_name'>) {
  const email = String(lead.email ?? '').trim();
  if (!email || !email.includes('@')) return '';
  const subject = `Follow-up from SETU Flow`;
  const greeting = lead.contact_name ? `Hi ${lead.contact_name},` : 'Hello,';
  const body = `${greeting}\n\nIt was good connecting with you. I am following up from SETU Flow regarding ${lead.company_name}.\n\nBest regards`;
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export function getLeadWhatsAppHref(lead: Pick<LeadRow, 'whatsapp_number' | 'phone' | 'company_name' | 'contact_name'>) {
  const number = normalizeContactNumber(lead.whatsapp_number || lead.phone);
  if (!number) return '';
  const greeting = lead.contact_name ? `Hi ${lead.contact_name},` : 'Hello,';
  const message = `${greeting}\n\nIt was good connecting with you. I am following up from SETU Flow regarding ${lead.company_name}.`;
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}

export function openLeadCommandCenter(router: ReturnType<typeof useRouter>, href: string) {
  navigateToLeadCommandCenter(router, href);
}

export function shouldIgnoreLeadNavigationTarget(target: EventTarget | null) {
  return target instanceof HTMLElement && Boolean(target.closest('a, button, input, select, textarea, label'));
}

export function handleLeadCommandCenterKeyDown(event: KeyboardEvent<HTMLElement>, router: ReturnType<typeof useRouter>, href: string) {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  openLeadCommandCenter(router, href);
}

export function LeadsWorkspace({
  currentUserId,
  coordinatorAssignments = {},
  canDelegateLeads = false,
  leads,
  stages,
  pipelines,
  nextSteps,
  tradeEvents,
  productCategories,
  products,
  packagingProductFilter,
  markets,
  profiles,
  countries,
  leadMarkets,
  leadProductInterests,
  followUps,
  activities,
  stageHistory = [],
  rfqs = [],
  quotes = [],
  quoteVersions = [],
  complianceItems = [],
  complianceDefinitions = [],
  documents = [],
  documentRequirementRules = [],
  variants = [],
  prices = [],
  pricingRules = [],
  initialLeadType = '',
  initialMode = 'all',
  initialTodayState,
  storageKey = 'leads-filters',
  canManageLeads = true,
  readOnlyMessage = null,
  isWorkspaceEmpty = false,
  initialQuickCapture = null,
  initialEventId = null,
  initialFastField = false,
  guidedTrialCoach = false,
}: LeadsWorkspaceProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [activeView, setActiveView] = React.useState<string>('list');
  const [activeLeadId, setActiveLeadId] = React.useState<string | null>(null);
  const [hydratedNowIso, setHydratedNowIso] = React.useState<string | null>(null);
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>(initialMode);
  const [todayFilter, setTodayFilter] = useState<TodayFilterKey>(initialTodayState?.activeFilter ?? getPreferredTodayFilter(initialTodayState));
  const [workspaceLeads, setWorkspaceLeads] = useState<LeadRow[]>(leads);
  const [workspaceLeadMarkets, setWorkspaceLeadMarkets] = useState<Array<{ lead_id: string; market_id: string }>>(leadMarkets);
  const [workspaceLeadProductInterests, setWorkspaceLeadProductInterests] = useState<Array<{ lead_id: string; product_id: string }>>(leadProductInterests);
  const [workspaceFollowUps, setWorkspaceFollowUps] = useState<FollowUp[]>(followUps);
  const [savedView, setSavedView] = useState<SavedView>(
    initialLeadType === 'buyer' ? 'buyers' : initialLeadType === 'supplier' ? 'suppliers' : 'all',
  );
  const [localSearch, setLocalSearch] = useState('');
  const [search, setSearch] = useState('');
  const [leadTypeFilter, setLeadTypeFilter] = useState<'' | LeadJourney>(initialLeadType);
  const [ownerId, setOwnerId] = useState('');
  const [pipelineIdFilter, setPipelineIdFilter] = useState('');
  const [stageIdFilter, setStageIdFilter] = useState('');
  const [countryIdFilter, setCountryIdFilter] = useState('');
  const [marketIdFilter, setMarketIdFilter] = useState('');
  const [productIdFilter, setProductIdFilter] = useState('');
  const [tradeEventFilter, setTradeEventFilter] = useState(initialEventId ?? '');
  const [sortMode, setSortMode] = useState<SortMode>('follow-up');
  // SF-18-099: Multi-sort rules
  type SortField = 'follow_up' | 'deal_value' | 'company_name' | 'priority_score' | 'created_at';
  type SortDirection = 'asc' | 'desc';
  type SortRule = { field: SortField; dir: SortDirection };
  const [sortRules, setSortRules] = useState<SortRule[]>([{ field: 'follow_up', dir: 'asc' }]);
  const [sortPopoverOpen, setSortPopoverOpen] = useState(false);
  // SF-18-094: Group banner collapse states
  const [criticalCollapsed, setCriticalCollapsed] = useState(false);
  const [todayCollapsed, setTodayCollapsed] = useState(false);
  const [needsFollowUpCollapsed, setNeedsFollowUpCollapsed] = useState(false);
  const [activeCollapsed, setActiveCollapsed] = useState(false);
  const [closedCollapsed, setClosedCollapsed] = useState(false);

  const SORT_FIELDS: Array<{ value: SortField; label: string }> = [
    { value: 'follow_up', label: 'Follow-up date' },
    { value: 'deal_value', label: 'Deal value' },
    { value: 'company_name', label: 'Company name' },
    { value: 'priority_score', label: 'Priority score' },
    { value: 'created_at', label: 'Created date' },
  ];
  const [showFilters, setShowFilters] = useState(false);
  // SF-18-100: Advanced filter state
  const [showAdvFilters, setShowAdvFilters] = useState(false);
  const [advDealMin, setAdvDealMin] = useState('');
  const [advDealMax, setAdvDealMax] = useState('');
  const [advFollowUpTiming, setAdvFollowUpTiming] = useState('');
  const [advHasQuote, setAdvHasQuote] = useState('');
  const [advSourceType, setAdvSourceType] = useState('');
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [coordinatorSelection, setCoordinatorSelection] = useState('');
  const [coordinationState, setCoordinationState] = useState<FormState>({});
  const [coordinationPending, startCoordinationTransition] = useTransition();
  const [batchFollowUpAt, setBatchFollowUpAt] = useState('');
  const [batchNextStepId, setBatchNextStepId] = useState('');
  const [batchState, setBatchState] = useState<FormState>({});
  const [batchStageId, setBatchStageId] = useState('');
  const [batchStageState, setBatchStageState] = useState<FormState>({});
  const [isBatchStagePending, startBatchStageTransition] = useTransition();
  const [deleteState, setDeleteState] = useState<FormState>({});
  const [isDeletePending, startDeleteTransition] = useTransition();
  const [drawerState, setDrawerState] = useState<DrawerState>({ open: Boolean(initialFastField && initialEventId), mode: 'quick', leadId: null, initialStepId: 'basics' });
  // Keep the initial capture payload alive after removing one-shot URL params.
  // router.replace triggers a server render where initialQuickCapture becomes null;
  // without this client snapshot the open drawer can lose its event prefill.
  const [quickCapturePrefill, setQuickCapturePrefill] = useState(initialQuickCapture);
  useEffect(() => {
    if (initialQuickCapture) setQuickCapturePrefill(initialQuickCapture);
  }, [initialQuickCapture]);
  const [spotlightLeadId, setSpotlightLeadId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(50);
  const [actionsExpanded, setActionsExpanded] = useState(false);
  const [isBatchPending, startBatchTransition] = useTransition();
  const [inlineActionState, setInlineActionState] = useState<FormState>({});
  const [inlineFollowUpAt, setInlineFollowUpAt] = useState('');
  const [isInlineActionPending, startInlineActionTransition] = useTransition();

  // getDefaultFollowUpLocalValue() calls new Date(), which produces a
  // different value on the server render vs. the client's first render —
  // exactly the hydration-mismatch pattern already worked around below via
  // hydratedNowIso. Populating it post-mount instead keeps this one safe too.
  useEffect(() => {
    setInlineFollowUpAt(getDefaultFollowUpLocalValue());
  }, []);

  useEffect(() => {
    const explicitMode = searchParams.get('mode');
    if (!explicitMode && !initialLeadType) {
      setWorkspaceMode('all');
      setLeadTypeFilter('');
      setSavedView('all');
      return;
    }
    setWorkspaceMode(initialMode);
    setLeadTypeFilter(initialLeadType);
    setSavedView(initialLeadType === 'buyer' ? 'buyers' : initialLeadType === 'supplier' ? 'suppliers' : 'all');
  }, [initialLeadType, initialMode, searchParams]);

  useEffect(() => {
    setTodayFilter(initialTodayState?.activeFilter ?? getPreferredTodayFilter(initialTodayState));
  }, [initialTodayState]);

  useEffect(() => {
    if (activeLeadId && workspaceLeads.some((lead) => lead.id === activeLeadId)) return;
    const fallbackLead = workspaceLeads[0] ?? null;
    setActiveLeadId(fallbackLead?.id ?? null);
    setSpotlightLeadId(fallbackLead?.id ?? null);
  }, [activeLeadId, workspaceLeads]);

  useEffect(() => {
    setTradeEventFilter(initialEventId ?? '');
  }, [initialEventId]);

  useEffect(() => {
    setWorkspaceLeads(leads);
  }, [leads]);

  useEffect(() => {
    setWorkspaceLeadMarkets(leadMarkets);
  }, [leadMarkets]);

  useEffect(() => {
    setWorkspaceLeadProductInterests(leadProductInterests);
  }, [leadProductInterests]);

  useEffect(() => {
    setWorkspaceFollowUps(followUps);
  }, [followUps]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const stored = localStorage.getItem(storageKey);
      if (!stored) return;
      const parsed = JSON.parse(stored);
      const explicitMode = searchParams.get('mode');
      const routeLockedView = initialLeadType === 'buyer' ? 'buyers' : initialLeadType === 'supplier' ? 'suppliers' : null;
      if (parsed.search) { setSearch(parsed.search); setLocalSearch(parsed.search); }
      if (routeLockedView) {
        setSavedView(routeLockedView);
        setLeadTypeFilter(initialLeadType);
      } else if (!explicitMode && !initialLeadType) {
        // Plain /leads must always reopen as All. Do not restore stale buyer/supplier filters.
        setWorkspaceMode('all');
        setSavedView('all');
        setLeadTypeFilter('');
      } else {
        if (parsed.savedView) setSavedView(parsed.savedView as SavedView);
        if (parsed.leadTypeFilter) setLeadTypeFilter(parsed.leadTypeFilter);
      }
      if (parsed.ownerId) setOwnerId(parsed.ownerId);
      if (parsed.pipelineIdFilter) setPipelineIdFilter(parsed.pipelineIdFilter);
      if (parsed.stageIdFilter) setStageIdFilter(parsed.stageIdFilter);
      if (parsed.countryIdFilter) setCountryIdFilter(parsed.countryIdFilter);
      if (parsed.marketIdFilter) setMarketIdFilter(parsed.marketIdFilter);
      if (parsed.productIdFilter) setProductIdFilter(parsed.productIdFilter);
      if (parsed.sortMode) setSortMode(parsed.sortMode as SortMode);
    } catch {}
  }, [initialLeadType, searchParams, storageKey]);

  // URL restore — runs once on mount only, then hands off to localSearch debounce
  const didRestoreFromUrl = useRef(false);
  useEffect(() => {
    if (didRestoreFromUrl.current) return;
    const q = searchParams.get('q') ?? '';
    if (q) { setLocalSearch(q); setSearch(q); }
    didRestoreFromUrl.current = true;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounce: only apply the search filter 350ms after the user stops typing
  useEffect(() => {
    const timer = setTimeout(() => setSearch(localSearch.trim()), 350);
    return () => clearTimeout(timer);
  }, [localSearch]);

  useEffect(() => {
    const params = new URLSearchParams(searchParams.toString());
    if (search.trim()) params.set('q', search.trim());
    else params.delete('q');
    if (workspaceMode === 'all') params.delete('mode');
    else params.set('mode', workspaceMode);
    const nextQuery = params.toString();
    const currentQuery = searchParams.toString();
    if (nextQuery !== currentQuery) {
      router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false });
    }
  // search (debounced) drives URL — not localSearch — preventing per-keystroke re-routes
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, router, search, workspaceMode]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const payload = {
      search,
      savedView,
      leadTypeFilter,
      ownerId,
      pipelineIdFilter,
      stageIdFilter,
      countryIdFilter,
      marketIdFilter,
      productIdFilter,
      sortMode,
    };
    try {
      localStorage.setItem(storageKey, JSON.stringify(payload));
    } catch {}
  }, [search, savedView, leadTypeFilter, ownerId, pipelineIdFilter, stageIdFilter, countryIdFilter, marketIdFilter, productIdFilter, sortMode, storageKey]);

  const activityMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of activities) {
      if (!item.lead_id) continue;
      const current = map.get(item.lead_id);
      if (!current || item.occurred_at > current) map.set(item.lead_id, item.occurred_at);
    }
    return map;
  }, [activities]);

  const stageHistoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of stageHistory) {
      if (!item.lead_id) continue;
      const current = map.get(item.lead_id);
      if (!current || item.changed_at > current) map.set(item.lead_id, item.changed_at);
    }
    return map;
  }, [stageHistory]);

  const stageMetaMap = useMemo(() => {
    const stageCounts = new Map<string, number>();
    for (const stage of stages) {
      stageCounts.set(stage.pipeline_id, (stageCounts.get(stage.pipeline_id) ?? 0) + 1);
    }
    return new Map(
      stages.map((stage) => [
        stage.id,
        {
          sortOrder: stage.sort_order,
          stageCount: stageCounts.get(stage.pipeline_id) ?? 0,
          isClosed: stage.is_closed,
          isWon: stage.is_won,
          isLost: stage.is_lost,
        },
      ]),
    );
  }, [stages]);

  const terminalStageIds = useMemo(
    () => new Set(stages.filter((stage) => stage.is_closed || stage.is_won || stage.is_lost).map((stage) => stage.id)),
    [stages],
  );
  const activeWorkLeads = useMemo(
    () => workspaceLeads.filter((lead) => !lead.stage_id || !terminalStageIds.has(lead.stage_id)),
    [terminalStageIds, workspaceLeads],
  );
  const complianceBlockedLeadIds = useMemo(() => {
    const resolved = new Set(['approved', 'complete', 'completed', 'waived', 'clear', 'resolved']);
    return new Set(complianceItems.filter((item) => !resolved.has(String(item.status ?? '').toLowerCase())).map((item) => item.lead_id));
  }, [complianceItems]);

  const readinessByLeadId = useMemo(() => {
    return new Map(
      workspaceLeads.map((lead) => {
        const linkedProductIds = new Set(workspaceLeadProductInterests.filter((item) => item.lead_id === lead.id).map((item) => item.product_id));
        const linkedMarketIds = workspaceLeadMarkets.filter((item) => item.lead_id === lead.id).map((item) => item.market_id);
        const linkedLeadDocuments = documents.filter((item) => item.related_entity === 'lead' && item.related_id === lead.id);
        const readiness = buildLeadCommercialReadiness({
          linkedProducts: products.filter((product) => linkedProductIds.has(product.id)).map((product) => ({ id: product.id })),
          variants,
          prices,
          rules: pricingRules,
          rfqLineItems: rfqs.filter((rfq) => rfq.lead_id === lead.id).flatMap((rfq) => rfq.lineItems ?? []),
          quoteLineItems: quotes.filter((quote) => quote.lead_id === lead.id).flatMap((quote) => quote.lineItems ?? []),
          complianceStatuses: complianceItems.filter((item) => item.lead_id === lead.id).map((item) => item.status),
        });
        const documentState = buildLeadDocumentRequirementState({
          rules: documentRequirementRules as DocumentRequirementRule[],
          leadType: lead.lead_type,
          marketIds: linkedMarketIds,
          productIds: Array.from(linkedProductIds),
          documents: linkedLeadDocuments,
          scope: 'quote_send',
        });
        const combinedReadiness: LeadCommercialReadiness = {
          ...readiness,
          blockerCount: readiness.blockerCount + documentState.blockerCount,
          blockerReasons: [...documentState.blockerReasons, ...readiness.blockerReasons],
        };
        return [lead.id, combinedReadiness] as [string, LeadCommercialReadiness];
      }),
    );
  }, [workspaceLeads, workspaceLeadMarkets, workspaceLeadProductInterests, products, documents, documentRequirementRules, variants, prices, pricingRules, rfqs, quotes, complianceItems]);


  const activeJourney = initialLeadType ? JOURNEY_COPY[initialLeadType] : null;
  const availablePipelines = useMemo(
    () =>
      !leadTypeFilter
        ? pipelines
        : pipelines.filter((pipeline) => isPipelineInJourney(pipeline.lead_type, leadTypeFilter)),
    [pipelines, leadTypeFilter],
  );

  const availableStages = useMemo(() => {
    if (!leadTypeFilter) return stages;
    const allowedPipelineIds = new Set(availablePipelines.map((pipeline) => pipeline.id));
    return stages.filter((stage) => allowedPipelineIds.has(stage.pipeline_id));
  }, [availablePipelines, leadTypeFilter, stages]);

  const selectedPipelines = useMemo(() => {
    const pipelineSet = new Set<string>();
    for (const leadId of selectedLeadIds) {
      const lead = leads.find((l) => l.id === leadId);
      if (lead?.pipeline_id) pipelineSet.add(lead.pipeline_id);
    }
    return Array.from(pipelineSet);
  }, [selectedLeadIds, leads]);

  const availableBatchStages = useMemo(() => {
    if (selectedPipelines.length === 1) {
      return availableStages.filter((stage) => stage.pipeline_id === selectedPipelines[0]);
    }
    return availableStages;
  }, [availableStages, selectedPipelines]);

  useEffect(() => {
    if (batchStageId && !availableBatchStages.some((stage) => stage.id === batchStageId)) {
      setBatchStageId('');
    }
  }, [availableBatchStages, batchStageId]);

  useEffect(() => {
    setBatchFollowUpAt(getDefaultFollowUpLocalValue());
    setBatchNextStepId(
      nextSteps.find((step) => step.name.toLowerCase() === 'send introduction')?.id ??
        nextSteps[0]?.id ??
        '',
    );
  }, [nextSteps]);

  useEffect(() => {
    setHydratedNowIso(new Date().toISOString());
  }, []);

  const stableNowIso = hydratedNowIso ?? initialTodayState?.updatedAtIso ?? '2026-04-24T00:00:00.000Z';

  useEffect(() => {
    setVisibleCount(50);
    setSelectedLeadIds((current) =>
      current.filter((leadId) => workspaceLeads.some((lead) => lead.id === leadId)),
    );
  }, [workspaceLeads]);

  useEffect(() => {
    setSpotlightLeadId((current) => current ?? workspaceLeads[0]?.id ?? null);
  }, [workspaceLeads]);

  const stageMap = useMemo(() => new Map(availableStages.map((stage) => [stage.id, stage.name])), [availableStages]);
  const nextStepMap = useMemo(() => new Map(nextSteps.map((step) => [step.id, step.name])), [nextSteps]);
  const ownerMap = useMemo(() => new Map(profiles.map((profile) => [profile.id, labelForProfile(profile)])), [profiles]);
  const tradeEventMap = useMemo(() => new Map(tradeEvents.map((event) => [event.id, event.name])), [tradeEvents]);

  const leadMarketsMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const item of workspaceLeadMarkets) {
      map.set(item.lead_id, [...(map.get(item.lead_id) ?? []), item.market_id]);
    }
    return map;
  }, [workspaceLeadMarkets]);

  const leadProductsMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const item of workspaceLeadProductInterests) {
      map.set(item.lead_id, [...(map.get(item.lead_id) ?? []), item.product_id]);
    }
    return map;
  }, [workspaceLeadProductInterests]);

  const filterProducts = packagingProductFilter?.choices ?? products;
  const productFilterLinks = useMemo(() => {
    if (!packagingProductFilter) return leadProductsMap;
    const mapped = new Map<string, string[]>();
    for (const row of packagingProductFilter.links) {
      mapped.set(row.lead_id, [...(mapped.get(row.lead_id) ?? []), row.product_id]);
    }
    return mapped;
  }, [packagingProductFilter, leadProductsMap]);
  useEffect(() => {
    if (packagingProductFilter && productIdFilter && !packagingProductFilter.choices.some(choice => choice.id === productIdFilter)) {
      setProductIdFilter('');
    }
  }, [packagingProductFilter, productIdFilter]);

  const savedViewsBase: Array<{ id: SavedView; label: string; description: string }> = activeJourney
    ? [
        { id: activeJourney.key === 'buyer' ? 'buyers' : 'suppliers', label: activeJourney.queueLabel, description: `${activeJourney.pluralLabel} only, with dedicated journey copy and defaults.` },
        { id: 'mine', label: `My ${activeJourney.pluralLabel}`, description: `Records assigned to the current operator inside the ${activeJourney.label.toLowerCase()} journey.` },
        { id: 'overdue', label: 'Overdue', description: `Urgent ${activeJourney.label.toLowerCase()} follow-ups that need immediate recovery.` },
        { id: 'today', label: 'Due Today', description: `${activeJourney.label} commitments due in the current working window.` },
        { id: 'trade-event', label: 'Trade Event', description: `${activeJourney.label} records tied to exhibitions, fairs, or field capture.` },
      ]
    : [
        { id: 'all', label: 'All Leads', description: 'Full commercial queue across buyer and supplier journeys.' },
        { id: 'mine', label: 'My Leads', description: 'Records assigned to the current operator.' },
        { id: 'overdue', label: 'Overdue', description: 'Follow-ups that need immediate recovery.' },
        { id: 'today', label: 'Due Today', description: 'Commitments due in the current working window.' },
        { id: 'trade-event', label: 'Trade Event', description: 'Leads tied to exhibitions, fairs, or field capture.' },
        { id: 'buyers', label: 'Buyers', description: 'Demand-side journey with buyer-specific context.' },
        { id: 'suppliers', label: 'Suppliers', description: 'Supply-side journey with supplier-specific context.' },
      ];

  const todayState = useMemo(() => buildTodayLayerState({
    mode: workspaceMode,
    activeFilter: todayFilter,
    nowIso: stableNowIso,
    leads: activeWorkLeads,
    activities,
    complianceItems,
  }), [activeWorkLeads, activities, complianceItems, stableNowIso, todayFilter, workspaceMode]);
  const todayLeadIdSet = useMemo(() => new Set(todayState.filteredLeadIds), [todayState.filteredLeadIds]);

  const preparedLeads = useMemo(() => {
    return workspaceLeads.filter((lead) => {
      const followUpState = getStableFollowUpVisualState(lead.next_follow_up_at, stableNowIso);
      const savedViewMatches = () => {
        if (savedView === 'all') return true;
        if (savedView === 'mine') return lead.owner_user_id === currentUserId;
        if (savedView === 'overdue') return followUpState === 'overdue';
        if (savedView === 'today') return followUpState === 'today';
        if (savedView === 'trade-event') return Boolean(lead.trade_event_id);
        if (savedView === 'buyers') return lead.lead_type === 'buyer';
        if (savedView === 'suppliers') return lead.lead_type === 'supplier';
        return true;
      };
      const terminalLead = Boolean(lead.stage_id && terminalStageIds.has(lead.stage_id));
      const explicitTerminalLookup = terminalLead && (Boolean(search.trim()) || stageIdFilter === lead.stage_id);
      if (terminalLead && !explicitTerminalLookup) return false;
      const matchesSavedView = terminalLead ? explicitTerminalLookup : savedViewMatches();

      const matchesSearch = matchesPlatformSearch(
        search,
        [lead.company_name, lead.contact_name, lead.email, lead.country, lead.source_label, lead.source_type],
        [lead.phone, lead.whatsapp_number],
      );

      const matchesPipeline = !pipelineIdFilter || lead.pipeline_id === pipelineIdFilter;
      const matchesStage = !stageIdFilter || lead.stage_id === stageIdFilter;
      const matchesCountry = !countryIdFilter || lead.country_id === countryIdFilter;
      const matchesMarket = !marketIdFilter || (leadMarketsMap.get(lead.id)?.includes(marketIdFilter) ?? false);
      const matchesProduct = !productIdFilter || (productFilterLinks.get(lead.id)?.includes(productIdFilter) ?? false);
      const matchesTradeEvent = !tradeEventFilter || lead.trade_event_id === tradeEventFilter;

      const matchesFilters =
        (!leadTypeFilter || lead.lead_type === leadTypeFilter) &&
        (!ownerId || lead.owner_user_id === ownerId) &&
        matchesPipeline &&
        matchesStage &&
        matchesCountry &&
        matchesMarket &&
        matchesProduct &&
        matchesTradeEvent;

      const matchesToday = terminalLead ? true : todayFilter === 'all-open' ? true : todayLeadIdSet.has(lead.id);
      // SF-18-100: Advanced filters
      const matchesAdvanced = (
        (!advDealMin || (lead.deal_value ?? 0) >= Number(advDealMin)) &&
        (!advDealMax || (lead.deal_value ?? 0) <= Number(advDealMax)) &&
        (!advFollowUpTiming || (() => {
          const fs = getStableFollowUpVisualState(lead.next_follow_up_at, stableNowIso);
          if (advFollowUpTiming === 'overdue') return fs === 'overdue';
          if (advFollowUpTiming === 'today') return fs === 'today';
          if (advFollowUpTiming === 'unscheduled') return !lead.next_follow_up_at;
          return true;
        })()) &&
        (!advSourceType || lead.source_type === advSourceType)
      );
      return matchesSavedView && matchesSearch && matchesFilters && matchesToday && matchesAdvanced;
    });
  }, [currentUserId, leadTypeFilter, ownerId, savedView, search, pipelineIdFilter, stageIdFilter, countryIdFilter, marketIdFilter, productIdFilter, tradeEventFilter, todayFilter, todayLeadIdSet, workspaceLeads, leadMarketsMap, productFilterLinks, stableNowIso, advDealMin, advDealMax, advFollowUpTiming, advSourceType, terminalStageIds]);

  // SF-18-101: Feed live context to Guru widget
  const overdueCountForGuru = preparedLeads.filter(l => getStableFollowUpVisualState(l.next_follow_up_at, stableNowIso) === 'overdue').length;
  const dueTodayCountForGuru = preparedLeads.filter(l => getStableFollowUpVisualState(l.next_follow_up_at, stableNowIso) === 'today').length;
  const revenueAtRiskForGuru = preparedLeads.filter(l => getStableFollowUpVisualState(l.next_follow_up_at, stableNowIso) === 'overdue').reduce((s, l) => s + (l.deal_value ?? 0), 0);
  useEffect(() => {
    setSetuGuruWorkspaceContext({
      totalLeads: activeWorkLeads.length,
      overdueLeads: overdueCountForGuru,
      dueTodayLeads: dueTodayCountForGuru,
      revenueAtRisk: revenueAtRiskForGuru,
      visibleLeadCount: preparedLeads.length,
      activeFilterCount: activeFilterChips.length,
      activeFilters: activeFilterChips.map(f => f.label),
      activeSorts: sortRules.map((r, i) => `${i + 1}: ${r.field.replace('_', ' ')} ${r.dir === 'asc' ? '↑' : '↓'}`),
    });
  }, [activeWorkLeads.length, overdueCountForGuru, dueTodayCountForGuru, revenueAtRiskForGuru, preparedLeads.length]);

  const sortedLeads = useMemo(() => {
    const items = [...preparedLeads];
    // SF-18-099: Apply multi-sort rules first if more than default
    if (sortRules.length > 1 || (sortRules[0] && sortRules[0].field !== 'follow_up')) {
      items.sort((a, b) => {
        for (const rule of sortRules) {
          let cmp = 0;
          if (rule.field === 'follow_up') {
            const av = a.next_follow_up_at ?? '9999'; const bv = b.next_follow_up_at ?? '9999';
            cmp = av < bv ? -1 : av > bv ? 1 : 0;
          } else if (rule.field === 'deal_value') {
            cmp = (a.deal_value ?? 0) - (b.deal_value ?? 0);
          } else if (rule.field === 'company_name') {
            cmp = a.company_name.localeCompare(b.company_name);
          } else if (rule.field === 'created_at') {
            cmp = (a.created_at ?? '').localeCompare(b.created_at ?? '');
          }
          if (rule.dir === 'desc') cmp = -cmp;
          if (cmp !== 0) return cmp;
        }
        return 0;
      });
      return items;
    }
    items.sort((left, right) => {
      if (sortMode === 'created') {
        return (right.created_at ?? '').localeCompare(left.created_at ?? '');
      }
      if (sortMode === 'company') {
        return left.company_name.localeCompare(right.company_name);
      }
      if (sortMode === 'health') {
        const leftStageMeta = left.stage_id ? stageMetaMap.get(left.stage_id) : null;
        const rightStageMeta = right.stage_id ? stageMetaMap.get(right.stage_id) : null;
        const leftHealth = computeLeadHealth({
          created_at: left.created_at,
          updated_at: left.updated_at,
          last_contacted_at: left.last_contacted_at,
          next_follow_up_at: left.next_follow_up_at,
          lastActivityAt: activityMap.get(left.id),
          lastStageChangeAt: stageHistoryMap.get(left.id),
          stageSortOrder: leftStageMeta?.sortOrder ?? null,
          stageCount: leftStageMeta?.stageCount ?? null,
          isClosedStage: leftStageMeta?.isClosed ?? null,
        });
        const rightHealth = computeLeadHealth({
          created_at: right.created_at,
          updated_at: right.updated_at,
          last_contacted_at: right.last_contacted_at,
          next_follow_up_at: right.next_follow_up_at,
          lastActivityAt: activityMap.get(right.id),
          lastStageChangeAt: stageHistoryMap.get(right.id),
          stageSortOrder: rightStageMeta?.sortOrder ?? null,
          stageCount: rightStageMeta?.stageCount ?? null,
          isClosedStage: rightStageMeta?.isClosed ?? null,
        });
        const healthComparison = compareLeadHealthPriority(leftHealth, rightHealth);
        if (healthComparison !== 0) return healthComparison;
      }
      const leftValue = left.next_follow_up_at ?? '9999-12-31T23:59:59.999Z';
      const rightValue = right.next_follow_up_at ?? '9999-12-31T23:59:59.999Z';
      const followUpComparison = leftValue.localeCompare(rightValue);
      if (followUpComparison !== 0) return followUpComparison;
      return (right.created_at ?? '').localeCompare(left.created_at ?? '');
    });
    return items;
  }, [activityMap, preparedLeads, sortMode, sortRules, stageHistoryMap, stageMetaMap]);

  const visibleLeads = useMemo(() => sortedLeads.slice(0, visibleCount), [sortedLeads, visibleCount]);

  useEffect(() => {
    setSelectedLeadIds((current) =>
      current.filter((leadId) => visibleLeads.some((lead) => lead.id === leadId)),
    );
  }, [visibleLeads]);

  useEffect(() => {
    if (!visibleLeads.length) {
      setSpotlightLeadId(null);
      return;
    }
    setSpotlightLeadId((current) =>
      current && visibleLeads.some((lead) => lead.id === current) ? current : visibleLeads[0]?.id ?? null,
    );
  }, [visibleLeads]);

  const summary = useMemo(
    () => ({
      overdue: sortedLeads.filter((lead) => getStableFollowUpVisualState(lead.next_follow_up_at, stableNowIso) === 'overdue').length,
      dueToday: sortedLeads.filter((lead) => getStableFollowUpVisualState(lead.next_follow_up_at, stableNowIso) === 'today').length,
      unassigned: sortedLeads.filter((lead) => !lead.owner_user_id).length,
      hot: sortedLeads.filter((lead) => {
        const health = computeLeadHealth({
          created_at: lead.created_at,
          updated_at: lead.updated_at,
          last_contacted_at: lead.last_contacted_at,
          next_follow_up_at: lead.next_follow_up_at,
          lastActivityAt: activityMap.get(lead.id),
          lastStageChangeAt: stageHistoryMap.get(lead.id),
          stageSortOrder: lead.stage_id ? stageMetaMap.get(lead.stage_id)?.sortOrder ?? null : null,
          stageCount: lead.stage_id ? stageMetaMap.get(lead.stage_id)?.stageCount ?? null : null,
          isClosedStage: lead.stage_id ? stageMetaMap.get(lead.stage_id)?.isClosed ?? null : null,
        });
        const readiness = readinessByLeadId.get(lead.id);
        return (health === 'fresh' || health === 'overdue') && (readiness?.pricingReadiness === 'ready' || (readiness?.blockerCount ?? 0) === 0);
      }).length,
      atRisk: sortedLeads.filter((lead) =>
        computeLeadHealth({
          created_at: lead.created_at,
          updated_at: lead.updated_at,
          last_contacted_at: lead.last_contacted_at,
          next_follow_up_at: lead.next_follow_up_at,
          lastActivityAt: activityMap.get(lead.id),
          lastStageChangeAt: stageHistoryMap.get(lead.id),
          stageSortOrder: lead.stage_id ? stageMetaMap.get(lead.stage_id)?.sortOrder ?? null : null,
          stageCount: lead.stage_id ? stageMetaMap.get(lead.stage_id)?.stageCount ?? null : null,
          isClosedStage: lead.stage_id ? stageMetaMap.get(lead.stage_id)?.isClosed ?? null : null,
        }).includes('at_risk'),
      ).length,
      pricingBlocked: sortedLeads.filter((lead) => {
        const readiness = readinessByLeadId.get(lead.id);
        return Boolean((readiness?.missingLinkedProductCount ?? 0) || (readiness?.missingRfqLineCount ?? 0) || (readiness?.missingQuoteLineCount ?? 0));
      }).length,
      blocked: sortedLeads.filter((lead) => (readinessByLeadId.get(lead.id)?.blockerCount ?? 0) > 0).length,
    }),
    [sortedLeads, activityMap, stageHistoryMap, stageMetaMap, readinessByLeadId, stableNowIso],
  );

  const todaysActions = useMemo(() => {
    return sortedLeads.filter((lead) => {
      const followUpState = getStableFollowUpVisualState(lead.next_follow_up_at, stableNowIso);
      return followUpState === 'overdue' || followUpState === 'today';
    });
  }, [sortedLeads, stableNowIso]);

  const actionPreview = useMemo(() => todaysActions.slice(0, actionsExpanded ? 10 : 3), [actionsExpanded, todaysActions]);

  const savedViews = useMemo(
    () =>
      savedViewsBase.map((view) => ({
        ...view,
        count: activeWorkLeads.filter((lead) => {
          const followUpState = getStableFollowUpVisualState(lead.next_follow_up_at, stableNowIso);
          return (
            view.id === 'all' ||
            (view.id === 'mine' && lead.owner_user_id === currentUserId) ||
            (view.id === 'overdue' && followUpState === 'overdue') ||
            (view.id === 'today' && followUpState === 'today') ||
            (view.id === 'trade-event' && Boolean(lead.trade_event_id)) ||
            (view.id === 'buyers' && lead.lead_type === 'buyer') ||
            (view.id === 'suppliers' && lead.lead_type === 'supplier')
          );
        }).length,
      })),
    [activeWorkLeads, currentUserId, stableNowIso],
  );

  const selectedLead = useMemo(() => {
    if (!drawerState.leadId) return undefined;
    return workspaceLeads.find((lead) => lead.id === drawerState.leadId);
  }, [drawerState.leadId, workspaceLeads]);


  const initialEventLead = useMemo<LeadDrawerLead | undefined>(() => {
    if (!initialFastField || !initialEventId || drawerState.leadId) return undefined;
    return {
      id: '',
      company_name: '',
      contact_name: null,
      job_title: null,
      email: null,
      phone: null,
      whatsapp_number: null,
      phone_secondary: null,
      lead_type: initialLeadType === 'supplier' ? 'supplier' : 'buyer',
      country: null,
      country_id: null,
      source_type: initialQuickCapture?.sourceType ?? null,
      source_label: initialQuickCapture?.sourceLabel ?? null,
      next_follow_up_at: null,
      created_at: null,
      updated_at: null,
      last_contacted_at: null,
      stage_id: null,
      next_step_id: null,
      owner_user_id: null,
      trade_event_id: initialEventId,
      notes: null,
      website: null,
      social_handle: null,
      deal_value: null,
      deal_currency: null,
      pipeline_id: null,
      intro_sent: false,
      phone_country_code: null,
      phone_secondary_country_code: null,
    };
  }, [drawerState.leadId, initialEventId, initialFastField, initialLeadType, initialQuickCapture?.sourceLabel, initialQuickCapture?.sourceType]);

  const spotlightLead = useMemo(() => {
    const preferredId = spotlightLeadId ?? selectedLeadIds[0] ?? sortedLeads[0]?.id ?? null;
    return sortedLeads.find((lead) => lead.id === preferredId) ?? sortedLeads[0];
  }, [selectedLeadIds, sortedLeads, spotlightLeadId]);

  const handleLeadSaved = ({ resetForNextLead, lead, selectedMarketIds, selectedProductIds }: LeadDrawerSavePayload) => {
    if (lead) {
      setWorkspaceLeads((current) => {
        const existingIndex = current.findIndex((item) => item.id === lead.id);
        if (existingIndex === -1) return [lead, ...current];
        const next = [...current];
        next[existingIndex] = lead;
        return next;
      });
      if (selectedMarketIds) {
        setWorkspaceLeadMarkets((current) => [
          ...current.filter((item) => item.lead_id !== lead.id),
          ...selectedMarketIds.map((marketId) => ({ lead_id: lead.id, market_id: marketId })),
        ]);
      }
      if (selectedProductIds) {
        setWorkspaceLeadProductInterests((current) => [
          ...current.filter((item) => item.lead_id !== lead.id),
          ...selectedProductIds.map((productId) => ({ lead_id: lead.id, product_id: productId })),
        ]);
      }
      setWorkspaceFollowUps((current) => {
        const completed = current.filter((item) => item.lead_id === lead.id && item.status === 'completed');
        const others = current.filter((item) => item.lead_id !== lead.id);
        const scheduled = lead.next_follow_up_at ? [{ id: `local-follow-up-${lead.id}`, lead_id: lead.id, scheduled_at: lead.next_follow_up_at, status: 'scheduled' } as FollowUp] : [];
        return [...others, ...completed, ...scheduled];
      });
      setSpotlightLeadId(lead.id);
    }

    // S27-STARK-DISCOVERY-FIX: Quick Add Lead's own in-drawer success message
    // ("Lead saved…") was only ever visible while the drawer stayed open —
    // for a brand-new lead the drawer typically closes or hands off to a
    // coverage/quote step right away, so the confirmation was never actually
    // seen. Fire the workspace-level toast (same one used for inline actions
    // below) so the confirmation survives the drawer closing.
    const wasNewLead = drawerState.mode === 'quick' && !drawerState.leadId;
    if (wasNewLead && lead) {
      setInlineActionState({ success: `${lead.company_name || 'Lead'} saved.` });
    }

    // Trade-show booth capture is a rapid-entry workflow: after saving one
    // attendee, immediately show a clean form for the next attendee with the
    // same event/source prefilled. Do not divert the user into coverage setup.
    const continueTradeShowCapture =
      drawerState.mode === 'quick' &&
      Boolean(quickCapturePrefill?.tradeEventId || initialEventId);
    if (continueTradeShowCapture) {
      setDrawerState({ open: true, mode: 'quick', leadId: null, initialStepId: 'basics' });
      return;
    }

    const needsCoverageAfterQuickLead = drawerState.mode === 'quick' && lead && (!selectedProductIds || selectedProductIds.length === 0);
    if (needsCoverageAfterQuickLead) {
      setActiveLeadId(lead.id);
      // S37-UX-009: keep the list visible and open the coverage drawer over it rather than
      // dropping into the retired inline command-center view.
      setDrawerState({ open: true, mode: 'full', leadId: lead.id, initialStepId: 'coverage' });
      return;
    }

    if (drawerState.mode === 'quick' && resetForNextLead) {
      setDrawerState({ open: true, mode: 'quick', leadId: null, initialStepId: 'basics' });
      return;
    }

    setDrawerState((current) => ({ ...current, open: false, leadId: lead?.id ?? current.leadId }));
  };


  // SF-18-093: max deal value for priority score normalisation
  const maxDealValue = useMemo(() =>
    Math.max(0, ...visibleLeads.map(l => l.deal_value ?? 0)),
    [visibleLeads]
  );

  const groupedLeadSections = useMemo(() => {
    const groups: Array<{ id: 'critical' | 'due-today' | 'needs-follow-up' | 'active' | 'closed'; label: string; leads: LeadRow[] }> = [
      { id: 'critical', label: 'Critical — needs action now', leads: [] },
      { id: 'due-today', label: 'Due today — keep momentum', leads: [] },
      { id: 'needs-follow-up', label: 'Needs follow-up — schedule next action', leads: [] },
      { id: 'active', label: 'Active — next best queue', leads: [] },
      { id: 'closed', label: 'Closed — historical record', leads: [] },
    ];

    for (const lead of visibleLeads) {
      if (lead.stage_id && terminalStageIds.has(lead.stage_id)) {
        groups[4].leads.push(lead);
        continue;
      }
      const followUpState = getStableFollowUpVisualState(lead.next_follow_up_at, stableNowIso);
      const stageName = lead.stage_id ? stageMap.get(lead.stage_id) ?? '' : '';
      const lateCommercialStage = /(quote sent|sample sent|artwork reviewed|negotiat)/i.test(stageName);
      const overdueDays = lead.next_follow_up_at
        ? Math.max(0, (new Date(stableNowIso).getTime() - new Date(lead.next_follow_up_at).getTime()) / 86400000)
        : 0;
      const complianceBlocked = complianceBlockedLeadIds.has(lead.id);
      const materiallyOverdue = followUpState === 'overdue' && (lateCommercialStage || overdueDays >= 2);

      if (complianceBlocked || materiallyOverdue) groups[0].leads.push(lead);
      else if (followUpState === 'today') groups[1].leads.push(lead);
      else if (followUpState === 'overdue' || !lead.next_follow_up_at) groups[2].leads.push(lead);
      else groups[3].leads.push(lead);
    }

    return groups.filter((group) => group.leads.length > 0);
  }, [complianceBlockedLeadIds, stageMap, stableNowIso, terminalStageIds, visibleLeads]);

  const handleBulkCoordination = () => {
    if (!selectedLeadIds.length) return;
    setCoordinationState({});
    startCoordinationTransition(() => {
      void assignLeadCoordination({leadIds:selectedLeadIds,coordinatorUserId:coordinatorSelection || null}).then(result => {
        setCoordinationState(result);
        if (result.success) { setSelectedLeadIds([]); router.refresh(); }
      });
    });
  };

  const handleBatchFollowUpSubmit = () => {
    const formData = new FormData();
    selectedLeadIds.forEach((leadId) => formData.append('lead_ids', leadId));
    formData.set('scheduled_at', batchFollowUpAt);
    formData.set('next_step_id', batchNextStepId);
    setBatchState({});
    startBatchTransition(() => {
      void batchScheduleLeadFollowUps(undefined, formData).then((result) => {
        setBatchState(result ?? {});
        if (result?.success) {
          setSelectedLeadIds([]);
          setBatchFollowUpAt('');
          setBatchNextStepId('');
          router.refresh();
        }
      });
    });
  };

  const handleBatchStageSubmit = () => {
    const targetStage = availableBatchStages.find((stage) => stage.id === batchStageId);
    let lostReason = '';
    if (targetStage?.is_lost) {
      lostReason = window.prompt('Why was this lead lost? This reason will be saved to the lead notes and history.')?.trim() ?? '';
      if (!lostReason) {
        setBatchStageState({ error: 'A lost reason is required before moving a lead to Lost.' });
        return;
      }
    }
    const formData = new FormData();
    selectedLeadIds.forEach((leadId) => formData.append('lead_ids', leadId));
    formData.set('stage_id', batchStageId);
    if (lostReason) formData.set('lost_reason', lostReason);
    setBatchStageState({});
    startBatchStageTransition(() => {
      void batchMoveLeadsToStage(undefined, formData).then((result) => {
        setBatchStageState(result ?? {});
        if (result?.success) {
          setSelectedLeadIds([]);
          setBatchStageId('');
          router.refresh();
        }
      });
    });
  };


  const handleDeleteLead = (leadId: string, companyName: string) => {
    if (!canManageLeads) return;
    const confirmed = window.confirm(`Delete lead "${companyName}"? This removes the lead and related CRM history from the workspace.`);
    if (!confirmed) return;
    const formData = new FormData();
    formData.set('lead_id', leadId);
    setDeleteState({});
    startDeleteTransition(() => {
      void deleteLead(undefined, formData).then((result) => {
        setDeleteState(result ?? {});
        if (result?.success) {
          setWorkspaceLeads((current) => current.filter((lead) => lead.id !== leadId));
          setWorkspaceLeadMarkets((current) => current.filter((item) => item.lead_id !== leadId));
          setWorkspaceLeadProductInterests((current) => current.filter((item) => item.lead_id !== leadId));
          setWorkspaceFollowUps((current) => current.filter((item) => item.lead_id !== leadId));
          setSelectedLeadIds((current) => current.filter((id) => id !== leadId));
          if (activeLeadId === leadId) {
            setActiveView('list');
            setActiveLeadId(null);
          }
          setSpotlightLeadId((current) => current === leadId ? null : current);
          router.refresh();
        }
      });
    });
  };

  const handleBatchDeleteLeads = () => {
    if (!canManageLeads || selectedLeadIds.length === 0) return;
    const confirmed = window.confirm(`Delete ${selectedLeadIds.length} selected lead${selectedLeadIds.length === 1 ? '' : 's'}? This removes their related CRM history from the workspace.`);
    if (!confirmed) return;
    const formData = new FormData();
    selectedLeadIds.forEach((leadId) => formData.append('lead_ids', leadId));
    const idsToDelete = new Set(selectedLeadIds);
    setDeleteState({});
    startDeleteTransition(() => {
      void batchDeleteLeads(undefined, formData).then((result) => {
        setDeleteState(result ?? {});
        if (result?.success) {
          setWorkspaceLeads((current) => current.filter((lead) => !idsToDelete.has(lead.id)));
          setWorkspaceLeadMarkets((current) => current.filter((item) => !idsToDelete.has(item.lead_id)));
          setWorkspaceLeadProductInterests((current) => current.filter((item) => !idsToDelete.has(item.lead_id)));
          setWorkspaceFollowUps((current) => current.filter((item) => !idsToDelete.has(item.lead_id ?? '')));
          setSelectedLeadIds([]);
          if (activeLeadId && idsToDelete.has(activeLeadId)) {
            setActiveView('list');
            setActiveLeadId(null);
          }
          setSpotlightLeadId((current) => current && idsToDelete.has(current) ? null : current);
          router.refresh();
        }
      });
    });
  };
 
  const openLeadInlineCommandCenter = (leadId: string) => {
    setActiveLeadId(leadId);
    setSpotlightLeadId(leadId);
    // S37-UX-009: open the dedicated Lead Detail route instead of the retired inline workspace.
    navigateToLeadCommandCenter(router, getLeadCommandCenterHref(leadId));
  };

  const openLeadInlineQuoteBuilder = (leadId: string) => {
    setActiveLeadId(leadId);
    setSpotlightLeadId(leadId);
    // S37-UX-010: open the dedicated Quote Builder route.
    navigateToLeadCommandCenter(router, `/leads/${leadId}/quote`);
  };

  const openLeadEditDrawer = (leadId: string, stepId: LeadOpenStep = 'basics') => {
    if (!canManageLeads) return;
    setActiveLeadId(leadId);
    setSpotlightLeadId(leadId);
    setDrawerState({ open: true, mode: 'full', leadId, initialStepId: stepId });
  };

  const handleInlineScheduleFollowUp = (leadId: string, scheduledAt: string) => {
    if (!scheduledAt) {
      setInlineActionState({ error: 'Choose a follow-up date and time.' });
      return;
    }
    const formData = new FormData();
    formData.set('lead_id', leadId);
    formData.set('scheduled_at', scheduledAt);
    setInlineActionState({});
    startInlineActionTransition(() => {
      void scheduleLeadFollowUp(undefined, formData).then((result) => {
        setInlineActionState(result ?? {});
        if (result?.success) router.refresh();
      });
    });
  };

  const handleInlineCompleteFollowUp = (leadId: string, followUpId?: string | null) => {
    if (!followUpId) {
      setInlineActionState({ error: 'No active follow-up is available to complete.' });
      return;
    }
    const formData = new FormData();
    formData.set('lead_id', leadId);
    formData.set('follow_up_id', followUpId);
    setInlineActionState({});
    startInlineActionTransition(() => {
      void completeLeadFollowUp(undefined, formData).then((result) => {
        setInlineActionState(result ?? {});
        if (result?.success) router.refresh();
      });
    });
  };

  const handleInlineMoveLeadToStage = (leadId: string, stageId: string) => {
    const formData = new FormData();
    formData.append('lead_ids', leadId);
    formData.set('stage_id', stageId);
    setInlineActionState({});
    startInlineActionTransition(() => {
      void batchMoveLeadsToStage(undefined, formData).then((result) => {
        setInlineActionState(result ?? {});
        if (result?.success) router.refresh();
      });
    });
  };

  const handleInlineOpenOrCreateQuote = (leadId: string, preview?: QuotePreviewSavePayload) => {
    setInlineActionState({});
    startInlineActionTransition(() => {
      const action = preview ? saveLeadQuoteDraftPreview({ leadId, ...preview }) : openOrCreateLeadQuoteDraft(leadId);
      void action.then((result) => {
        setInlineActionState(result ?? {});
        // S37-UX-010: after the draft is created/opened, land on the dedicated Quote Builder route
        // with the resolved quote id so the new page renders the correct version.
        if (result && !(result as { error?: string }).error) {
          const quoteId = (result as { quoteId?: string | null; quote?: { id?: string | null } }).quoteId
            ?? (result as { quote?: { id?: string | null } }).quote?.id
            ?? null;
          navigateToLeadCommandCenter(router, quoteId ? `/leads/${leadId}/quote?quoteId=${quoteId}` : `/leads/${leadId}/quote`);
        }
      });
    });
  };

  const handleInlineRequestQuoteApproval = (leadId: string, quoteId?: string | null) => {
    setInlineActionState({});
    startInlineActionTransition(() => {
      void recordLeadQuoteApprovalRequest({
        leadId,
        quoteId: quoteId ?? null,
        note: 'Owner approval requested from the inline Leads Quote Preview.',
      }).then((result) => {
        setInlineActionState(result ?? {});
        if (result?.success) router.refresh();
      });
    });
  };

  const handleInlineApproveQuoteAdjustment = (leadId: string, quoteId?: string | null) => {
    if (!quoteId) {
      setInlineActionState({ error: 'Create or open a quote draft before approving.' });
      return;
    }
    setInlineActionState({});
    startInlineActionTransition(() => {
      void approveLeadQuoteAdjustment({
        leadId,
        quoteId,
        note: 'Owner/admin approved quote-only adjustment from Follow-up approval queue.',
      }).then((result) => {
        setInlineActionState(result ?? {});
        if (result?.success) router.refresh();
      });
    });
  };

  const handleInlineRejectQuoteAdjustment = (leadId: string, quoteId?: string | null) => {
    if (!quoteId) {
      setInlineActionState({ error: 'Create or open a quote draft before rejecting.' });
      return;
    }
    const note = window.prompt('Reason for rejecting this quote adjustment?') ?? '';
    if (!note.trim()) {
      setInlineActionState({ error: 'Add a rejection reason before sending it back for revision.' });
      return;
    }
    setInlineActionState({});
    startInlineActionTransition(() => {
      void rejectLeadQuoteAdjustment({ leadId, quoteId, note }).then((result) => {
        setInlineActionState(result ?? {});
        if (result?.success) router.refresh();
      });
    });
  };

  const handleInlineMarkDirectOrder = (leadId: string, quoteId?: string | null, notes?: string | null) => {
    if (!quoteId) {
      setInlineActionState({ error: 'Create or open a quote draft before marking a direct order.' });
      return;
    }
    const formData = new FormData();
    formData.set('quote_id', quoteId);
    formData.set('notes', notes?.trim() || 'Marked as direct order from inline quote send gate.');
    setInlineActionState({});
    startInlineActionTransition(() => {
      void markQuoteAsDirectOrder(undefined, formData).then((result) => {
        setInlineActionState(result ?? {});
        if (result?.success) router.refresh();
      });
    });
  };

  const selectedAllVisible =
    visibleLeads.length > 0 && visibleLeads.every((lead) => selectedLeadIds.includes(lead.id));

  const safeFormatDateTime = (value?: string | null) => {
    if (!value) return '—';
    return formatDateTime(value);
  };

  const openQuickAdd = () => {
    if (!canManageLeads) return;
    setDrawerState({ open: true, mode: 'quick', leadId: null, initialStepId: 'basics' });
  };
  const openFullAdd = () => {
    if (!canManageLeads) return;
    setDrawerState({ open: true, mode: 'full', leadId: null, initialStepId: 'basics' });
  };
  const closeDrawer = () => {
    setDrawerState((current) => ({ ...current, open: false }));
    setInlineActionState({});
  };

  // ---------------------------------------------------------------------------
  // PR03 realignment: leads topbar mode switch and vCard button helpers
  // Determine the current mode from the leadTypeFilter. `all` corresponds to no
  // specific filter, `buyers` for buyer-only, and `suppliers` for supplier-only.
  const currentMode: 'all' | 'buyers' | 'suppliers' =
    leadTypeFilter === 'buyer' ? 'buyers' : leadTypeFilter === 'supplier' ? 'suppliers' : 'all';

  /**
   * Handle mode switch toggles. Updates the lead type filter and saved view
   * simultaneously so the rest of the workspace reflects the new mode.
   */
  const handleModeSwitch = (mode: 'all' | 'buyers' | 'suppliers') => {
    switch (mode) {
      case 'buyers':
        setLeadTypeFilter('buyer');
        setSavedView('buyers');
        break;
      case 'suppliers':
        setLeadTypeFilter('supplier');
        setSavedView('suppliers');
        break;
      default:
        setWorkspaceMode('all');
        setLeadTypeFilter('');
        setSavedView('all');
        setTodayFilter('all-open');
        break;
    }
  };


  useEffect(() => {
    const requestedLeadId = searchParams.get('leadId');
    const requestedView = searchParams.get('view');
    if (!requestedLeadId || (requestedView !== 'cc' && requestedView !== 'quote')) return;
    // S37-UX-009/010: legacy ?leadId&view deep-links now route to the dedicated
    // Lead Detail (/leads/[leadId]) and Quote Builder (/leads/[leadId]/quote) pages
    // instead of re-entering the retired inline workspace.
    setActiveLeadId(requestedLeadId);
    setSpotlightLeadId(requestedLeadId);
    const target = requestedView === 'quote' ? `/leads/${requestedLeadId}/quote` : getLeadCommandCenterHref(requestedLeadId);
    navigateToLeadCommandCenter(router, target);
  }, [pathname, router, searchParams]);

  // S24-TRIAL-206 Pass D: LeadsWorkspace is the SOLE owner of the Quick Lead
  // drawer. The header button on /leads signals through this channel instead
  // of navigating, which removes the second open path that caused duplicates.
  useEffect(() => {
    return subscribeQuickLeadDrawer(() => {
      if (!canManageLeads) return;
      setDrawerState((current) => (current.open ? current : { open: true, mode: 'quick', leadId: null, initialStepId: 'basics' }));
    });
  }, [canManageLeads]);

  useEffect(() => {
    if ((!quickCapturePrefill && !initialFastField) || !canManageLeads) return;
    setDrawerState((current) => (current.open ? current : { open: true, mode: 'quick', leadId: null, initialStepId: 'basics' }));
    const params = new URLSearchParams(searchParams.toString());
    let changed = false;
    for (const key of ['quickLead', 'autoQuote', 'productId', 'sourceType', 'sourceLabel', 'eventId']) {
      if (params.has(key)) {
        params.delete(key);
        changed = true;
      }
    }
    if (changed) {
      const query = params.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    }
  }, [canManageLeads, initialFastField, quickCapturePrefill, pathname, router, searchParams]);

  const handleTradeEventFilterChange = (eventId: string) => {
    setTradeEventFilter(eventId);
    const params = new URLSearchParams(searchParams.toString());
    if (eventId) {
      params.set('eventId', eventId);
    } else {
      params.delete('eventId');
    }
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  const clearFilters = () => {
    setWorkspaceMode('all');
    setLeadTypeFilter('');
    setSavedView('all');
    setTodayFilter('all-open');
    setOwnerId('');
    setPipelineIdFilter('');
    setStageIdFilter('');
    setCountryIdFilter('');
    setMarketIdFilter('');
    setProductIdFilter('');
    handleTradeEventFilterChange('');
    // SF-18-091 fix: also clear search so the chip is removed by Clear All
    setSearch('');
    setLocalSearch('');
    setAdvDealMin(''); setAdvDealMax(''); setAdvFollowUpTiming(''); setAdvHasQuote(''); setAdvSourceType('');
  };

  const resetWorkspaceChrome = () => {
    setLocalSearch('');
    clearFilters(); // clearFilters now calls setSearch('') + setLocalSearch('')
    setShowFilters(false);
  };

  const toggleLeadSelection = (leadId: string) => {
    setSelectedLeadIds((current) =>
      current.includes(leadId) ? current.filter((id) => id !== leadId) : [...current, leadId],
    );
  };

  const toggleVisibleSelection = () => {
    if (selectedAllVisible) {
      setSelectedLeadIds((current) =>
        current.filter((leadId) => !visibleLeads.some((lead) => lead.id === leadId)),
      );
      return;
    }

    setSelectedLeadIds((current) => [...new Set([...current, ...visibleLeads.map((lead) => lead.id)])]);
  };

  useEffect(() => {
    if (activeView !== 'quote') return;
    window.requestAnimationFrame(() => {
      document.getElementById('inline-lead-workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, [activeView, activeLeadId]);

  const activeFilterCount = [
    leadTypeFilter,
    ownerId,
    pipelineIdFilter,
    stageIdFilter,
    countryIdFilter,
    marketIdFilter,
    productIdFilter,
    tradeEventFilter,
  ].filter(Boolean).length;


  const activeFilterChips = [
    search ? { key: 'search', label: `Search: ${search}`, clear: () => setSearch('') } : null,
    leadTypeFilter ? { key: 'type', label: `Mode: ${leadTypeFilter === 'buyer' ? 'Buyers' : 'Suppliers'}`, clear: () => { setLeadTypeFilter(''); setSavedView('all'); } } : null,
    ownerId ? { key: 'owner', label: `Owner: ${ownerMap.get(ownerId) ?? 'Selected owner'}`, clear: () => setOwnerId('') } : null,
    stageIdFilter ? { key: 'stage', label: `Stage: ${stageMap.get(stageIdFilter) ?? 'Selected stage'}`, clear: () => setStageIdFilter('') } : null,
    countryIdFilter ? { key: 'country', label: `Country: ${countries.find((country) => country.id === countryIdFilter)?.name ?? 'Selected country'}`, clear: () => setCountryIdFilter('') } : null,
    marketIdFilter ? { key: 'market', label: `Market: ${markets.find((market) => market.id === marketIdFilter)?.name ?? 'Selected market'}`, clear: () => setMarketIdFilter('') } : null,
    productIdFilter ? { key: 'product', label: `Product: ${filterProducts.find((product) => product.id === productIdFilter)?.name ?? 'Selected product'}`, clear: () => setProductIdFilter('') } : null,
    tradeEventFilter ? { key: 'event', label: `Source event: ${tradeEventMap.get(tradeEventFilter) ?? 'Selected event'}`, clear: () => handleTradeEventFilterChange('') } : null,
  ].filter(Boolean) as Array<{ key: string; label: string; clear: () => void }>;

  const inlineNoticeTitle = inlineActionState.error ? 'Action failed' : inlineActionState.success ? 'Action saved' : '';
  const inlineNoticeDescription = inlineActionState.error ?? inlineActionState.success ?? '';

  return (
    <div className="mobile-premium-leads flex min-w-0 flex-col">
      <InlineCoverageResolverRuntime />
      {inlineNoticeDescription ? (
        <NoticeToast title={inlineNoticeTitle} description={inlineNoticeDescription} tone={inlineActionState.error ? 'danger' : 'success'} />
      ) : null}

      {/* ═══ PAGE NAV TABS — inline view switcher ═══ */}
      <div className="flex-wrap gap-x-1 px-3" style={{ background: 'white', borderBottom: '1px solid #e2e8f0', display: activeView === 'list' ? 'flex' : 'none', alignItems: 'center' }}>
        <button type="button" onClick={() => setActiveView('list')} style={{ padding: '12px 16px', fontSize: '12px', fontWeight: 700, color: activeView === 'list' ? '#0b2e4a' : '#94a3b8', borderTop: 'none', borderLeft: 'none', borderRight: 'none', borderBottom: activeView === 'list' ? '2px solid #0c7fff' : '2px solid transparent', marginBottom: '-1px', display: 'flex', alignItems: 'center', gap: '6px', background: 'transparent', cursor: 'pointer' }}>
          📋 Lead Queue
          <span style={{ background: summary.overdue > 0 ? '#f43f5e' : '#64748b', color: 'white', borderRadius: '999px', padding: '1px 6px', fontSize: '9px', fontWeight: 800 }}>{sortedLeads.length}</span>
        </button>
        <button type="button" disabled={!spotlightLead} onClick={() => { if (!spotlightLead) return; openLeadInlineCommandCenter(spotlightLead.id); }} style={{ padding: '12px 16px', fontSize: '12px', fontWeight: 700, color: activeView === 'cc' ? '#0b2e4a' : spotlightLead ? '#94a3b8' : '#cbd5e1', borderTop: 'none', borderLeft: 'none', borderRight: 'none', borderBottom: activeView === 'cc' ? '2px solid #0c7fff' : '2px solid transparent', marginBottom: '-1px', display: 'flex', alignItems: 'center', gap: '6px', background: 'transparent', cursor: spotlightLead ? 'pointer' : 'not-allowed', opacity: spotlightLead ? 1 : .65 }}>
          🎯 Command Center
          <span style={{ background: spotlightLead ? '#0c7fff' : '#e2e8f0', color: spotlightLead ? 'white' : '#94a3b8', borderRadius: '999px', padding: '1px 6px', fontSize: '9px', fontWeight: 800, maxWidth: '120px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{spotlightLead?.company_name ?? 'Select a lead →'}</span>
        </button>
        <button type="button" disabled={!spotlightLead} onClick={() => { if (!spotlightLead) return; openLeadInlineQuoteBuilder(spotlightLead.id); }} style={{ padding: '12px 16px', fontSize: '12px', fontWeight: 700, color: activeView === 'quote' ? '#0b2e4a' : spotlightLead ? '#94a3b8' : '#cbd5e1', borderTop: 'none', borderLeft: 'none', borderRight: 'none', borderBottom: activeView === 'quote' ? '2px solid #0c7fff' : '2px solid transparent', marginBottom: '-1px', display: 'flex', alignItems: 'center', gap: '6px', background: 'transparent', cursor: spotlightLead ? 'pointer' : 'not-allowed', opacity: spotlightLead ? 1 : .65 }}>
          ◇ Quote Preview
          <span style={{ background: spotlightLead ? '#0c7fff' : '#e2e8f0', color: spotlightLead ? 'white' : '#94a3b8', borderRadius: '999px', padding: '1px 6px', fontSize: '9px', fontWeight: 800 }}>5 steps</span>
        </button>
        <button type="button" onClick={() => { if (spotlightLead) openLeadInlineQuoteBuilder(spotlightLead.id); }} style={{ padding: '12px 16px', fontSize: '12px', fontWeight: 700, color: quotes.some((quote) => quote.approval_required && !quote.approved_at) ? '#92400e' : '#94a3b8', borderTop: 'none', borderLeft: 'none', borderRight: 'none', borderBottom: '2px solid transparent', marginBottom: '-1px', display: 'flex', alignItems: 'center', gap: '6px', background: 'transparent', cursor: 'pointer' }}>
          ✅ Approval Queue
          <span style={{ background: quotes.some((quote) => quote.approval_required && !quote.approved_at) ? '#f59e0b' : '#e2e8f0', color: quotes.some((quote) => quote.approval_required && !quote.approved_at) ? 'white' : '#94a3b8', borderRadius: '999px', padding: '1px 6px', fontSize: '9px', fontWeight: 800 }}>{quotes.filter((quote) => quote.approval_required && !quote.approved_at).length}</span>
        </button>
        <a href="/pipeline" style={{ marginLeft: '0', padding: '8px 12px', fontSize: '12px', fontWeight: 700, color: '#94a3b8', borderBottom: '2px solid transparent', marginBottom: '-1px', textDecoration: 'none' }}>
          ⊕ View in Pipeline →
        </a>
      </div>

      {/* ═══ FILTER BAR — SF-18-092: redesigned with Tailwind, no inline styles ═══ */}
      <div className="sticky top-[88px] z-20 flex flex-wrap items-center gap-2 border-b border-slate-100 bg-white/95 px-3 py-2 shadow-sm backdrop-blur-sm" style={{ display: activeView === 'list' ? 'flex' : 'none' }}>

        {/* Search box */}
        <div className="flex items-center gap-2 h-9 rounded-xl border border-slate-200 bg-slate-50 px-3 min-w-[200px] focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-100 transition">
          <span className="text-sm text-slate-400 flex-shrink-0">🔍</span>
          <input
            value={localSearch}
            onChange={(e) => setLocalSearch(e.target.value)}
            placeholder="Search company, contact, phone…"
            className="border-none bg-transparent outline-none text-xs font-semibold text-slate-900 placeholder:text-slate-400 w-full"
          />
        </div>

        {/* Market filter */}
        <label className="inline-flex items-center gap-1.5 h-9 rounded-xl border border-slate-200 bg-slate-50 px-3 min-w-[110px] cursor-pointer transition hover:bg-white hover:border-slate-300 hover:shadow-sm">
          <span className="text-sm flex-shrink-0">🌍</span>
          <div className="flex flex-col leading-none gap-0.5">
            <span className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-slate-400 leading-none">Market</span>
            <select value={marketIdFilter} onChange={(e) => setMarketIdFilter(e.target.value)}
              className="border-none bg-transparent outline-none text-xs font-bold text-slate-800 appearance-none cursor-pointer leading-snug">
              <option value="">All markets ▾</option>
              {markets.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </div>
        </label>

        {/* Product filter */}
        <label className={`${showAdvFilters || productIdFilter ? 'inline-flex' : 'hidden'} items-center gap-1.5 h-9 rounded-xl border border-slate-200 bg-slate-50 px-3 min-w-[110px] cursor-pointer transition hover:bg-white hover:border-slate-300 hover:shadow-sm`}>
          <span className="text-sm flex-shrink-0">📦</span>
          <div className="flex flex-col leading-none gap-0.5">
            <span className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-slate-400 leading-none">Product</span>
            <select value={productIdFilter} onChange={(e) => setProductIdFilter(e.target.value)}
              className="border-none bg-transparent outline-none text-xs font-bold text-slate-800 appearance-none cursor-pointer leading-snug">
              <option value="">All products ▾</option>
              {filterProducts.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
        </label>

        {/* Stage filter */}
        <label className="inline-flex items-center gap-1.5 h-9 rounded-xl border border-slate-200 bg-slate-50 px-3 min-w-[110px] cursor-pointer transition hover:bg-white hover:border-slate-300 hover:shadow-sm">
          <span className="text-sm flex-shrink-0">◎</span>
          <div className="flex flex-col leading-none gap-0.5">
            <span className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-slate-400 leading-none">Stage</span>
            <select value={stageIdFilter} onChange={(e) => setStageIdFilter(e.target.value)}
              className="border-none bg-transparent outline-none text-xs font-bold text-slate-800 appearance-none cursor-pointer leading-snug">
              <option value="">All stages ▾</option>
              {availableStages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
        </label>

        {/* Owner filter */}
        <label className="inline-flex items-center gap-1.5 h-9 rounded-xl border border-slate-200 bg-slate-50 px-3 min-w-[110px] cursor-pointer transition hover:bg-white hover:border-slate-300 hover:shadow-sm">
          <span className="text-sm flex-shrink-0">👤</span>
          <div className="flex flex-col leading-none gap-0.5">
            <span className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-slate-400 leading-none">Owner</span>
            <select value={ownerId} onChange={(e) => setOwnerId(e.target.value)}
              className="border-none bg-transparent outline-none text-xs font-bold text-slate-800 appearance-none cursor-pointer leading-snug">
              <option value="">All owners ▾</option>
              {profiles.map((p) => <option key={p.id} value={p.id}>{p.full_name ?? p.username ?? p.id}</option>)}
            </select>
          </div>
        </label>

        {/* Country filter */}
        <label className={`${showAdvFilters || countryIdFilter ? 'inline-flex' : 'hidden'} items-center gap-1.5 h-9 rounded-xl border border-slate-200 bg-slate-50 px-3 min-w-[110px] cursor-pointer transition hover:bg-white hover:border-slate-300 hover:shadow-sm`}>
          <span className="text-sm flex-shrink-0">🌐</span>
          <div className="flex flex-col leading-none gap-0.5">
            <span className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-slate-400 leading-none">Country</span>
            <select value={countryIdFilter} onChange={(e) => setCountryIdFilter(e.target.value)}
              className="border-none bg-transparent outline-none text-xs font-bold text-slate-800 appearance-none cursor-pointer leading-snug">
              <option value="">All countries ▾</option>
              {countries.map((ctry) => <option key={ctry.id} value={ctry.id}>{ctry.name}</option>)}
            </select>
          </div>
        </label>

        {/* Source event filter */}
        <label className={`${showAdvFilters || tradeEventFilter ? 'inline-flex' : 'hidden'} items-center gap-1.5 h-9 rounded-xl border px-3 min-w-[130px] cursor-pointer transition hover:shadow-sm ${tradeEventFilter ? 'border-emerald-300 bg-emerald-50 hover:bg-emerald-50' : 'border-slate-200 bg-slate-50 hover:bg-white hover:border-slate-300'}`}><span className="text-sm flex-shrink-0">🎪</span>
          <div className="flex flex-col leading-none gap-0.5">
            <span className={`text-[9px] font-extrabold uppercase tracking-[0.12em] leading-none ${tradeEventFilter ? 'text-emerald-600' : 'text-slate-400'}`}>Source event</span>
            <select value={tradeEventFilter} onChange={(e) => handleTradeEventFilterChange(e.target.value)}
              className="border-none bg-transparent outline-none text-xs font-bold text-slate-800 appearance-none cursor-pointer leading-snug">
              <option value="">All events ▾</option>
              {tradeEvents.map((te) => <option key={te.id} value={te.id}>{te.name}</option>)}
            </select>
          </div>
        </label>

        {/* Active filter chips */}
        {activeFilterChips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {activeFilterChips.map((chip) => (
              <button key={chip.key} type="button" onClick={chip.clear}
                className="inline-flex items-center gap-1 rounded-full border border-blue-100 bg-blue-50 px-2.5 py-1 text-[10px] font-bold text-blue-700 hover:bg-blue-100 transition">
                {chip.label} <span className="opacity-60 text-[9px]">✕</span>
              </button>
            ))}
            <button type="button" onClick={clearFilters}
              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-bold text-slate-500 hover:bg-slate-50 transition">
              Clear all
            </button>
          </div>
        )}

        {/* SF-18-099: Multi-sort button — opens inline sort panel below filter bar */}
        <button type="button" onClick={() => setSortPopoverOpen(o => !o)}
          className={`inline-flex items-center gap-1.5 h-9 rounded-xl border px-3 text-[11.5px] font-bold transition ${sortPopoverOpen || sortRules.length > 1 || (sortRules[0]?.field !== 'follow_up') ? 'border-blue-200 bg-blue-50 text-blue-700' : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-white hover:border-slate-300'}`}>
          ⇅ Sort
          {(sortRules.length > 1 || sortRules[0]?.field !== 'follow_up') && (
            <span className="w-4 h-4 rounded-full bg-blue-600 text-white text-[9px] font-black flex items-center justify-center">{sortRules.length}</span>
          )}
          {sortRules[0] && (
            <span className="text-[10px] font-semibold opacity-70">
              {SORT_FIELDS.find(f => f.value === sortRules[0].field)?.label?.split(' ')[0]}
              {sortRules[0].dir === 'asc' ? ' ↑' : ' ↓'}
            </span>
          )}
        </button>

        {/* SF-18-100: More filters button */}
        <button type="button" onClick={() => setShowAdvFilters(v => !v)}
          className={`inline-flex items-center gap-1.5 h-9 rounded-xl border px-3 text-[11.5px] font-bold transition ${showAdvFilters || [advDealMin,advDealMax,advFollowUpTiming,advHasQuote,advSourceType].some(Boolean) ? 'border-blue-200 bg-blue-50 text-blue-700' : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-white hover:border-slate-300'}`}>
          ⚙ More filters {[advDealMin,advDealMax,advFollowUpTiming,advHasQuote,advSourceType].filter(Boolean).length > 0 && <span className="w-4 h-4 rounded-full bg-blue-600 text-white text-[9px] font-black flex items-center justify-center">{[advDealMin,advDealMax,advFollowUpTiming,advHasQuote,advSourceType].filter(Boolean).length}</span>}
        </button>

        {/* Summary count */}
        <span className="ml-auto text-[10px] font-semibold text-slate-400 tracking-wide whitespace-nowrap">
          {summary.overdue > 0 ? `${summary.overdue} overdue · ` : ''}{sortedLeads.length} total leads
        </span>
      </div>

            {/* SORT PANEL — SF-18-099: inline below filter bar, never overflows */}
      {sortPopoverOpen && (
        <div className="bg-slate-50 border-b border-slate-200 px-5 py-3">
          <div className="flex items-center gap-3 mb-3">
            <p className="text-[9px] font-extrabold uppercase tracking-[.12em] text-slate-500">Sort rules — applied in order ① → ②</p>
            <div className="flex gap-2 ml-auto">
              <button type="button" onClick={() => { setSortRules([{ field: 'follow_up', dir: 'asc' }]); setSortPopoverOpen(false); }}
                className="h-7 rounded-lg border border-slate-200 bg-white px-3 text-[10.5px] font-bold text-slate-500 hover:bg-slate-50">Reset</button>
              <button type="button" onClick={() => setSortPopoverOpen(false)}
                className="h-7 rounded-lg border border-slate-200 bg-white px-3 text-[10.5px] font-bold text-slate-600 hover:bg-slate-50">Close ✕</button>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            {sortRules.map((rule, i) => (
              <div key={i} className="flex items-center gap-3 bg-white rounded-xl border border-slate-200 px-3 py-2">
                <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[9px] font-black flex items-center justify-center flex-shrink-0">{i + 1}</span>
                <div className="flex-1 min-w-0">
                  <div className="text-[8px] font-extrabold uppercase tracking-[.1em] text-slate-400 mb-1">Sort field</div>
                  <select
                    value={rule.field}
                    onChange={e => { const next = [...sortRules]; next[i] = { ...next[i], field: e.target.value as SortField }; setSortRules(next); }}
                    className="w-full border-none bg-transparent outline-none text-[12px] font-bold text-slate-800 appearance-none cursor-pointer">
                    {SORT_FIELDS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                  </select>
                </div>
                <div className="flex-shrink-0">
                  <div className="text-[8px] font-extrabold uppercase tracking-[.1em] text-slate-400 mb-1">Direction</div>
                  <select
                    value={rule.dir}
                    onChange={e => { const next = [...sortRules]; next[i] = { ...next[i], dir: e.target.value as SortDirection }; setSortRules(next); }}
                    className="border-none bg-transparent outline-none text-[12px] font-bold text-slate-700 appearance-none cursor-pointer">
                    <option value="asc">↑ Earliest / Lowest first</option>
                    <option value="desc">↓ Latest / Highest first</option>
                  </select>
                </div>
                {sortRules.length > 1 && (
                  <button type="button" onClick={() => setSortRules(sortRules.filter((_, j) => j !== i))}
                    className="w-7 h-7 rounded-lg border border-slate-200 text-slate-400 hover:text-rose-500 hover:border-rose-200 text-xs flex items-center justify-center flex-shrink-0">✕</button>
                )}
              </div>
            ))}
          </div>
          {sortRules.length < 3 && (
            <button type="button" onClick={() => setSortRules([...sortRules, { field: 'deal_value', dir: 'desc' }])}
              className="mt-2 flex items-center gap-1.5 text-blue-600 text-[11px] font-bold hover:text-blue-700 transition">
              + Add sort rule <span className="text-slate-400 text-[10px] font-normal">(max 3)</span>
            </button>
          )}
        </div>
      )}

      {/* ADVANCED FILTERS PANEL — SF-18-100 */}
      {showAdvFilters && (
        <div className="bg-slate-50 border-b border-slate-200 px-5 py-4">
          <div className="text-[9px] font-extrabold uppercase tracking-[.12em] text-slate-400 mb-3">Advanced filters — 5 additional criteria</div>
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-3">
            <div>
              <label className="block text-[9px] font-extrabold uppercase tracking-[.12em] text-slate-400 mb-1">Deal value min ($)</label>
              <input type="number" placeholder="e.g. 5000" value={advDealMin} onChange={e => setAdvDealMin(e.target.value)}
                className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs font-bold outline-none focus:border-blue-400" />
            </div>
            <div>
              <label className="block text-[9px] font-extrabold uppercase tracking-[.12em] text-slate-400 mb-1">Deal value max ($)</label>
              <input type="number" placeholder="e.g. 50000" value={advDealMax} onChange={e => setAdvDealMax(e.target.value)}
                className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs font-bold outline-none focus:border-blue-400" />
            </div>
            <div>
              <label className="block text-[9px] font-extrabold uppercase tracking-[.12em] text-slate-400 mb-1">Follow-up timing</label>
              <select value={advFollowUpTiming} onChange={e => setAdvFollowUpTiming(e.target.value)}
                className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs font-bold outline-none appearance-none">
                <option value="">Any</option>
                <option value="overdue">Overdue only</option>
                <option value="today">Due today</option>
                <option value="unscheduled">Unscheduled</option>
              </select>
            </div>
            <div>
              <label className="block text-[9px] font-extrabold uppercase tracking-[.12em] text-slate-400 mb-1">Has active quote</label>
              <select value={advHasQuote} onChange={e => setAdvHasQuote(e.target.value)}
                className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs font-bold outline-none appearance-none">
                <option value="">Any</option>
                <option value="yes">Has quote</option>
                <option value="no">No quote yet</option>
              </select>
            </div>
            <div>
              <label className="block text-[9px] font-extrabold uppercase tracking-[.12em] text-slate-400 mb-1">Source type</label>
              <select value={advSourceType} onChange={e => setAdvSourceType(e.target.value)}
                className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs font-bold outline-none appearance-none">
                <option value="">All sources</option>
                <option value="direct">Direct inquiry</option>
                <option value="trade_event">Trade event</option>
                <option value="referral">Referral</option>
              </select>
            </div>
          </div>
          <div className="flex gap-2 mt-3 items-center">
            <button type="button" onClick={() => setShowAdvFilters(false)} className="h-8 rounded-xl bg-slate-900 text-white px-4 text-xs font-bold">Apply</button>
            <button type="button" onClick={() => { setAdvDealMin(''); setAdvDealMax(''); setAdvFollowUpTiming(''); setAdvHasQuote(''); setAdvSourceType(''); }} className="h-8 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-600">Clear</button>
            <span className="text-xs text-slate-400 font-semibold">Combines with AND logic · active: {[advDealMin,advDealMax,advFollowUpTiming,advHasQuote,advSourceType].filter(Boolean).length} filters</span>
          </div>
        </div>
      )}

      <StarkSalesWorkQueueTabs surface="leads" />

      {/* ═══ SAVED VIEWS BAR — matches spec .saved-views ═══ */}
      <div style={{ background: 'white', borderBottom: '1px solid #e2e8f0', padding: '0 24px', display: activeView === 'list' ? 'flex' : 'none', alignItems: 'center', overflowX: 'auto' }}>
        {savedViews.map((view) => {
          const active = savedView === view.id;
          const isOverdue = view.id === 'overdue';
          const isToday = view.id === 'today';
          return (
            <button key={view.id} type="button" onClick={() => setSavedView(view.id as SavedView)}
              style={{ padding: '8px 14px', fontSize: '11px', fontWeight: 600, color: active ? '#0b2e4a' : '#64748b', cursor: 'pointer', borderTop: 'none', borderLeft: 'none', borderRight: 'none', borderBottom: active ? '2px solid #0c7fff' : '2px solid transparent', background: 'none', whiteSpace: 'nowrap', marginBottom: '-1px', transition: 'color .1s', display: 'flex', alignItems: 'center', gap: '4px' }}
            >
              {view.label}
              <span style={{ background: isOverdue ? '#fee2e2' : isToday ? '#fef3c7' : '#f1f5f9', borderRadius: '999px', padding: '1px 6px', fontSize: '9px', fontWeight: 700, color: isOverdue ? '#dc2626' : isToday ? '#d97706' : '#475569' }}>
                {view.count}
              </span>
            </button>
          );
        })}
        {canDelegateLeads ? <p className="text-xs text-content-secondary">Coordinator assignments: {Object.values(coordinatorAssignments).filter(Boolean).length} delegated leads in this list.</p> : null}
        {!canManageLeads && readOnlyMessage ? (
          <span style={{ marginLeft: 'auto', fontSize: '10px', fontWeight: 600, color: '#d97706', padding: '6px 12px' }}>⚠ Read-only</span>
        ) : null}
      </div>

      {activeView !== 'list' && activeLeadId ? (
        <InlineLeadWorkspace
          activeView={activeView === 'quote' ? 'quote' : 'cc'}
          lead={workspaceLeads.find((lead) => lead.id === activeLeadId) ?? spotlightLead}
          stageName={stageMap.get((workspaceLeads.find((lead) => lead.id === activeLeadId) ?? spotlightLead)?.stage_id ?? '') ?? 'New Lead'}
          ownerLabel={ownerMap.get((workspaceLeads.find((lead) => lead.id === activeLeadId) ?? spotlightLead)?.owner_user_id ?? '') ?? 'Unassigned'}
          nextStepLabel={nextStepMap.get((workspaceLeads.find((lead) => lead.id === activeLeadId) ?? spotlightLead)?.next_step_id ?? '') ?? 'Next commercial move'}
          selectedProductIds={leadProductsMap.get(activeLeadId ?? '') ?? []}
          selectedMarketIds={leadMarketsMap.get(activeLeadId ?? '') ?? []}
          selectedProductNames={(leadProductsMap.get(activeLeadId ?? '') ?? []).map((productId) => products.find((product) => product.id === productId)?.name).filter((name): name is string => Boolean(name))}
          selectedMarketNames={(leadMarketsMap.get(activeLeadId ?? '') ?? []).map((marketId) => markets.find((market) => market.id === marketId)?.name).filter((name): name is string => Boolean(name))}
          products={products}
          markets={markets}
          variants={variants}
          prices={prices}
          pricingRules={pricingRules}
          readiness={readinessByLeadId.get(activeLeadId ?? '')}
          rfqs={rfqs.filter((rfq) => rfq.lead_id === activeLeadId)}
          quotes={quotes.filter((quote) => quote.lead_id === activeLeadId)}
          quoteVersions={quoteVersions}
          activities={activities.filter((activity) => activity.lead_id === activeLeadId)}
          followUps={workspaceFollowUps.filter((followUp) => followUp.lead_id === activeLeadId)}
          complianceItems={complianceItems.filter((item) => item.lead_id === activeLeadId)}
          complianceDefinitions={complianceDefinitions}
          documents={documents.filter((document) => document.related_id === activeLeadId || (document.linked_quote_id ? quotes.some((quote) => quote.lead_id === activeLeadId && quote.id === document.linked_quote_id) : false))}
          safeFormatDateTime={safeFormatDateTime}
          stableNowIso={stableNowIso}
          stages={stages}
          inlineActionState={inlineActionState}
          inlineFollowUpAt={inlineFollowUpAt}
          setInlineFollowUpAt={setInlineFollowUpAt}
          isInlineActionPending={isInlineActionPending}
          onOpenEditDrawer={openLeadEditDrawer}
          onScheduleFollowUp={handleInlineScheduleFollowUp}
          onCompleteFollowUp={handleInlineCompleteFollowUp}
          onMoveToStage={handleInlineMoveLeadToStage}
          onOpenOrCreateQuote={handleInlineOpenOrCreateQuote}
          onRequestQuoteApproval={handleInlineRequestQuoteApproval}
          onApproveQuoteAdjustment={handleInlineApproveQuoteAdjustment}
          onRejectQuoteAdjustment={handleInlineRejectQuoteAdjustment}
          onMarkDirectOrder={handleInlineMarkDirectOrder}
          onBackToList={() => setActiveView('list')}
          onOpenCommandCenter={() => { if (spotlightLead) openLeadInlineCommandCenter(spotlightLead.id); }}
          onOpenQuoteBuilder={() => { if (spotlightLead) openLeadInlineQuoteBuilder(spotlightLead.id); }}
        />
      ) : (
        <>
      {/* ═══ MAIN TABLE SECTION ═══ */}
      <div style={{ flex: 1, padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: '14px' }}>

        {!canManageLeads && readOnlyMessage ? (
          <StateMessage title="Read-only lead queue" tone="warning" description={`${readOnlyMessage} Open leads and review status. Ask an admin to enable edits.`} />
        ) : null}

        {/* Batch bar — shows when rows are selected */}
        {selectedLeadIds.length ? (
          <div style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '12px 16px', display: 'flex', alignItems: 'center', gap: '10px', boxShadow: '0 1px 3px rgba(15,23,42,.06)', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: '#475569' }}>{selectedLeadIds.length} selected —</span>
            <input type="datetime-local" value={batchFollowUpAt} onChange={(e) => setBatchFollowUpAt(e.target.value)}
              style={{ padding: '5px 10px', borderRadius: '6px', border: '1px solid #e2e8f0', fontSize: '11px', color: '#334155' }}
            />
            <select value={batchNextStepId} onChange={(e) => setBatchNextStepId(e.target.value)}
              style={{ padding: '5px 10px', borderRadius: '6px', border: '1px solid #e2e8f0', fontSize: '11px', color: '#334155' }}
            >
              <option value="">Schedule follow-up…</option>
              {nextSteps.map((step) => <option key={step.id} value={step.id}>{step.name}</option>)}
            </select>
            <button type="button" onClick={handleBatchFollowUpSubmit} disabled={isBatchPending || !batchFollowUpAt}
              style={{ padding: '5px 12px', borderRadius: '6px', border: '1px solid #e2e8f0', fontSize: '11px', fontWeight: 600, background: 'white', color: '#334155', cursor: 'pointer' }}
            >Set follow-up</button>
            <select value={batchStageId} onChange={(e) => setBatchStageId(e.target.value)}
              style={{ padding: '5px 10px', borderRadius: '6px', border: '1px solid #e2e8f0', fontSize: '11px', color: '#334155' }}
            >
              <option value="">Move to stage…</option>
              {availableBatchStages.map((stage) => <option key={stage.id} value={stage.id}>{stage.name}</option>)}
            </select>
            <button type="button" onClick={handleBatchStageSubmit} disabled={isBatchStagePending || !batchStageId}
              style={{ padding: '5px 12px', borderRadius: '6px', border: '1px solid #e2e8f0', fontSize: '11px', fontWeight: 600, background: 'white', color: '#334155', cursor: 'pointer' }}
            >Apply</button>
            {canDelegateLeads ? (
              <>
                <select aria-label="Select sales coordinator" value={coordinatorSelection} onChange={(e) => setCoordinatorSelection(e.target.value)} className="rounded-ctl border border-line bg-surface px-3 py-2 text-xs">
                  <option value="">Remove coordinator</option>
                  {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.full_name || profile.username || profile.id}</option>)}
                </select>
                <button type="button" onClick={handleBulkCoordination} disabled={coordinationPending} className="rounded-ctl bg-brand-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Assign coordinator</button>
              </>
            ) : null}
            <div style={{ flex: 1 }}></div>
            <button type="button" onClick={handleBatchDeleteLeads} disabled={isDeletePending || !canManageLeads}
              style={{ padding: '5px 12px', borderRadius: '6px', border: '1px solid #fecaca', fontSize: '11px', fontWeight: 700, background: '#fff1f2', color: '#be123c', cursor: isDeletePending ? 'wait' : 'pointer' }}
            >Delete selected</button>
            <button type="button" onClick={() => setSelectedLeadIds([])}
              style={{ padding: '5px 12px', borderRadius: '6px', border: '1px solid #e2e8f0', fontSize: '11px', fontWeight: 600, background: 'white', color: '#334155', cursor: 'pointer' }}
            >Clear selection</button>
          </div>
        ) : null}

        {/* Batch state messages */}
        {coordinationState.error ? <StateMessage title="Coordinator assignment failed" tone="danger" description={coordinationState.error} /> : null}
        {coordinationState.success ? <StateMessage title="Coordinator updated" tone="success" description={coordinationState.success} /> : null}
        {batchState.error ? <StateMessage title="Bulk follow-up update failed" tone="danger" description={batchState.error} /> : null}
        {batchState.success ? <StateMessage title="Bulk follow-up update applied" tone="success" description={batchState.success} /> : null}
        {batchStageState.error ? <StateMessage title="Batch stage move failed" tone="danger" description={batchStageState.error} /> : null}
        {batchStageState.success ? <StateMessage title="Batch stage move applied" tone="success" description={batchStageState.success} /> : null}
        {deleteState.error ? <StateMessage title="Lead deletion failed" tone="danger" description={deleteState.error} /> : null}
        {deleteState.success ? <StateMessage title="Lead deleted" tone="success" description={deleteState.success} /> : null}

        {/* Lead Table */}
        <div style={{ background: 'white', borderRadius: '16px', border: '1px solid #e2e8f0', overflow: 'hidden', boxShadow: '0 1px 3px rgba(15,23,42,.06)' }}>

          {/* Table header */}
          <LeadTableHeader
            allSelected={selectedAllVisible}
            onSelectAll={(checked) => {
              if (checked) {
                setSelectedLeadIds((cur) => [...new Set([...cur, ...visibleLeads.map((l) => l.id)])]);
              } else {
                setSelectedLeadIds((cur) => cur.filter((id) => !visibleLeads.some((l) => l.id === id)));
              }
            }}
            currentSortField={sortRules[0]?.field}
            currentSortDir={sortRules[0]?.dir}
            valueLabel={workspaceMode === 'suppliers' ? 'Sourcing value' : workspaceMode === 'all' ? 'Value' : 'Deal value'}
            onColumnSort={(field) => {
              const current = sortRules[0];
              if (current?.field === field) {
                // Toggle direction
                setSortRules([{ field: field as typeof current.field, dir: current.dir === 'asc' ? 'desc' : 'asc' }]);
              } else {
                setSortRules([{ field: field as typeof current.field, dir: field === 'created_at' ? 'desc' : 'asc' }]);
              }
            }}
          />

          {visibleLeads.length ? (
            <>
              {groupedLeadSections.map((section) => (
                <section key={section.id}>
                  {/* SF-18-094: Group Intelligence Banner */}
                  {(() => {
                    const isCollapsed = section.id === 'critical' ? criticalCollapsed : section.id === 'due-today' ? todayCollapsed : section.id === 'needs-follow-up' ? needsFollowUpCollapsed : section.id === 'closed' ? closedCollapsed : activeCollapsed;
                    const setCollapsed = section.id === 'critical' ? setCriticalCollapsed : section.id === 'due-today' ? setTodayCollapsed : section.id === 'needs-follow-up' ? setNeedsFollowUpCollapsed : section.id === 'closed' ? setClosedCollapsed : setActiveCollapsed;
                    const tone = section.id === 'critical' ? 'critical' : section.id === 'due-today' || section.id === 'needs-follow-up' ? 'warning' : section.id === 'closed' ? 'neutral' : 'success';
                    const sectionRevenue = section.leads.reduce((sum, l) => sum + (l.deal_value ?? 0), 0);
                    const sectionAvgDays = section.id === 'critical' && section.leads.length > 0
                      ? Math.round(section.leads.filter(l => l.next_follow_up_at).reduce((sum, l) => {
                          const diff = Math.floor((Date.now() - new Date(l.next_follow_up_at!).getTime()) / 86400000);
                          return sum + Math.max(0, diff);
                        }, 0) / Math.max(1, section.leads.filter(l => l.next_follow_up_at).length))
                      : undefined;
                    const aiTip = section.id === 'critical'
                      ? `${sectionRevenue > 0 ? `$${Math.round(sectionRevenue/1000)}K at risk · ` : ''}schedule follow-up calls today`
                      : section.id === 'due-today' ? 'Complete today to maintain momentum'
                      : section.id === 'needs-follow-up' ? 'Set the next follow-up so no opportunity goes quiet'
                      : section.id === 'closed' ? 'Historical record — excluded from active work'
                      : 'On track — no immediate action needed';
                    const toneStyles = {
                      critical: 'bg-gradient-to-r from-rose-50 to-red-50 border-rose-200',
                      warning:  'bg-gradient-to-r from-amber-50 to-yellow-50 border-amber-200',
                      success:  'bg-gradient-to-r from-emerald-50 to-green-50 border-emerald-100',
                      neutral: 'bg-gradient-to-r from-slate-50 to-slate-100 border-slate-200',
                    } as const;
                    const dotStyles = {
                      critical: 'bg-rose-500 animate-pulse', warning: 'bg-amber-500 animate-pulse', success: 'bg-emerald-500', neutral: 'bg-slate-400',
                    } as const;
                    const textStyles = { critical: 'text-rose-800', warning: 'text-amber-800', success: 'text-emerald-800', neutral: 'text-slate-700' } as const;
                    const fmt = (n: number) => n >= 1000 ? `$${(n/1000).toFixed(0)}K` : n > 0 ? `$${n}` : '';
                    return (
                      <button type="button" onClick={() => setCollapsed(v => !v)}
                        className={`w-full flex items-center gap-3 rounded-2xl border px-4 py-2.5 mb-2 mt-2 transition hover:shadow-md text-left ${toneStyles[tone]}`}
                        style={{ margin: '8px 8px 4px' }}>
                        <span className={`w-2 h-2 rounded-full flex-shrink-0 ${dotStyles[tone]}`} />
                        <span className={`text-[10.5px] font-extrabold uppercase tracking-[.1em] ${textStyles[tone]}`}>
                          {section.id === 'critical' ? '⚠ Critical — Needs Action Now'
                            : section.id === 'due-today' ? '⏰ Due Today'
                            : section.id === 'needs-follow-up' ? '↗ Needs Follow-up'
                            : section.id === 'closed' ? 'Closed / Historical'
                            : '✓ Active / Upcoming'}
                        </span>
                        <span className="text-[9.5px] font-semibold text-slate-500 bg-white/70 rounded-md px-2 py-0.5 border border-white/80 flex items-center gap-1 whitespace-nowrap">
                          <GuruAvatar size="xs" />{aiTip}
                        </span>
                        <div className="ml-auto flex gap-3 items-center flex-shrink-0">
                          <span className={`text-[10.5px] font-bold ${textStyles[tone]}`}><strong>{section.leads.length}</strong> leads</span>
                          {sectionRevenue > 0 && <span className={`text-[10.5px] font-bold ${textStyles[tone]}`}><strong>{fmt(sectionRevenue)}</strong> pipeline</span>}
                          {sectionAvgDays != null && sectionAvgDays > 0 && <span className={`text-[10.5px] font-bold ${textStyles[tone]}`}>avg <strong>{sectionAvgDays}d</strong> overdue</span>}
                          <span className="text-[9px] text-slate-400">{isCollapsed ? '▶' : '▼'}</span>
                        </div>
                      </button>
                    );
                  })()}
                  {/* SF-18-094: Collapse group body */}
                  {(section.id === 'critical' ? !criticalCollapsed : section.id === 'due-today' ? !todayCollapsed : section.id === 'needs-follow-up' ? !needsFollowUpCollapsed : section.id === 'closed' ? !closedCollapsed : !activeCollapsed) && (
                  <div style={{ padding: '0 8px 4px' }}>
                    {section.leads.map((lead) => (
                      <LeadTableRow
                        key={lead.id}
                        lead={lead}
                        maxDealValue={maxDealValue}
                        selected={selectedLeadIds.includes(lead.id)}
                        isSpotlight={spotlightLead?.id === lead.id}
                        toggleSelect={toggleLeadSelection}
                        setSpotlightLead={setSpotlightLeadId}
                        stageMap={stageMap}
                        nextStepMap={nextStepMap}
                        ownerMap={ownerMap}
                        safeFormatDateTime={safeFormatDateTime}
                        activityMap={activityMap}
                        stageHistoryMap={stageHistoryMap}
                        stageMetaMap={stageMetaMap}
                        readinessMap={readinessByLeadId}
                        getLeadCommandCenterHref={getLeadCommandCenterHref}
                        openLeadCommandCenter={(_router, href) => {
                          const match = /\/leads\/([^/?#]+)/.exec(href);
                          if (match?.[1]) {
                            setActiveLeadId(match[1]);
                            setSpotlightLeadId(match[1]);
                          }
                          // S37-UX-009: navigate to the dedicated Lead Detail route.
                          navigateToLeadCommandCenter(_router, href);
                        }}
                        openQuoteBuilder={openLeadInlineQuoteBuilder}
                        openQuickEdit={(leadId) => openLeadEditDrawer(leadId, 'basics')}
                        onDeleteLead={canManageLeads ? handleDeleteLead : undefined}
                        shouldIgnoreLeadNavigationTarget={shouldIgnoreLeadNavigationTarget}
                        handleLeadCommandCenterKeyDown={(event, _router, href) => {
                          if (event.key !== 'Enter' && event.key !== ' ') return;
                          event.preventDefault();
                          const match = /\/leads\/([^/?#]+)/.exec(href);
                          if (match?.[1]) {
                            setActiveLeadId(match[1]);
                            setSpotlightLeadId(match[1]);
                          }
                          // S37-UX-009: navigate to the dedicated Lead Detail route.
                          navigateToLeadCommandCenter(_router, href);
                        }}
                      />
                    ))}
                  </div>
                  )}
                </section>
              ))}
            </>
          ) : (
            <div className="p-8">
              <WorkspaceState
                eyebrow="Lead queue"
                title={isWorkspaceEmpty && !search && activeFilterCount === 0 ? 'No leads in this workspace yet' : 'No leads match the current view'}
                description={
                  isWorkspaceEmpty && !search && activeFilterCount === 0
                    ? canManageLeads
                      ? 'Create a lead now: Quick Lead for speed, New Lead for full capture.'
                      : 'No leads yet. Ask an admin to add the first lead or grant edit access.'
                    : activeFilterChips.length ? `No leads match: ${activeFilterChips.map((chip) => chip.label).join(', ')}. Clear one chip or reset all filters.` : 'Reset filters or search, then open a lead.'
                }
                primaryActionHref={isWorkspaceEmpty && !search && activeFilterCount === 0 && canManageLeads ? PRODUCT_ROUTES.app.leads : undefined}
                primaryActionLabel={isWorkspaceEmpty && !search && activeFilterCount === 0 && canManageLeads ? 'Stay on leads' : undefined}
              />
            </div>
          )}

          {/* Footer */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid #e2e8f0', padding: '12px 16px' }}>
            <p style={{ fontSize: '12px', color: '#64748b' }}>Showing {visibleLeads.length} of {sortedLeads.length} leads</p>
            {visibleCount < sortedLeads.length ? (
              <button type="button" onClick={() => setVisibleCount((c) => c + 50)}
                style={{ padding: '6px 14px', borderRadius: '8px', border: '1px solid #e2e8f0', background: 'white', fontSize: '12px', fontWeight: 600, color: '#334155', cursor: 'pointer' }}
              >
                Load more
              </button>
            ) : null}
          </div>
        </div>
      </div>
        </>
      )}

      {/* Lead drawer for new lead creation */}
      <LeadDrawer
        key={`${initialLeadType || 'all'}-${drawerState.mode}-${drawerState.leadId ?? 'new'}-${initialEventId ?? 'no-event'}-${initialQuickCapture?.sourceLabel ?? 'no-label'}`}
        open={drawerState.open}
        onClose={closeDrawer}
        onSaved={handleLeadSaved}
        onOpenInlineQuote={(leadId) => {
          setDrawerState((current) => ({ ...current, open: false }));
          setActiveLeadId(leadId);
          setSpotlightLeadId(leadId);
          // S37-UX-010: open the dedicated Quote Builder route from the lead drawer.
          navigateToLeadCommandCenter(router, `/leads/${leadId}/quote`);
        }}
        mode={drawerState.mode}
        lead={drawerState.leadId ? selectedLead : initialEventLead}
        title={drawerState.leadId ? 'Edit Lead' : drawerState.mode === 'quick' ? 'Quick Add Lead' : 'Full Add Lead'}
        currentUserId={currentUserId}
        stages={stages}
        pipelines={pipelines}
        nextSteps={nextSteps}
        tradeEvents={tradeEvents}
        productCategories={productCategories}
        products={products}
        markets={markets}
        variants={variants}
        prices={prices}
        pricingRules={pricingRules}
        profiles={profiles}
        countries={countries}
        followUps={followUps}
        activities={activities}
        stageHistory={stageHistory.filter((item) => item.lead_id === (drawerState.leadId ? selectedLead?.id : undefined))}
        rfqs={rfqs.filter((item) => item.lead_id === (drawerState.leadId ? selectedLead?.id : undefined))}
        quotes={quotes.filter((item) => item.lead_id === (drawerState.leadId ? selectedLead?.id : undefined))}
        quoteVersions={quoteVersions.filter((item) => quotes.some((quote) => quote.lead_id === (drawerState.leadId ? selectedLead?.id : undefined) && quote.id === item.quote_id))}
        documents={documents.filter((document) => document.related_id === (drawerState.leadId ? selectedLead?.id : undefined) || (document.linked_quote_id ? quotes.some((quote) => quote.lead_id === (drawerState.leadId ? selectedLead?.id : undefined) && quote.id === document.linked_quote_id) : false) || (document.related_entity === 'quote' && document.related_id ? quotes.some((quote) => quote.lead_id === (drawerState.leadId ? selectedLead?.id : undefined) && quote.id === document.related_id) : false))}
        complianceItems={complianceItems.filter((item) => item.lead_id === (drawerState.leadId ? selectedLead?.id : undefined))}
        complianceDefinitions={complianceDefinitions}
        selectedMarketIds={drawerState.leadId && selectedLead ? leadMarketsMap.get(selectedLead.id) ?? [] : []}
        selectedProductIds={drawerState.leadId && selectedLead ? leadProductsMap.get(selectedLead.id) ?? [] : []}
        canNavigatePrev={false}
        canNavigateNext={false}
        navigationMeta={drawerState.leadId ? 'Editing selected lead in the inline Leads workspace.' : 'Create a new lead from the inline Leads workspace.'}
        prefill={drawerState.open && !drawerState.leadId ? quickCapturePrefill : null}
        fastFieldMode={Boolean(initialFastField && initialEventId && !drawerState.leadId)}
        guidedTrialCoach={guidedTrialCoach}
      />
    </div>
  );
}

export type InlineLeadWorkspaceProps = {
  activeView: 'cc' | 'quote';
  lead?: LeadRow;
  stageName: string;
  ownerLabel: string;
  nextStepLabel: string;
  selectedProductIds: string[];
  selectedMarketIds: string[];
  selectedProductNames: string[];
  selectedMarketNames: string[];
  products: Product[];
  markets: Option[];
  variants: Variant[];
  prices: Price[];
  pricingRules: PricingRule[];
  readiness?: LeadCommercialReadiness;
  rfqs: Rfq[];
  quotes: Quote[];
  quoteVersions: QuoteVersion[];
  activities: Activity[];
  followUps: FollowUp[];
  complianceItems: ComplianceItem[];
  complianceDefinitions: ComplianceDefinition[];
  documents: LeadDocument[];
  safeFormatDateTime: (value?: string | null) => string;
  stableNowIso: string;
  stages: Stage[];
  inlineActionState: FormState;
  inlineFollowUpAt: string;
  setInlineFollowUpAt: (value: string) => void;
  isInlineActionPending: boolean;
  onOpenEditDrawer: (leadId: string, stepId?: LeadOpenStep) => void;
  onScheduleFollowUp: (leadId: string, scheduledAt: string) => void;
  onCompleteFollowUp: (leadId: string, followUpId?: string | null) => void;
  onMoveToStage: (leadId: string, stageId: string) => void;
  onOpenOrCreateQuote: (leadId: string, preview?: QuotePreviewSavePayload) => void;
  onRequestQuoteApproval: (leadId: string, quoteId?: string | null) => void;
  onApproveQuoteAdjustment: (leadId: string, quoteId?: string | null) => void;
  onRejectQuoteAdjustment: (leadId: string, quoteId?: string | null) => void;
  onMarkDirectOrder: (leadId: string, quoteId?: string | null, notes?: string | null) => void;
  onBackToList: () => void;
  onOpenCommandCenter: () => void;
  onOpenQuoteBuilder: () => void;
};
export function InlineQuoteBuilder({
  lead,
  stageName,
  ownerLabel,
  selectedProductIds,
  selectedMarketIds,
  selectedProductNames,
  selectedMarketNames,
  products,
  markets,
  variants,
  prices,
  pricingRules,
  readiness,
  rfqs,
  quotes,
  quoteVersions,
  documents,
  complianceItems,
  complianceDefinitions,
  safeFormatDateTime,
  stableNowIso,
  inlineActionState,
  isInlineActionPending,
  onOpenOrCreateQuote,
  onRequestQuoteApproval,
  onApproveQuoteAdjustment,
  onRejectQuoteAdjustment,
  onMarkDirectOrder,
  onOpenCommandCenter,
  onOpenCoverageManager,
}: {
  lead: LeadRow;
  stageName: string;
  ownerLabel: string;
  selectedProductIds: string[];
  selectedMarketIds: string[];
  selectedProductNames: string[];
  selectedMarketNames: string[];
  products: Product[];
  markets: Option[];
  variants: Variant[];
  prices: Price[];
  pricingRules: PricingRule[];
  readiness?: LeadCommercialReadiness;
  rfqs: Rfq[];
  quotes: Quote[];
  quoteVersions: QuoteVersion[];
  documents: LeadDocument[];
  complianceItems: ComplianceItem[];
  complianceDefinitions: ComplianceDefinition[];
  safeFormatDateTime: (value?: string | null) => string;
  stableNowIso: string;
  inlineActionState: FormState;
  isInlineActionPending: boolean;
  onOpenOrCreateQuote: (leadId: string, preview?: QuotePreviewSavePayload) => void;
  onRequestQuoteApproval: (leadId: string, quoteId?: string | null) => void;
  onApproveQuoteAdjustment: (leadId: string, quoteId?: string | null) => void;
  onRejectQuoteAdjustment: (leadId: string, quoteId?: string | null) => void;
  onMarkDirectOrder: (leadId: string, quoteId?: string | null, notes?: string | null) => void;
  onOpenCommandCenter: () => void;
  onOpenCoverageManager: () => void;
}) {
  const [builderStep, setBuilderStep] = React.useState(() => selectedProductIds.length ? 1 : 0);
  const [directOrderNote, setDirectOrderNote] = React.useState('');
  const steps = ['Product', 'Terms', 'Pricing', 'Review', 'Send gate'];
  const latestQuote = [...quotes].sort((a, b) => String(b.updated_at ?? b.created_at ?? '').localeCompare(String(a.updated_at ?? a.created_at ?? '')))[0] ?? null;
  const latestVersion = latestQuote ? quoteVersions.filter((v) => v.quote_id === latestQuote.id).sort((a, b) => Number(b.version_no ?? 0) - Number(a.version_no ?? 0))[0] : null;
  type DisplayLine = {
    id: string;
    productId: string | null;
    productLabel: string;
    productVariantId?: string | null;
    variantLabel?: string | null;
    catalogPriceAmount?: number | null;
    catalogPriceCurrency?: string | null;
    quantity: number;
    unitPrice: number | null;
    currency: string;
    total: number;
    source: 'quote' | 'rfq' | 'coverage';
    priceStatus: 'priced' | 'missing';
    note?: string | null;
    pricingBasis?: string | null;
    uomLabel?: string | null;
    moqLabel?: string | null;
    packSummary?: string | null;
    quoteAdjustmentType?: 'none' | 'discount_percent' | 'discount_amount' | 'markup_percent' | 'markup_amount';
    quoteAdjustmentValue?: number | null;
    quoteAdjustmentReason?: string | null;
    approvalRequired?: boolean | null;
    adjustmentDeltaPercent?: number | null;
  };

  const productNameMap = React.useMemo(() => new Map(products.map((product) => [product.id, product.name])), [products]);
  const variantNameMap = React.useMemo(() => new Map(variants.map((variant) => [variant.id, variant.name])), [variants]);
  const variantDetailMap = React.useMemo(() => new Map(variants.map((variant) => [variant.id, variant])), [variants]);
  const marketNameMap = React.useMemo(() => new Map(markets.map((market) => [market.id, market.name])), [markets]);

  const quoteItems = React.useMemo(() => latestQuote?.lineItems ?? [], [latestQuote?.lineItems]);
  const rfqItems = React.useMemo(() => rfqs.flatMap((rfq) => rfq.lineItems ?? []), [rfqs]);
  const sourceItems = React.useMemo(() => quoteItems.length ? quoteItems : rfqItems, [quoteItems, rfqItems]);

  const baseDisplayLines = React.useMemo<DisplayLine[]>(() => {
    if (sourceItems.length) {
      return sourceItems.map((item) => {
        const variantIds = new Set(variants.filter((variant) => variant.product_id === item.product_id).map((variant) => variant.id));
        const lineVariant = (item.product_variant_id ? variantDetailMap.get(item.product_variant_id) : null) ?? variants.find((variant) => variant.product_id === item.product_id) ?? null;
        const qty = Number(item.quantity ?? defaultQuoteQuantity(lineVariant)) || 1;
        const fallbackPrice = prices.find((price) => variantIds.has(price.product_variant_id));
        const fallbackRule = pricingRules.find((rule) => rule.product_id === item.product_id || (rule.product_variant_id && variantIds.has(rule.product_variant_id)));
        const rulePrice = fallbackRule ? fallbackRule.fob_usd_per_case ?? fallbackRule.fob_usd_per_unit ?? fallbackRule.ex_factory_usd_per_case ?? fallbackRule.ex_factory_usd_per_unit ?? fallbackRule.bulk_usd_per_kg ?? fallbackRule.fob_usd ?? fallbackRule.ex_factory_usd ?? fallbackRule.fob_inr ?? fallbackRule.ex_factory_inr ?? null : null;
        const rawPrice = (Number(item.unit_price ?? 0) > 0 ? item.unit_price : null) ?? (Number(item.catalog_price_amount ?? 0) > 0 ? item.catalog_price_amount : null) ?? fallbackPrice?.price ?? rulePrice ?? null;
        const unitPrice = rawPrice == null ? null : Number(rawPrice);
        const lineCurrency = String(item.currency ?? item.catalog_price_currency ?? fallbackPrice?.currency ?? (fallbackRule?.fob_inr || fallbackRule?.ex_factory_inr ? 'INR' : latestQuote?.currency ?? lead.deal_currency ?? 'USD'));
        return {
          id: item.id,
          productId: item.product_id ?? null,
          productLabel: (item.product_id ? productNameMap.get(item.product_id) : null) ?? item.product_id ?? 'Catalog line',
          productVariantId: item.product_variant_id ?? null,
          variantLabel: item.product_variant_id ? variantNameMap.get(item.product_variant_id) ?? item.product_variant_id : null,
          catalogPriceAmount: item.catalog_price_amount ?? fallbackPrice?.price ?? rulePrice ?? null,
          catalogPriceCurrency: item.catalog_price_currency ?? fallbackPrice?.currency ?? lineCurrency,
          quantity: qty,
          unitPrice,
          currency: lineCurrency,
          total: unitPrice == null ? 0 : qty * unitPrice,
          source: quoteItems.length ? 'quote' : 'rfq',
          priceStatus: unitPrice != null && unitPrice > 0 ? 'priced' : 'missing',
          note: item.notes ?? null,
          quoteAdjustmentType: item.is_price_overridden ? 'discount_amount' : 'none',
          quoteAdjustmentValue: item.is_price_overridden && item.catalog_price_amount != null && item.unit_price != null ? Math.abs(Number(item.catalog_price_amount) - Number(item.unit_price)) : null,
          quoteAdjustmentReason: item.override_reason ?? null,
          approvalRequired: item.is_price_overridden && !latestQuote?.approved_at ? Math.abs(quoteAdjustmentDeltaPercent(item.catalog_price_amount, item.unit_price)) > 15 : false,
          adjustmentDeltaPercent: quoteAdjustmentDeltaPercent(item.catalog_price_amount, item.unit_price),
          pricingBasis: variantPricingUnit(lineVariant),
          uomLabel: variantPricingUnit(lineVariant),
          moqLabel: variantPricingUnit(lineVariant) === 'kg' ? `${lineVariant?.moq_kg ?? 1} kg MOQ` : variantPricingUnit(lineVariant) === 'case' ? `${lineVariant?.moq_cases ?? 1} cases MOQ` : '1 unit MOQ',
          packSummary: variantPackSummary(lineVariant),
        };
      });
    }

    return selectedProductIds.map((productId) => {
      const productVariants = variants.filter((variant) => variant.product_id === productId);
      const variantIds = new Set(productVariants.map((variant) => variant.id));
      const selectedPrice = prices
        .filter((price) => variantIds.has(price.product_variant_id))
        .sort((a, b) => {
          const aMarketMatch = a.market_id && selectedMarketIds.includes(a.market_id) ? 0 : a.market_id ? 2 : 1;
          const bMarketMatch = b.market_id && selectedMarketIds.includes(b.market_id) ? 0 : b.market_id ? 2 : 1;
          if (aMarketMatch !== bMarketMatch) return aMarketMatch - bMarketMatch;
          return String(b.effective_from ?? '').localeCompare(String(a.effective_from ?? ''));
        })[0] ?? null;
      const productLabel = productNameMap.get(productId) ?? selectedProductNames[selectedProductIds.indexOf(productId)] ?? '';
      const normalizedProductLabel = productLabel.trim().toLowerCase();
      const selectedRule = pricingRules.find((rule) => {
        if (rule.product_id === productId) return true;
        if (rule.product_variant_id && variantIds.has(rule.product_variant_id)) return true;
        const ruleName = String(rule.product_name ?? '').trim().toLowerCase();
        const ruleSku = String(rule.sku_code ?? '').trim().toLowerCase();
        const productSku = String(products.find((product) => product.id === productId)?.sku ?? '').trim().toLowerCase();
        return Boolean(normalizedProductLabel && ruleName && (ruleName === normalizedProductLabel || ruleName.includes(normalizedProductLabel) || normalizedProductLabel.includes(ruleName)))
          || Boolean(productSku && ruleSku && productSku === ruleSku);
      }) ?? null;
      const rulePrice = selectedRule
        ? selectedRule.fob_usd_per_case ?? selectedRule.fob_usd_per_unit ?? selectedRule.ex_factory_usd_per_case ?? selectedRule.ex_factory_usd_per_unit ?? selectedRule.bulk_usd_per_kg ?? selectedRule.fob_usd ?? selectedRule.ex_factory_usd ?? selectedRule.fob_inr ?? selectedRule.ex_factory_inr ?? null
        : null;
      const unitPrice = selectedPrice ? Number(selectedPrice.price) : rulePrice == null ? null : Number(rulePrice);
      const lineCurrency = selectedPrice?.currency ?? (selectedRule?.fob_inr || selectedRule?.ex_factory_inr ? 'INR' : latestQuote?.currency ?? lead.deal_currency ?? 'USD');
      const selectedVariant = (selectedPrice ? variantDetailMap.get(selectedPrice.product_variant_id) : null) ?? productVariants[0] ?? null;
      const variantLabel = selectedVariant ? variantNameMap.get(selectedVariant.id) ?? selectedVariant.name ?? null : null;
      const marketLabel = selectedPrice?.market_id ? marketNameMap.get(selectedPrice.market_id) : selectedMarketNames[0];
      const quantity = defaultQuoteQuantity(selectedVariant);
      return {
        id: `coverage-${productId}`,
        productId,
        productLabel: productLabel || 'Mapped product',
        productVariantId: selectedVariant?.id ?? null,
        variantLabel,
        catalogPriceAmount: unitPrice,
        catalogPriceCurrency: String(lineCurrency ?? 'USD'),
        quantity,
        unitPrice,
        currency: String(lineCurrency ?? 'USD'),
        total: unitPrice == null ? 0 : quantity * unitPrice,
        source: 'coverage',
        priceStatus: unitPrice != null && unitPrice > 0 ? 'priced' : 'missing',
        note: unitPrice == null ? `No catalog price found${marketLabel ? ` for ${marketLabel}` : ''}. Create/open draft preview creates the quote shell; fill price in saved quote workflow.` : `Catalog/reference price${marketLabel ? ` for ${marketLabel}` : ''}.`,
        quoteAdjustmentType: 'none',
        quoteAdjustmentValue: null,
        quoteAdjustmentReason: null,
        approvalRequired: false,
        adjustmentDeltaPercent: 0,
        pricingBasis: variantPricingUnit(selectedVariant),
        uomLabel: variantPricingUnit(selectedVariant),
        moqLabel: variantPricingUnit(selectedVariant) === 'kg' ? `${selectedVariant?.moq_kg ?? 1} kg MOQ` : variantPricingUnit(selectedVariant) === 'case' ? `${selectedVariant?.moq_cases ?? 1} cases MOQ` : '1 unit MOQ',
        packSummary: variantPackSummary(selectedVariant),
      };
    });
  }, [lead.deal_currency, latestQuote?.currency, marketNameMap, prices, pricingRules, productNameMap, quoteItems.length, selectedMarketIds, selectedMarketNames, selectedProductIds, selectedProductNames, sourceItems, variantDetailMap, variantNameMap, variants]);

  const [editableLines, setEditableLines] = React.useState<DisplayLine[]>(baseDisplayLines);
  const [termsCurrency, setTermsCurrency] = React.useState(latestQuote?.currency ?? baseDisplayLines.find((item) => item.currency)?.currency ?? lead.deal_currency ?? 'USD');
  const [stepValidationMessage, setStepValidationMessage] = React.useState<string | null>(null);
  const [termsIncoterm, setTermsIncoterm] = React.useState('FOB');
  const [paymentTerms, setPaymentTerms] = React.useState('30% advance, 70% on BL');
  const [quoteValidityDays, setQuoteValidityDays] = React.useState('30');
  const [portOfLoading, setPortOfLoading] = React.useState('');
  const [deliveryNotes, setDeliveryNotes] = React.useState('');
  const localCurrency = countryCurrency(lead.country);
  const currencyOptions = React.useMemo(() => uniqueCurrencyOptions(termsCurrency, localCurrency, lead.deal_currency, baseDisplayLines.find((item) => item.currency)?.currency), [baseDisplayLines, lead.deal_currency, localCurrency, termsCurrency]);

  React.useEffect(() => {
    setEditableLines(baseDisplayLines);
    setTermsCurrency(latestQuote?.currency ?? baseDisplayLines.find((item) => item.currency)?.currency ?? lead.deal_currency ?? 'USD');
  }, [baseDisplayLines, latestQuote?.currency, lead.deal_currency]);

  const updateEditableLine = (lineId: string, field: 'quantity' | 'unitPrice' | 'quoteAdjustmentType' | 'quoteAdjustmentValue' | 'quoteAdjustmentReason', value: string) => {
    const normalized = field === 'quoteAdjustmentType' || field === 'quoteAdjustmentReason' ? NaN : Number(value.replace(/,/g, ''));
    setEditableLines((current) => current.map((line) => {
      if (line.id !== lineId) return line;
      const nextQuantity = field === 'quantity' ? (Number.isFinite(normalized) && normalized > 0 ? normalized : 0) : line.quantity;
      const manualPrice = field === 'unitPrice' ? (Number.isFinite(normalized) ? normalized : 0) : line.unitPrice;
      const nextAdjustmentType = field === 'quoteAdjustmentType' ? value as DisplayLine['quoteAdjustmentType'] : (line.quoteAdjustmentType ?? 'none');
      const nextAdjustmentValue = field === 'quoteAdjustmentValue' ? (Number.isFinite(normalized) ? normalized : 0) : (line.quoteAdjustmentValue ?? null);
      const nextAdjustmentReason = field === 'quoteAdjustmentReason' ? value : (line.quoteAdjustmentReason ?? null);
      const baseline = line.catalogPriceAmount ?? manualPrice ?? 0;
      const nextUnitPrice = field === 'unitPrice' ? manualPrice : applyQuoteAdjustment(baseline, nextAdjustmentType, nextAdjustmentValue);
      const deltaPercent = quoteAdjustmentDeltaPercent(baseline, nextUnitPrice);
      const approvalRequired = Math.abs(deltaPercent) > 15;
      return {
        ...line,
        quantity: nextQuantity,
        unitPrice: nextUnitPrice,
        quoteAdjustmentType: nextAdjustmentType,
        quoteAdjustmentValue: nextAdjustmentValue,
        quoteAdjustmentReason: nextAdjustmentReason,
        adjustmentDeltaPercent: deltaPercent,
        approvalRequired,
        total: nextQuantity * (nextUnitPrice ?? 0),
        priceStatus: nextUnitPrice && nextUnitPrice > 0 ? 'priced' : 'missing'
      };
    }));
  };

  const displayLines = editableLines;

  React.useEffect(() => {
    if (!selectedProductIds.length && !displayLines.length) setBuilderStep(0);
  }, [displayLines.length, selectedProductIds.length]);

  const subtotal = displayLines.reduce((sum, item) => sum + item.total, 0);
  const currency = termsCurrency || displayLines.find((item) => item.currency)?.currency || lead.deal_currency || 'USD';
  const blockerCount = readiness?.blockerCount ?? complianceItems.length;
  const pricingReady = displayLines.length > 0 && displayLines.every((item) => item.priceStatus === 'priced');
  const hasQuoteDraft = Boolean(latestQuote);
  const quoteAdjustmentApprovalRequired = displayLines.some((line) => Boolean(line.approvalRequired));
  const latestQuoteApprovalRequired = Boolean(latestQuote?.approval_required) && !latestQuote?.approved_at;
  const approvalPending = quoteAdjustmentApprovalRequired || latestQuoteApprovalRequired;
  const sendReady = blockerCount === 0 && pricingReady && hasQuoteDraft && !approvalPending;
  const approvalReady = hasQuoteDraft && displayLines.length > 0;
  const canSendQuote = sendReady;

  const buildQuotePreviewSavePayload = React.useCallback((): QuotePreviewSavePayload => ({
    currency,
    lines: displayLines.map((line) => ({
      id: line.source === 'quote' ? line.id : undefined,
      productId: line.productId,
      productVariantId: line.productVariantId ?? null,
      quantity: Number(line.quantity) || 0,
      unitPrice: line.unitPrice == null ? null : Number(line.unitPrice),
      currency: currency || line.currency || 'USD',
      catalogPriceAmount: line.catalogPriceAmount ?? line.unitPrice ?? null,
      catalogPriceCurrency: line.catalogPriceCurrency ?? line.currency ?? currency ?? 'USD',
      notes: line.note ?? null,
      source: line.source,
      quoteAdjustmentType: line.quoteAdjustmentType ?? 'none',
      quoteAdjustmentValue: line.quoteAdjustmentValue ?? null,
      quoteAdjustmentReason: line.quoteAdjustmentReason ?? null,
      approvalRequired: Boolean(line.approvalRequired),
    })),
  }), [currency, displayLines]);

  const saveQuotePreview = React.useCallback(() => {
    onOpenOrCreateQuote(lead.id, buildQuotePreviewSavePayload());
  }, [buildQuotePreviewSavePayload, lead.id, onOpenOrCreateQuote]);

  const validateStepAdvance = React.useCallback(() => {
    if (builderStep === 0 && !selectedProductIds.length && !displayLines.length) return 'Select at least one product before pricing.';
    if (builderStep === 1) {
      if (!termsCurrency.trim()) return 'Select a quote currency before pricing.';
      if (!termsIncoterm.trim()) return 'Select an incoterm before pricing.';
      if (!paymentTerms.trim()) return 'Add payment terms before pricing.';
      if (!quoteValidityDays.trim()) return 'Add quote validity before pricing.';
    }
    if (builderStep === 2) {
      if (!displayLines.length) return 'Add at least one priced line before continuing to review.';
      if (displayLines.some((line) => !line.productId)) return 'Every quote line needs a mapped product before continuing.';
      if (displayLines.some((line) => !line.quantity || line.quantity <= 0)) return 'Every quote line needs a quantity above zero.';
      if (displayLines.some((line) => line.unitPrice == null || line.unitPrice <= 0)) return 'Every quote line needs a unit price above zero.';
      if (displayLines.some((line) => line.approvalRequired && !String(line.quoteAdjustmentReason ?? '').trim())) return 'Add a quote-only adjustment reason when the change requires approval.';
    }
    return null;
  }, [builderStep, displayLines, paymentTerms, quoteValidityDays, selectedProductIds.length, termsCurrency, termsIncoterm]);

  const continueQuotePreviewStep = React.useCallback(() => {
    const validationIssue = validateStepAdvance();
    if (validationIssue) {
      setStepValidationMessage(validationIssue);
      return;
    }
    setStepValidationMessage(null);
    saveQuotePreview();
    setBuilderStep((current) => Math.min(current + 1, steps.length - 1));
  }, [saveQuotePreview, steps.length, validateStepAdvance]);

  return (
    <div className="flex flex-col gap-3 px-6 py-4 pb-20" style={{ background: '#f0f4f8' }}>

      {/* Hero — spec .qb-hero */}
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-panel p-[18px_22px] text-white" style={{ background: 'linear-gradient(135deg,#061c2e 0%,#0b2e4a 55%,#1a5fa0 100%)' }}>
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-ctl text-[14px] font-extrabold text-white" style={{ background: 'linear-gradient(135deg,#1a5fa0,#0c7fff)' }}>
            {getLeadInitials(lead.company_name) || 'SF'}
          </div>
          <div>
            <div className="text-[19px] font-extrabold leading-tight tracking-[-0.4px]">{lead.company_name}</div>
            <div className="mt-[3px] text-[11px] text-white/60">{lead.lead_type} · {ownerLabel} · {selectedMarketNames[0] ?? lead.country ?? 'No market'} · {stageName}</div>
            <div className="mt-[7px] flex flex-wrap gap-[6px]">
              {selectedProductNames.slice(0, 3).map((p) => (
                <span key={p} className="rounded-full border border-white/18 bg-white/12 px-[9px] py-[2px] text-[9px] font-bold uppercase tracking-[.04em] text-white/85">{p}</span>
              ))}
              {blockerCount > 0 ? <span className="rounded-full px-[9px] py-[2px] text-[9px] font-bold text-warning-border" style={{ background: 'rgba(217,119,6,.25)', border: '1px solid rgba(217,119,6,.5)' }}>{blockerCount} send blocker{blockerCount === 1 ? '' : 's'}</span> : null}
            </div>
          </div>
        </div>
        <div className="text-right">
          <div className="text-[24px] font-extrabold tracking-[-0.5px]">{subtotal > 0 ? `${currency} ${formatPreviewAmount(subtotal)}` : (quotes.length > 0 ? `${quotes.length} quote${quotes.length === 1 ? '' : 's'}` : '—')}</div>
          <div className="mt-[2px] text-[9px] uppercase tracking-[.12em] text-white/50">Draft quote total</div>
          <div className="mt-[10px] flex justify-end gap-[6px]">
            <button type="button" onClick={onOpenCommandCenter} className="rounded-md border border-white/20 px-[12px] py-[5px] text-[10px] font-bold text-white" style={{ background: 'rgba(255,255,255,.12)' }}>← Back to CC</button>
            <button type="button" onClick={saveQuotePreview} disabled={isInlineActionPending} className="rounded-md border border-white/20 px-[12px] py-[5px] text-[10px] font-bold text-white disabled:opacity-60" style={{ background: 'rgba(255,255,255,.12)' }}>Create/open draft preview</button>
          </div>
        </div>
      </div>


      {/* Stepper — spec .qb-stepper */}
      <div className="rounded-panel border border-line bg-white p-[16px_20px] shadow-sm">
        <div className="mb-[14px] flex items-center gap-[10px]">
          <div className="text-[13px] font-bold text-content-primary">Quote Preview</div>
          <div className="rounded-full border border-[rgba(12,127,255,.2)] px-[9px] py-[2px] text-[9px] font-bold uppercase tracking-[.08em] text-brand-500" style={{ background: 'rgba(12,127,255,.08)' }}>
            Step {builderStep + 1} of 5 · {steps[builderStep]}
          </div>
          <div className="ml-auto text-[10px] text-content-faint">Capture → Lead → <strong className="text-content-primary">Quote</strong> → Order</div>
        </div>
        {/* Step track — spec .qb-track */}
        <div className="relative mb-[12px] flex items-center">
          {steps.map((step, index) => (
            <React.Fragment key={step}>
              <button type="button" onClick={() => setBuilderStep(index)} className="relative z-[1] flex flex-1 flex-col items-center gap-[4px]">
                <div className={`flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-extrabold transition-all ${index < builderStep ? 'bg-success-solid text-white shadow-[0_0_0_3px_#d1fae5]' : index === builderStep ? 'bg-brand-700 text-white shadow-[0_0_0_3px_rgba(11,46,74,.1)]' : 'border-2 border-line bg-white text-content-faint'}`}>
                  {index < builderStep ? '✓' : index + 1}
                </div>
                <div className={`text-center text-[9px] font-bold ${index < builderStep ? 'text-success-solid' : index === builderStep ? 'text-content-primary' : 'text-content-faint'}`}>{step}</div>
              </button>
              {index < steps.length - 1 ? (
                <div className={`h-[2px] flex-1 ${index < builderStep ? 'bg-success-solid' : 'bg-surface-3'}`} style={{ marginTop: '14px', alignSelf: 'flex-start', position: 'relative', zIndex: 1 }} />
              ) : null}
            </React.Fragment>
          ))}
        </div>
        <div className="rounded-md border-l-[3px] border-brand-500 bg-surface-2 px-[12px] py-[8px] text-[11px] leading-[1.6] text-content-muted">
          <strong className="text-content-primary">Step {builderStep + 1} — {steps[builderStep]}:</strong>{' '}
          {builderStep === 0 ? 'Confirm the product or category promise before pricing starts.' :
           builderStep === 1 ? 'Lock the quote basis first: currency, incoterm, payment terms, port context, validity, and FX reference.' :
           builderStep === 2 ? 'Build pricing lines after the commercial basis is known. Quantities follow the product UOM, pack size, and MOQ.' :
           builderStep === 3 ? 'Review pricing, compliance, and document posture before release.' :
           'Send only after blockers, approval posture, and audit records are clear.'}
        </div>
      </div>

      {/* QB grid — spec .qb-grid (1fr 228px) */}
      <div className="grid gap-[14px] xl:grid-cols-[1fr_228px]">

        {/* Main step panel — spec .qb-main > .qb-panel */}
        <div className="overflow-hidden rounded-panel border border-line bg-white shadow-sm">
          <div className="flex items-center justify-between gap-3 border-b border-line px-[18px] py-[13px]">
            <div>
              <div className="text-[9px] font-bold uppercase tracking-[.18em] text-brand-500">Step {builderStep + 1} — {steps[builderStep]}</div>
              <div className="text-[14px] font-bold text-content-primary">
                {builderStep === 0 ? 'Product & buyer lock' : builderStep === 1 ? 'Set commercial terms' : builderStep === 2 ? 'Build pricing lines' : builderStep === 3 ? 'Review quote package' : 'Approve and send safely'}
              </div>
            </div>
            <button type="button" onClick={saveQuotePreview} disabled={isInlineActionPending} className="rounded-md border border-line bg-white px-[12px] py-[7px] text-[11px] font-semibold text-content-secondary disabled:opacity-60">Create/open draft preview</button>
          </div>
          <div className="border-b border-line bg-surface-2 px-[18px] py-[10px] text-[11px] leading-[1.6] text-content-secondary">
            This inline view is a quote preview and readiness handoff. Use <strong>Create/open draft preview</strong> to create or refresh the governed draft. Detailed quantity, pricing, terms, PDF, approval, and send actions remain in the saved quote workflow.
          </div>
          <div className="p-[16px_18px]">
            {builderStep === 0 ? (
              <div className="grid grid-cols-2 gap-[10px]">
                <div className="rounded-ctl border border-line bg-surface-2 p-[12px]">
                  <div className="mb-2 text-[9px] font-bold uppercase tracking-[.14em] text-content-faint">Buyer context</div>
                  {[['Company', lead.company_name], ['Lead type', lead.lead_type], ['Market', selectedMarketNames[0] ?? lead.country ?? '—'], ['Currency', currency]].map(([k, v]) => (
                    <div key={k} className="flex justify-between border-b border-line py-[3px] text-[11px]">
                      <span className="text-content-muted">{k}</span><span className="font-bold text-content-primary">{v}</span>
                    </div>
                  ))}
                </div>
                <div className="rounded-ctl border border-line bg-surface-2 p-[12px]">
                  <div className="mb-2 text-[9px] font-bold uppercase tracking-[.14em] text-content-faint">Product scope</div>
                  {selectedProductNames.length ? selectedProductNames.map((p) => (
                    <div key={p} className="mb-[4px] text-[11px] font-semibold text-content-secondary">· {p}</div>
                  )) : (
                    <div className="space-y-2">
                      <div className="text-[11px] text-content-faint">No products mapped yet</div>
                      <button type="button" onClick={onOpenCoverageManager} className="rounded-md bg-brand-700 px-[10px] py-[6px] text-[10px] font-bold text-white">
                        Open coverage manager
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : builderStep === 2 ? (
              <div className="space-y-3">
                <table className="w-full border-collapse text-[12px]">
                  <thead>
                    <tr className="bg-surface-2 text-left text-[9px] font-extrabold uppercase tracking-[.12em] text-content-faint">
                      <th className="border-b border-line px-[10px] py-[6px]">Product</th>
                      <th className="border-b border-line px-[10px] py-[6px]">Price basis</th>
                      <th className="border-b border-line px-[10px] py-[6px]">Qty</th>
                      <th className="border-b border-line px-[10px] py-[6px]">Baseline / adjustment</th>
                      <th className="border-b border-line px-[10px] py-[6px]">Quote price / total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayLines.length ? displayLines.map((item) => {
                      const qty = item.quantity;
                      const price = item.unitPrice;
                      return (
                        <tr key={item.id} className="border-t border-line hover:bg-surface-2">
                          <td className="px-[10px] py-[10px]"><div className="font-bold text-content-primary">{item.productLabel}</div><div className="mt-1 text-[10px] text-content-muted">{item.variantLabel ? `${item.variantLabel} · ` : ''}{item.source === 'coverage' ? 'coverage/catalog fallback' : item.source === 'rfq' ? 'RFQ line' : 'quote draft line'}</div>{item.note ? <div className="mt-1 text-[10px] text-content-faint">{item.note}</div> : null}</td>
                          <td className="px-[10px] py-[10px] text-[10px] text-content-secondary"><div className="font-extrabold uppercase tracking-[.08em] text-content-primary">{item.pricingBasis ?? 'case'}</div><div>{item.packSummary ?? 'Pack not set'}</div><div>{item.moqLabel ?? 'MOQ not set'}</div></td>
                          <td className="px-[10px] py-[10px]"><input title="Quantity updates this quote preview total immediately. Save via the governed quote workflow when ready." className="w-[68px] rounded-md border border-line-strong bg-white p-[5px] text-center text-[12px] font-semibold text-content-primary outline-none" value={qty} onChange={(event) => updateEditableLine(item.id, 'quantity', event.target.value)} /></td>
                          <td className="px-[10px] py-[10px]">
                            <div className="text-[10px] font-semibold text-content-secondary">Default: {item.currency} {formatPreviewAmount(item.catalogPriceAmount ?? price ?? 0)}</div>
                            <div className="mt-1 grid grid-cols-[1fr_72px] gap-1">
                              <select title="Quote-only adjustment type. This does not change product/category/default pricing." className="rounded-md border border-line-strong bg-white p-[5px] text-[10px] font-semibold text-content-primary outline-none" value={item.quoteAdjustmentType ?? 'none'} onChange={(event) => updateEditableLine(item.id, 'quoteAdjustmentType', event.target.value)}>
                                {QUOTE_ADJUSTMENT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                              </select>
                              <input title="Adjustment value in percent or quote currency based on selected adjustment type." className="rounded-md border border-line-strong bg-white p-[5px] text-right text-[10px] font-bold text-content-primary outline-none" value={item.quoteAdjustmentValue ?? ''} onChange={(event) => updateEditableLine(item.id, 'quoteAdjustmentValue', event.target.value)} placeholder="0" />
                            </div>
                            <input title="Reason is required if the quote-only change exceeds the approval threshold." className="mt-1 w-full rounded-md border border-line bg-white p-[5px] text-[10px] text-content-secondary outline-none" value={item.quoteAdjustmentReason ?? ''} onChange={(event) => updateEditableLine(item.id, 'quoteAdjustmentReason', event.target.value)} placeholder="Adjustment reason for this quote only" />
                            {item.approvalRequired ? <div className="mt-1 rounded-md border border-warning-border bg-warning-bg px-2 py-1 text-[10px] font-bold text-warning-fg">Approval needed: {formatPreviewAmount(Math.abs(item.adjustmentDeltaPercent ?? 0))}% change exceeds 15% threshold.</div> : null}
                          </td>
                          <td className="px-[10px] py-[10px]"><input title="Final quote unit price for this quote only. Save via the governed quote workflow when ready." className="w-[90px] rounded-md border border-line-strong bg-white p-[5px_7px] text-right text-[12px] font-bold text-content-primary outline-none" value={price ?? ''} onChange={(event) => updateEditableLine(item.id, 'unitPrice', event.target.value)} placeholder="Price" />
                          <div className="mt-1 font-bold text-content-primary">{item.currency} {formatPreviewAmount(item.total)}</div></td>
                        </tr>
                      );
                    }) : (
                      <tr><td colSpan={5} className="px-[10px] py-[24px] text-center text-[12px] text-content-faint">No quote lines yet. Map products in Coverage or create/open a quote draft.</td></tr>
                    )}
                  </tbody>
                </table>
                <div className="rounded-ctl border border-line bg-surface-2 p-[12px_14px]">
                  {[['Subtotal', `${currency} ${formatPreviewAmount(subtotal)}`], ['Freight (est.)', '—'], ['Taxes', '—']].map(([k, v]) => (
                    <div key={k} className="flex justify-between py-[3px] text-[12px]"><span className="text-content-muted">{k}</span><span className="font-bold text-content-primary">{v}</span>
                    </div>
                  ))}
                  <div className="mt-[5px] h-px bg-surface-3" />
                  <div className="flex justify-between py-[6px] text-[13px]"><span className="font-bold text-content-primary">Grand total</span><span className="text-[16px] font-extrabold text-content-primary">{currency} {formatPreviewAmount(subtotal)}</span></div>
                </div>
                {quoteAdjustmentApprovalRequired ? (
                  <div className="rounded-md border border-warning-border bg-warning-bg p-[9px_13px] text-[11px] leading-[1.55] text-warning-fg">⚠ Quote-only adjustment exceeds the 15% approval threshold. Save the draft, then request approval before sending.</div>
                ) : null}
              </div>
            ) : builderStep === 1 ? (
              <div className="grid grid-cols-2 gap-[10px]">
                <div className="flex flex-col gap-[4px]">
                  <label className="text-[9px] font-bold uppercase tracking-[.14em] text-content-faint">Currency</label>
                  <select className="w-full rounded-md border border-line bg-white p-[8px_10px] text-[12px] font-semibold text-content-primary outline-none" value={termsCurrency} onChange={(event) => setTermsCurrency(event.target.value)}>
                    {currencyOptions.map((option) => <option key={option}>{option}</option>)}
                  </select>
                  <p className="text-[10px] leading-[1.45] text-content-muted">Lead country currency {localCurrency ?? 'not mapped'} is included when available. Use quote validity days to lock the weekly average FX reference for this quote.</p>
                </div>
                <div className="flex flex-col gap-[4px]">
                  <label className="text-[9px] font-bold uppercase tracking-[.14em] text-content-faint">Incoterm</label>
                  <select className="w-full rounded-md border border-line bg-white p-[8px_10px] text-[12px] font-semibold text-content-primary outline-none" value={termsIncoterm} onChange={(event) => setTermsIncoterm(event.target.value)}>
                    {['FOB', 'CIF', 'EXW', 'DDP', 'CFR'].map((option) => <option key={option} value={option}>{option} — {getIncotermHelp(option)}</option>)}
                  </select>
                  <p className="text-[10px] leading-[1.45] text-content-muted">{getIncotermHelp(termsIncoterm)}</p>
                </div>
                <div className="flex flex-col gap-[4px]">
                  <label className="text-[9px] font-bold uppercase tracking-[.14em] text-content-faint">Payment terms</label>
                  <input className="w-full rounded-md border border-line bg-white p-[8px_10px] text-[12px] font-semibold text-content-primary outline-none" value={paymentTerms} onChange={(event) => setPaymentTerms(event.target.value)} />
                </div>
                <div className="flex flex-col gap-[4px]">
                  <label className="text-[9px] font-bold uppercase tracking-[.14em] text-content-faint">Quote validity (days)</label>
                  <input className="w-full rounded-md border border-line bg-white p-[8px_10px] text-[12px] font-semibold text-content-primary outline-none" value={quoteValidityDays} onChange={(event) => setQuoteValidityDays(event.target.value)} />
                </div>
                <div className="flex flex-col gap-[4px]">
                  <label className="text-[9px] font-bold uppercase tracking-[.14em] text-content-faint">Port of loading</label>
                  <input className="w-full rounded-md border border-line bg-white p-[8px_10px] text-[12px] font-semibold text-content-primary outline-none" value={portOfLoading} onChange={(event) => setPortOfLoading(event.target.value)} placeholder="e.g. JNPT Mumbai" />
                </div>
                <div className="col-span-2 flex flex-col gap-[4px]">
                  <label className="text-[9px] font-bold uppercase tracking-[.14em] text-content-faint">Delivery notes</label>
                  <textarea className="w-full resize-y rounded-md border border-line bg-white p-[8px_10px] text-[12px] text-content-primary outline-none" value={deliveryNotes} onChange={(event) => setDeliveryNotes(event.target.value)} placeholder="Packaging, labelling, or shipping notes..." style={{ minHeight: '68px' }} />
                </div>
              </div>
            ) : builderStep === 3 ? (
              <div className="space-y-[10px]">
                {blockerCount > 0 ? (
                  <details className="rounded-card border border-danger-border bg-[linear-gradient(135deg,#fff7f7,#fff)] p-[13px_15px] shadow-[0_18px_45px_rgba(225,29,72,.08)]">
                    <summary className="cursor-pointer list-none text-[12px] font-extrabold text-danger-fg [&::-webkit-details-marker]:hidden">
                      Resolve compliance/document blocker · open guided fix panel
                    </summary>
                    <div className="mt-[10px] grid gap-[8px] text-[11px] leading-[1.55] text-danger-fg">
                      <p>This quote is blocked because compliance or required evidence is still open. Upload the matching document in the Lead or Order document area, then return here and create/open the draft preview again.</p>
                      <div className="rounded-ctl border border-danger-border bg-white p-[10px]">Active blockers: {blockerCount}. Latest document: {documents[0]?.file_name ?? 'none linked'}.</div>
                      <div className="flex flex-wrap gap-[8px]">
                        <button type="button" onClick={onOpenCommandCenter} className="rounded-lg bg-brand-700 px-[12px] py-[7px] text-[11px] font-bold text-white">Back to Command Center</button>
                        <button type="button" onClick={saveQuotePreview} disabled={isInlineActionPending} className="rounded-lg border border-line bg-white px-[12px] py-[7px] text-[11px] font-bold text-content-secondary disabled:opacity-60">Refresh draft after fix</button>
                      </div>
                    </div>
                  </details>
                ) : null}
                <div className="grid grid-cols-2 gap-[8px]">
                {[
                  { label: 'Pricing check', items: [['Subtotal', `${currency} ${formatPreviewAmount(subtotal)}`], ['Line items', String(displayLines.length)], ['Status', pricingReady ? 'Ready ✓' : 'Incomplete']] },
                  { label: 'Documents check', items: [['Linked files', String(documents.length)], ['Latest', documents[0]?.file_name ?? 'None linked'], ['Status', documents.length > 0 ? 'Ready ✓' : 'Missing']] },
                  { label: 'Compliance check', items: [['Active items', String(complianceItems.length)], ['Blockers', String(blockerCount)], ['Gate', blockerCount === 0 ? 'Clear ✓' : 'Blocked']] },
                  { label: 'Quote version', items: [['Version', latestVersion?.version_no ? `v${latestVersion.version_no}` : 'v1 draft'], ['Status', latestQuote?.status?.replace(/_/g, ' ') ?? 'draft'], ['Updated', latestQuote ? safeFormatDateTime(latestQuote.updated_at) : 'Not saved']] },
                ].map((card) => (
                  <div key={card.label} className="rounded-ctl border border-line bg-surface-2 p-[11px_13px]">
                    <div className="mb-[7px] text-[9px] font-bold uppercase tracking-[.14em] text-content-faint">{card.label}</div>
                    {card.items.map(([k, v]) => (
                      <div key={k} className="flex justify-between border-b border-[rgba(0,0,0,.03)] py-[3px] text-[11px]">
                        <span className="text-content-muted">{k}</span>
                        <span className={`font-bold ${String(v).includes('✓') ? 'text-success-solid' : String(v).includes('Blocked') ? 'text-danger-solid' : 'text-content-primary'}`}>{v}</span>
                      </div>
                    ))}
                    <div className="mt-[4px] h-[6px] rounded-full bg-surface-2 overflow-hidden">
                      <div className={`h-full rounded-full ${pricingReady && blockerCount === 0 ? 'bg-success-solid' : 'bg-warning-solid'}`} style={{ width: pricingReady && blockerCount === 0 ? '100%' : '50%' }} />
                    </div>
                  </div>
                ))}
                </div>
              </div>
            ) : (
              // Step 4: Send gate — spec .sg
              <div className={`overflow-hidden rounded-panel border-2 ${sendReady ? 'border-success-border bg-success-bg' : 'border-danger-border bg-danger-bg'} mb-[10px]`}>
                <div className="flex items-center gap-3 p-[14px_18px]">
                  <span className="text-[22px]">{sendReady ? '✓' : '⚠'}</span>
                  <div>
                    <div className={`text-[14px] font-extrabold ${sendReady ? 'text-success-fg' : 'text-danger-fg'}`}>
                      {sendReady ? 'This quote version is safe to send.' : 'Send blocked — resolve before sending.'}
                    </div>
                    <div className={`mt-[2px] text-[11px] ${sendReady ? 'text-success-solid' : 'text-danger-solid'}`}>
                      {sendReady ? 'Version binding, approval posture, and explicit blockers all point to send-safe.' : `${blockerCount} blocker${blockerCount === 1 ? '' : 's'} or pricing gap${blockerCount === 1 ? '' : 's'} remain.`}
                    </div>
                  </div>
                </div>
                <div className="flex flex-col gap-[4px] px-[18px] pb-[12px]">
                  {[
                    { label: blockerCount === 0 ? 'No active blockers' : 'Resolve active blockers', ok: blockerCount === 0 },
                    { label: 'Pricing complete', ok: pricingReady },
                    { label: 'Approval cleared', ok: !approvalPending },
                    { label: 'Compliance clear', ok: complianceItems.length === 0 },
                    { label: 'Quote draft exists', ok: hasQuoteDraft },
                  ].map((ck) => (
                    <div key={ck.label} className={`flex items-center gap-[8px] rounded-md border p-[6px_10px] text-[12px] ${ck.ok ? 'border-success-border bg-success-bg text-success-fg' : 'border-danger-border bg-danger-bg text-danger-fg'}`}>
                      <span className="font-bold">{ck.ok ? '✓' : '✕'}</span> {ck.label}
                    </div>
                  ))}
                </div>
                <div className="flex gap-[8px] border-t p-[12px_18px]" style={{ borderColor: sendReady ? '#a7f3d0' : '#fecaca' }}>
                  {sendReady && latestQuote?.id ? (
                    <Link href={`/quotes?quoteId=${latestQuote.id}&send=1`} className="flex-1 rounded-md bg-brand-700 p-[10px] text-center text-[13px] font-extrabold text-white no-underline">
                      Open send workflow
                    </Link>
                  ) : (
                    <button type="button" disabled title="Resolve blockers or approval before sending." className="flex-1 rounded-md bg-surface-3 p-[10px] text-[13px] font-extrabold text-content-faint border-none cursor-not-allowed">
                      Send quote
                    </button>
                  )}
                  <button type="button" onClick={() => onRequestQuoteApproval(lead.id, latestQuote?.id ?? null)} disabled={!approvalReady || isInlineActionPending} title={approvalReady ? 'Record owner approval request for this quote.' : 'Create or open a quote draft before requesting approval.'} className="flex-1 rounded-md bg-warning-solid p-[10px] text-[13px] font-extrabold text-white border-none disabled:cursor-not-allowed disabled:opacity-60">
                    {approvalPending ? 'Request approval / view queue' : 'Request approval'}
                  </button>
                  <button type="button" onClick={saveQuotePreview} disabled={isInlineActionPending} className="rounded-md border border-line bg-white p-[10px_14px] text-[12px] font-bold text-content-secondary disabled:opacity-60">
                    Create/open draft preview
                  </button>
                </div>
                <div className="border-t border-danger-border bg-white/70 p-[14px_18px]">
                  <div className="mb-[8px] text-[13px] font-extrabold text-content-primary">Deal closed directly?</div>
                  <div className="mb-[10px] text-[11px] leading-[1.6] text-content-muted">Use this when the buyer agreed by trade show, phone, or WhatsApp and you need an order record without sending the external quote email.</div>
                  <div className="flex flex-col gap-[8px] sm:flex-row">
                    <input
                      value={directOrderNote}
                      onChange={(event) => setDirectOrderNote(event.target.value)}
                      placeholder="Optional note, e.g. agreed at trade show"
                      className="min-w-0 flex-1 rounded-lg border border-line bg-white px-[12px] py-[9px] text-[12px] font-semibold text-content-secondary outline-none focus:border-brand-500"
                    />
                    <button
                      type="button"
                      onClick={() => onMarkDirectOrder(lead.id, latestQuote?.id ?? null, directOrderNote)}
                      disabled={!latestQuote?.id || !pricingReady || isInlineActionPending}
                      title={!latestQuote?.id ? 'Create or open a quote draft first.' : !pricingReady ? 'Fix missing prices before creating an order.' : 'Create the order directly from this quote.'}
                      className="rounded-lg bg-brand-700 px-[14px] py-[9px] text-[12px] font-extrabold text-white shadow-sm disabled:cursor-not-allowed disabled:bg-surface-3"
                    >
                      ✓ Mark as direct order
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sidebar — spec .qb-sidebar */}
        <aside className="flex flex-col gap-[10px]">
          {/* Quote summary card — spec .qb-rc */}
          <div className="rounded-card border border-line bg-white p-[14px] shadow-sm">
            <div className="mb-[6px] text-[9px] font-bold uppercase tracking-[.16em] text-content-faint">Quote v1</div>
            <div className="mb-[6px] text-[14px] font-extrabold text-content-primary">{currency} {formatPreviewAmount(subtotal)}</div>
            {[['Lines', String(displayLines.length)], ['Status', latestQuote?.status?.replace(/_/g, ' ') ?? 'draft'], ['Version', latestVersion ? `v${latestVersion.version_no}` : 'v1'], ['Updated', latestQuote ? safeFormatDateTime(latestQuote.updated_at) : 'Not saved']].map(([k, v]) => (
              <div key={k} className="flex justify-between border-b border-line py-[3px] text-[11px]">
                <span className="text-content-muted">{k}</span><span className="font-bold text-content-primary">{v}</span>
              </div>
            ))}
          </div>

          {/* Step nav buttons — spec .sn-btn */}
          <div className="flex flex-col gap-[4px]">
            {steps.map((step, index) => (
              <button key={step} type="button" onClick={() => setBuilderStep(index)}
                className={`flex w-full items-center gap-[8px] rounded-md border p-[7px_10px] text-left text-[11px] font-bold transition-colors ${index < builderStep ? 'border-success-border bg-success-bg text-success-fg' : index === builderStep ? 'border-brand-500 bg-[rgba(12,127,255,.06)] text-content-primary' : 'border-line bg-white text-content-secondary hover:bg-surface-2'}`}>
                <span className={`flex h-[18px] w-[18px] flex-shrink-0 items-center justify-center rounded-full text-[9px] font-extrabold ${index < builderStep ? 'bg-success-solid text-white' : index === builderStep ? 'bg-brand-700 text-white' : 'border-[1.5px] border-line bg-surface-2 text-content-faint'}`}>
                  {index < builderStep ? '✓' : index + 1}
                </span>
                {step}
              </button>
            ))}
          </div>

          {/* Context card */}
          <div className="rounded-card border border-line bg-white p-[14px] shadow-sm">
            <div className="mb-2 text-[9px] font-bold uppercase tracking-[.16em] text-content-faint">Approval queue</div>
            <div className="mb-[6px] text-[13px] font-bold text-content-primary">{approvalPending ? 'Approval pending' : blockerCount > 0 ? `${blockerCount} blocker${blockerCount === 1 ? '' : 's'}` : 'No blockers'}</div>
            <div className="text-[11px] leading-[1.6] text-content-muted">{approvalPending ? 'A quote-only adjustment needs owner approval. The requester sees pending until approved.' : sendReady ? 'Send gate clear — quote is safe to send.' : 'Resolve blockers before the send gate opens.'}</div>
            {approvalPending ? (
              <div className="mt-3 grid gap-2">
                {quoteAdjustmentApprovalRequired && !latestQuoteApprovalRequired ? (
                  <button type="button" onClick={saveQuotePreview} disabled={isInlineActionPending} className="w-full rounded-lg bg-brand-700 px-3 py-2 text-[12px] font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-60">
                    Save adjustment for approval
                  </button>
                ) : (
                  <>
                    <button type="button" onClick={() => onApproveQuoteAdjustment(lead.id, latestQuote?.id ?? null)} disabled={!latestQuote?.id || isInlineActionPending} className="w-full rounded-lg bg-success-solid px-3 py-2 text-[12px] font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-60">
                      Approve quote adjustment
                    </button>
                    <button type="button" onClick={() => onRejectQuoteAdjustment(lead.id, latestQuote?.id ?? null)} disabled={!latestQuote?.id || isInlineActionPending} className="w-full rounded-lg border border-danger-border bg-white px-3 py-2 text-[12px] font-extrabold text-danger-solid disabled:cursor-not-allowed disabled:opacity-60">
                      Reject / request revision
                    </button>
                  </>
                )}
              </div>
            ) : null}
          </div>
        </aside>
      </div>

      {stepValidationMessage ? (
        <div role="alert" className="rounded-card border border-amber-200 bg-amber-50 px-4 py-3 text-[12px] font-semibold text-amber-800">
          {stepValidationMessage}
        </div>
      ) : null}

      {/* Sticky bottom bar */}
      <div className="sticky bottom-3 z-10 rounded-panel border border-line bg-white/95 p-3 shadow-xl backdrop-blur">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={continueQuotePreviewStep} disabled={builderStep >= steps.length - 1}
            className="rounded-panel bg-brand-700 px-5 py-3 text-[13px] font-extrabold text-white shadow-sm disabled:cursor-not-allowed disabled:opacity-60" title={builderStep >= steps.length - 1 ? 'Send is disabled in the inline builder until the governed quote send workflow is connected.' : undefined}>
            {builderStep < steps.length - 1 ? `Continue ${steps[builderStep + 1]} step` : canSendQuote ? 'Send ready in quote workflow' : 'Review blockers'}
          </button>
          <button type="button" onClick={saveQuotePreview} disabled={isInlineActionPending} className="rounded-panel border border-line px-5 py-3 text-[13px] font-bold text-content-secondary disabled:opacity-60">Create/open draft preview</button>
          {latestQuote?.id ? <Link href={`/quotes?quoteId=${latestQuote.id}`} className="rounded-panel border border-line px-5 py-3 text-[13px] font-bold text-content-secondary no-underline">Open in Quotes</Link> : null}
          {latestQuote?.id ? <Link href={`/api/quotes/${latestQuote.id}/pdf`} target="_blank" className="rounded-panel border border-line px-5 py-3 text-[13px] font-bold text-content-secondary no-underline">PDF preview</Link> : null}
          <button type="button" onClick={() => onRequestQuoteApproval(lead.id, latestQuote?.id ?? null)} disabled={!approvalReady || isInlineActionPending} title={approvalReady ? 'Record owner approval request for this quote.' : 'Create or open a quote draft before requesting approval.'} className="rounded-panel border border-line px-5 py-3 text-[13px] font-bold text-content-secondary disabled:cursor-not-allowed disabled:opacity-60">{approvalPending ? 'Request approval / view queue' : 'Request approval'}</button>
          <span className="ml-auto rounded-full bg-surface-2 px-4 py-2 text-[10px] font-bold uppercase tracking-[.14em] text-content-muted">
            Command Center · Quote Preview · {steps[builderStep]}
          </span>
        </div>
      </div>
    </div>
  );
}
