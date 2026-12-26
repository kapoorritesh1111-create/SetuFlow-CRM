import { resolveVisibleInboundInquiry } from '@/lib/reporting/packaging-inbound-selection';
import Link from 'next/link';

import { WorkspaceState } from '@/components/ui/workspace-state';
import { SystemTime } from '@/components/ui/system-time';
import { CopyPhoneButton } from '@/components/ui/copy-phone-button';
import { InboundActionDialog } from '@/features/integrations/interakt/components/inbound-action-dialog';
import { StarkMeetingPanel } from '@/features/sales-meetings/StarkMeetingPanel';
import { InboundConversationPanel } from '@/features/integrations/interakt/components/inbound-conversation-panel';
import { InboundFollowUpCard } from '@/features/integrations/interakt/components/inbound-follow-up-card';
import { inboundWorkStatus } from '@/features/sales-meetings/stark-work-queue';
import { StarkSalesWorkQueueTabs } from '@/features/sales-meetings/StarkSalesWorkQueueTabs';
import { InboundViewControls } from '@/features/integrations/interakt/components/inbound-view-controls';
import { OwnerFilterSelect } from '@/features/integrations/interakt/components/owner-filter-select';
import { PendingSubmitButton } from '@/features/integrations/interakt/components/pending-submit-button';
import { SalesMessageComposer } from '@/features/integrations/interakt/components/sales-message-composer';
import { logStarkInteraktCall } from '@/features/integrations/interakt/review-actions';
import {
  acceptStarkInteraktCompanySuggestion,
  refreshStarkInteraktStaging,
  saveStarkInteraktQualification,
  updateStarkInteraktIntakeStatus,
} from '@/features/integrations/interakt/server';
import { readSharedInboundConversation } from '@/features/integrations/interakt/shared-inbound-conversation';
import { readExactActiveInboundInquiry, readLinkedInboundHistory } from '@/features/integrations/interakt/inbound-workspace';
import { activeInboundQueue, InboundActionQueueUnavailableError, InboundWorkspaceUnavailableError, inboundScopeMetricHref } from '@/features/integrations/interakt/inbound-action-page';
import type { InboundActionResult } from '@/features/integrations/interakt/actionable-queue';
import {
  addStarkInboundQuickNote,
  createStarkInteraktLeadOverride,
  evaluateStarkInteraktPage,
  readInboundWorkspaceV2,
} from '@/features/integrations/interakt/workspace-v2';
import { claimStarkSharedInboundInquiry, clearStarkInboundReview, markStarkInboundBadInquiry, setStarkInboundReview } from '@/features/integrations/interakt/inbound-actions';
import { canReadPendingInteraktAssignment, canReadSharedStarkInbound } from '@/features/integrations/interakt/pending-assignment-access';
import { getWorkspaceRenderAccess } from '@/lib/workspace/render-access';
import { readReturningInboundPage } from '@/features/integrations/interakt/returning-inbound';
import { ReturningInquiryPreview, returningHref } from '@/features/integrations/interakt/components/returning-inquiry-preview';

const STARK_PACKMATE_ORG_ID = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const STARK_PACKMATE_SLUG = 'starkpackmate';
const WRITE_ROLES = new Set(['owner', 'admin', 'manager', 'sales']);
const MANAGER_ROLES = new Set(['owner', 'admin']);

function InboundNextAction({ action }: { action?: InboundActionResult | null }) {
  const labels = {
    reply_now: 'Reply now', waiting: 'Waiting', follow_up: 'Follow-up', review: 'Review',
    linked_converted: 'Linked to CRM', excluded: 'Not in action queue',
  } as const;
  const reasons: Partial<Record<InboundActionResult['reason'], string>> = {
    customer_waiting_open_window: 'A customer request is newer than the last verified reply. The WhatsApp window is open.',
    customer_waiting_closed_window: 'The WhatsApp window is closed; review the reply options.',
    marketplace_enquiry: 'An unanswered inquiry was received through the marketplace.',
    human_reply_already_sent: 'A verified reply was sent after the customer’s message.',
    follow_up_due: 'A scheduled follow-up is due.',
    follow_up_scheduled: 'A follow-up is scheduled.',
    outbound_provenance_unknown: 'The source of the last outbound message could not be verified.',
    conversation_evidence_incomplete: 'Conversation evidence is incomplete.',
    workflow_or_automation_only: 'No request needing a human reply was identified in the automated interaction.',
  };
  const queue = action?.queue ?? 'review';
  const label = action?.reason === 'customer_waiting_closed_window' ? 'Reconnect' : labels[queue];
  const hint = (action && reasons[action.reason]) || 'Check the conversation and recorded activity before taking action.';
  return <span title={hint} aria-label={label + ': ' + hint} className={`rounded-full px-2 py-1 text-[10px] font-bold ${queue === 'reply_now' ? 'bg-rose-50 text-rose-700' : queue === 'follow_up' ? 'bg-amber-50 text-amber-800' : 'bg-slate-100 text-slate-700'}`}>{label}</span>;
}
const DEFAULT_LIST_COLUMNS = ['contact', 'phone', 'company', 'requirement', 'status', 'last_note'];
const STARK_TIME_ZONE = 'Asia/Kolkata';

type SearchParams = {
  review?: string;
  inbox?: string;
  panel?: string;
  work?: string;
  queue?: string;
  page?: string;
  q?: string;
  status?: string;
  guru?: string;
  source?: string;
  provider?: string;
  owner?: string;
  sort?: string;
  view?: string;
  columns?: string;
  assignmentChanged?: string;
  assigned?: string;
  converted?: string;
};

type ConversationMessage = {
  id: string;
  event_type: string | null;
  direction: 'inbound' | 'outbound' | 'system';
  actor_type: string;
  actor_name: string | null;
  message_type: string | null;
  message_text: string | null;
  media_url: string | null;
  intelligence: { companyName?: string | null; brandName?: string | null; confidence?: number; evidence?: string } | null;
  received_at: string | null;
  sent_at: string | null;
  status: string;
};

type WorkflowAnswer = { id: string; question_text: string; answer_text: string | null; answered_at: string | null };
type CompanyEvidenceEntry = { company_name?: string | null; brand_name?: string | null; confidence?: number; evidence?: string };
type NormalizedAnswer = WorkflowAnswer & { key: string; label: string };

function timeAgo(value: string | null | undefined) {
  if (!value) return 'History pending';
  const ms = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(ms)) return '—';
  const minutes = Math.max(0, Math.floor(ms / 60000));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function withinWhatsAppReplyWindow(value: string | null | undefined) {
  if (!value) return false;
  const at = new Date(value).getTime();
  if (!Number.isFinite(at)) return false;
  const elapsed = Date.now() - at;
  return elapsed >= 0 && elapsed <= 24 * 60 * 60 * 1000;
}

function scoreClass(score: number) {
  if (score >= 80) return 'border-rose-200 bg-rose-50 text-rose-700';
  if (score >= 70) return 'border-emerald-200 bg-emerald-50 text-emerald-700';
  if (score >= 50) return 'border-amber-200 bg-amber-50 text-amber-700';
  return 'border-blue-200 bg-blue-50 text-blue-700';
}

function isCtwa(row: any) { return String(row?.acquisition_type ?? '').trim().toLowerCase() === 'ctwa'; }
function isIndiaMart(row: any) { return String(row?.source_provider ?? '').trim().toLowerCase() === 'indiamart'; }

function followUpDisplay(value: string | null | undefined) {
  if (!value) return null;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return null;
  const diff = at.getTime() - Date.now();
  const formatter = new Intl.DateTimeFormat('en-IN', { timeZone: STARK_TIME_ZONE, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
  if (diff < 0) return { label: `Overdue · ${formatter.format(at)}`, className: 'border-rose-200 bg-rose-50 text-rose-700' };
  if (diff <= 15 * 60 * 1000) return { label: `Due soon · ${formatter.format(at)}`, className: 'border-amber-200 bg-amber-50 text-amber-700' };
  return { label: `Follow-up · ${formatter.format(at)}`, className: 'border-blue-200 bg-blue-50 text-blue-700' };
}

function CtwaHotLeadBadge({ compact = false }: { compact?: boolean }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full border border-orange-300 bg-orange-100 font-black text-orange-800 shadow-sm ${compact ? 'px-2 py-0.5 text-[9px]' : 'px-2.5 py-1 text-[10px]'}`}>🔥 CTWA Hot Lead</span>;
}

function ProviderBadge({ row, compact = false }: { row: any; compact?: boolean }) {
  const indiaMart = isIndiaMart(row);
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full border font-black ${compact ? 'px-2 py-0.5 text-[9px]' : 'px-2.5 py-1 text-[10px]'} ${indiaMart ? 'border-orange-200 bg-orange-50 text-orange-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>{indiaMart ? 'IndiaMART' : 'Interakt'}</span>;
}

function inboundLeadType(row: any) {
  // Client rule: Existing only when the contact is already in CRM or Setu Flow
  // has evidence of an outbound conversation at least 24 hours old.
  if (row?.qualified_lead_id) return 'existing';
  if (row?.has_prior_conversation_24h) return 'existing';
  return 'new';
}

function LeadTypeBadge({ row, compact = false }: { row: any; compact?: boolean }) {
  const existing = inboundLeadType(row) === 'existing';
  return <span
    title={existing ? 'Existing: already in CRM or the team spoke with this contact at least 24 hours ago' : 'New: no CRM lead and no conversation older than 24 hours'}
    className={`inline-flex items-center whitespace-nowrap rounded-full border font-black uppercase tracking-wide ${compact ? 'px-2 py-0.5 text-[9px]' : 'px-2.5 py-1 text-[10px]'} ${existing ? 'border-slate-300 bg-slate-100 text-slate-700' : 'border-cyan-300 bg-cyan-50 text-cyan-800'}`}
  >
    {existing ? 'Existing lead' : 'New lead'}
  </span>;
}

function guruLabel(status: string | null | undefined) {
  if (status === 'evaluated') return { label: 'Guru evaluated', className: 'text-emerald-700 bg-emerald-50 border-emerald-200', icon: '✓' };
  if (status === 'new_evidence') return { label: 'New evidence', className: 'text-violet-700 bg-violet-50 border-violet-200', icon: '●' };
  if (status === 'partial_history') return { label: 'History pending', className: 'text-amber-700 bg-amber-50 border-amber-200', icon: '◐' };
  return { label: 'Guru pending', className: 'text-slate-600 bg-slate-50 border-slate-200', icon: '○' };
}

function workflowCategory(question: string) {
  const q = question.toLowerCase();
  if (/company|business name|organisation|organization/.test(q)) return { key: 'company', label: 'Company' };
  if (/packaging type|packaging category/.test(q)) return { key: 'packaging', label: 'Packaging type' };
  if (/what type of pouch|pouch type/.test(q)) return { key: 'pouch', label: 'Pouch type' };
  if (/quantity|moq/.test(q)) return { key: 'quantity', label: 'Quantity' };
  if (/industry|business type|segment/.test(q)) return { key: 'industry', label: 'Industry' };
  if (/dimension|size|print|printing|finish|colour|color/.test(q)) return { key: 'dimensions', label: 'Dimensions / print' };
  if (/deliver|destination|location|city|country|ship/.test(q)) return { key: 'delivery', label: 'Delivery location' };
  if (/timeline|when.*need|required by|delivery date|buying/.test(q)) return { key: 'timeline', label: 'Buying timeline' };
  return null;
}

function normalizeWorkflowAnswers(answers: WorkflowAnswer[]) {
  const byKey = new Map<string, NormalizedAnswer>();
  for (const answer of answers) {
    const category = workflowCategory(answer.question_text);
    const text = String(answer.answer_text ?? '').trim();
    const lower = text.toLowerCase();
    if (!category || !text || lower === 'proceed' || lower === 'just browsing') continue;
    if (text.startsWith('{') && (/nfm_reply|response_json|flow_token/i.test(text))) continue;
    byKey.set(category.key, { ...answer, ...category });
  }
  return [...byKey.values()];
}

function paramsHref(searchParams: SearchParams, patch: Partial<SearchParams>) {
  const params = new URLSearchParams();
  const merged = { ...searchParams, ...patch };
  Object.entries(merged).forEach(([key, value]) => { if (value && value !== 'all') params.set(key, value); });
  const query = params.toString();
  return `/leads/inbound${query ? `?${query}` : ''}`;
}

function missingLabel(value: string) {
  const labels: Record<string, string> = {
    company: 'Company', person_company_split: 'Company/contact split', product: 'Product / pouch type',
    quantity: 'Quantity / requirement size', dimensions: 'Dimensions / print', destination: 'Delivery location', timeline: 'Buying timeline',
  };
  return labels[value] ?? value;
}

function summaryValue(value: unknown, required = false) {
  const text = String(value ?? '').trim();
  if (text) return { text, className: 'text-slate-800' };
  return required ? { text: 'Needed for Lead', className: 'text-amber-700' } : { text: 'Collect later', className: 'text-slate-400' };
}

function selectedColumns(raw: string | undefined) {
  const columns = String(raw ?? '').split(',').map((item) => item.trim()).filter(Boolean);
  return new Set(columns.length ? columns : DEFAULT_LIST_COLUMNS);
}

export default async function InboundLeadsPage({ searchParams = {} }: { searchParams?: SearchParams }) {
  const workStatus = inboundWorkStatus(searchParams.work);
  if (workStatus) searchParams = { ...searchParams, status: workStatus, queue: undefined, work: undefined };
  const workspace = await getWorkspaceRenderAccess();
  if (!workspace.membership || !workspace.organization) return <WorkspaceState eyebrow="Leads · Inbound" title="Workspace membership needed" description="Sign in to your organization to review inbound inquiries." primaryActionHref="/leads" primaryActionLabel="Back to Leads" />;
  const isStark = workspace.organization.id === STARK_PACKMATE_ORG_ID || String(workspace.organization.slug ?? '').toLowerCase() === STARK_PACKMATE_SLUG;
  if (!isStark) return <WorkspaceState eyebrow="Leads · Inbound" title="Inbound connector not enabled" description="The inbound qualification workspace is currently enabled for Stark Packmate." primaryActionHref="/leads" primaryActionLabel="Back to Leads" />;

  const canSeePending = canReadPendingInteraktAssignment(workspace);
  const sharedInbound = canReadSharedStarkInbound(workspace);
  const managerAccess = workspace.currentRoles.some(role => ['owner','admin','manager'].includes(String(role).toLowerCase()));
  const canWorkRow = (row: any) => managerAccess || row.setu_assigned_user_id === workspace.user?.id;
  if (!managerAccess && workspace.currentRoles.some(role => String(role).toLowerCase() === 'field_sales')) return <WorkspaceState eyebrow="Leads · Inbound" title="Inbound Sales access required" description="Field Sales uses the CRM Leads queue." primaryActionHref="/leads" primaryActionLabel="Back to Leads" />;
  const canWorkInbound = workspace.currentRoles.some((role) => WRITE_ROLES.has(String(role)));
  const assignmentChanged = searchParams.assignmentChanged === '1';
  const convertedLeadId = String(searchParams.converted ?? '').trim();
  const assignedName = String(searchParams.assigned ?? '').trim() || 'the assigned Sales owner';
  const canManageAssignments = workspace.currentRoles.some((role) => MANAGER_ROLES.has(String(role).toLowerCase()));
  const view = searchParams.view === 'list' ? 'list' : 'review';
  const rawPage = Number(searchParams.page ?? '1');
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 && rawPage <= 1_000_000 ? rawPage : 1;
  const returningPromise = (searchParams.provider === 'indiamart' || (!searchParams.q && (activeInboundQueue(searchParams.queue) || (searchParams.status && searchParams.status !== 'all') || (searchParams.guru && searchParams.guru !== 'all') || (searchParams.source && !['all','whatsapp'].includes(searchParams.source)))))
    ? Promise.resolve({ allowed: false, total: 0, rows: [] })
    : readReturningInboundPage({ q: searchParams.q, inbox: searchParams.inbox, owner: searchParams.owner, pageSize: searchParams.q ? 15 : 3 }, workspace).catch(() => ({ allowed: true, total: 0, rows: [], unavailable: true }));
  const workspaceData = await readInboundWorkspaceV2({ page, pageSize: view === 'list' ? 30 : 15, q: searchParams.q, status: searchParams.status, guru: searchParams.guru, source: searchParams.source, provider: searchParams.provider, owner: searchParams.owner, inboxScope: searchParams.inbox, sort: searchParams.sort, queue: searchParams.queue }, workspace).catch(error => {
    if (error instanceof InboundWorkspaceUnavailableError) return 'inbox-unavailable' as const;
    if (error instanceof InboundActionQueueUnavailableError) return null;
    throw error;
  });
  if (workspaceData === 'inbox-unavailable') return <WorkspaceState eyebrow="Leads · Inbound" title="Inbound temporarily unavailable"
    description="We couldn't verify the inbox records or counts. Wait a moment, then reload this page to retry."
    primaryActionHref="/leads" primaryActionLabel="Back to Leads" />;
  if (!workspaceData) return <WorkspaceState eyebrow="Leads · Inbound" title="Selected action queue unavailable"
    description="We couldn't verify this queue's records or counts. Reload this page to retry, or return to all matching inquiries."
    primaryActionHref={paramsHref(searchParams, { queue: undefined, inbox: undefined, page: undefined, review: undefined, panel: undefined })}
    primaryActionLabel="All matching inquiries" />;
  const returningData = await returningPromise;
  const returningPreview = <ReturningInquiryPreview result={returningData} search={searchParams} />;
  const selectedQueue = activeInboundQueue(searchParams.queue);
  const rows = workspaceData.rows.filter((row: any) => row.next_action?.queue !== 'excluded' && row.next_action?.queue !== 'linked_converted');
  const actionTabs = <ActionQueueTabs summary={workspaceData.actionSummary} facets={workspaceData.inboxFacets} searchParams={searchParams} />;
  const inboxScopes = <InboxScopes canSeeTeam={workspaceData.canSeeTeam} searchParams={searchParams} ready={Boolean(workspaceData.inboxFacets)} />;

  if (view === 'list') {
    return <div className="space-y-3 pb-8"><Header canWorkInbound={canWorkInbound} canManageAssignments={canManageAssignments} canSeePending={canSeePending} /><Kpis kpis={workspaceData.kpis} searchParams={searchParams} /><StarkSalesWorkQueueTabs surface="inbound" /><FilterBar searchParams={searchParams} />{inboxScopes}{actionTabs}{returningPreview}<ListView rows={rows} workspaceData={workspaceData} searchParams={searchParams} canWorkInbound={canWorkInbound} viewerId={workspace.user?.id} managerAccess={managerAccess} /></div>;
  }

  const requestedId = String(searchParams.review ?? '').trim();
  const mobilePane = !requestedId ? 'inbox' : searchParams.panel === 'details' ? 'details' : 'chat';
  const { row: selected, outsideQueue } = await resolveVisibleInboundInquiry(rows, requestedId, readExactActiveInboundInquiry);
  const linkedHistory = !selected && requestedId ? await readLinkedInboundHistory(requestedId) : null;
  const conversationId = selected?.id ?? linkedHistory?.id;
  const conversation = conversationId
    ? await readSharedInboundConversation(conversationId, { exactIntakeOnly: Boolean(linkedHistory || outsideQueue || (sharedInbound && selected && !canWorkRow(selected))) })
    : { messages: [], answers: [], unresolvedQuotes: 0, customerQuotes: 0, historyLimited: false, error: null };
  const history = { unresolvedQuotes: conversation.unresolvedQuotes, customerQuotes: conversation.customerQuotes, historyLimited: conversation.historyLimited };
  const messages = (conversation.messages ?? []) as ConversationMessage[];
  const internalActivity = ['internal_note', 'inbound_manual_review', 'inbound_manual_review_cleared'];
  const customerMessages = messages.filter((message) => !internalActivity.includes(String(message.event_type ?? '')));
  const activityMessages = messages.filter((message) => [...internalActivity, 'call_logged', 'meeting_scheduled', 'meeting_completed'].includes(String(message.event_type ?? ''))).slice(-8).reverse();
  const compactAnswers = normalizeWorkflowAnswers((conversation.answers ?? []) as WorkflowAnswer[]);
  const latestEvidence = selected?.company_evidence?.latest as CompanyEvidenceEntry | undefined;
  const currentGuru = selected ? guruLabel(selected.guru_evaluation_status) : guruLabel(null);

  if (linkedHistory) return <div className="space-y-4">
    <Header canWorkInbound={canWorkInbound} canManageAssignments={canManageAssignments} canSeePending={canSeePending} />
    <StarkSalesWorkQueueTabs surface="inbound" />
    <section className="space-y-4 rounded-xl border border-line bg-surface p-4">
      <h2 className="text-section font-semibold">Converted inquiry history</h2>
      <p className="text-small text-content-secondary">This inquiry is no longer in the active queue. The conversation is shown here for reference.</p>
      {linkedHistory.leadId ? <Link prefetch={false} href={'/leads/' + encodeURIComponent(linkedHistory.leadId)} className="text-small font-semibold text-brand-700">Open linked CRM lead</Link> : null}
      {conversation.error ? <p className="text-small">This conversation history is temporarily unavailable.</p> :
        <InboundConversationPanel messages={customerMessages} {...history} customerName={linkedHistory.customerName} />}
    </section>
  </div>;

  if (!selected) return <div className="space-y-4"><Header canWorkInbound={canWorkInbound} canManageAssignments={canManageAssignments} canSeePending={canSeePending} /><Kpis kpis={workspaceData.kpis} searchParams={searchParams} /><StarkSalesWorkQueueTabs surface="inbound" /><FilterBar searchParams={searchParams} />{inboxScopes}{actionTabs}{returningPreview}{selectedQueue ? <Pagination page={workspaceData.page} totalPages={workspaceData.totalPages} count={workspaceData.count} pageSize={workspaceData.pageSize} searchParams={searchParams} /> : null}<WorkspaceState eyebrow="Leads · Inbound" title={requestedId ? "Requested inquiry is not available in this view" : returningData.total > 0 ? "No additional regular inbound records" : "No matching inbound records"} description={requestedId ? "No other customer has been opened. Return to the queue and select the inquiry you want to review." : "Try changing the current filters or syncing the selected inbound provider."} primaryActionHref="/leads/inbound" primaryActionLabel={requestedId ? "Return to inbound queue" : "Clear filters"} /></div>;

  const canWorkSelected = canWorkInbound && canWorkRow(selected);
  const canClaimSelected = sharedInbound && !selected.setu_assigned_user_id && !selected.setu_assigned_invitation_id && !selected.setu_assigned_name;
  const workRows = rows.filter(canWorkRow);
  const leadBlockers = (selected.lead_blockers ?? selected.missing_fields ?? []) as string[];
  const laterEnrichment = (selected.later_enrichment ?? []) as string[];
  const selectedIsIndiaMart = isIndiaMart(selected);
  const latestWhatsAppInboundAt = [...messages].reverse().find((message) => message.direction === 'inbound' && message.event_type !== 'indiamart_enquiry')?.received_at ?? null;
  const whatsappReplyWindowOpen = withinWhatsAppReplyWindow(selectedIsIndiaMart ? latestWhatsAppInboundAt : selected.last_inbound_at);
  const customerName = selected.person_name || selected.contact_name || 'Customer';
  const selectedIsCtwa = isCtwa(selected);
  const indiaMartProduct = selectedIsIndiaMart ? selected.traits?.query_product_name : null;
  const summaryRows: Array<[string, unknown, boolean]> = [
    ['Company', selected.company_name, true], ['Brand', selected.brand_name, false],
    ['Packaging', selected.packaging_type || indiaMartProduct, !selected.pouch_type],
    ['Pouch type', selected.pouch_type, !selected.packaging_type && !indiaMartProduct],
    ['Quantity', selected.quantity_text, false], ['Industry', selected.industry, false],
    ['Dimensions / print', selected.dimensions_print, false], ['Delivery', selected.delivery_location, false],
    ['Timeline', selected.buying_timeline, false],
  ];

  return <div className="space-y-3 pb-8">
    <div className={mobilePane === 'inbox' ? '' : 'hidden xl:block'}><Header canWorkInbound={canWorkInbound} canManageAssignments={canManageAssignments} canSeePending={canSeePending} /></div>
    {assignmentChanged ? <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"><strong>Lead not created.</strong> This inquiry is assigned to {assignedName}. Only the assigned Sales owner, Admin, or Owner can convert it, so it stays visible in the correct queue.</div> : null}
    {convertedLeadId ? <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"><strong>Lead created successfully.</strong> It is assigned to {assignedName}. If it is not in your Leads list, it is visible to that owner and Stark managers/admins.</div> : null}
    {workspaceData.canSeeTeam ? <details className={`${mobilePane === 'inbox' ? '' : 'hidden xl:block'} rounded-card border border-line bg-surface px-3 py-2`}>
      <summary className="cursor-pointer text-small font-semibold text-content-primary">Team workload</summary>
      <div className="mt-2"><ActionQueueTabs summary={workspaceData.actionSummary} facets={workspaceData.inboxFacets} searchParams={searchParams} /></div>
      <div className="mt-3"><Kpis kpis={workspaceData.kpis} searchParams={searchParams} /></div>
    </details> : null}
    <div className={requestedId ? 'hidden xl:block' : ''}><StarkSalesWorkQueueTabs surface="inbound" /></div>

    <div className={`grid min-w-0 items-start gap-3 ${searchParams.panel === 'chat' ? 'xl:grid-cols-[minmax(255px,310px)_minmax(0,1fr)]' : 'xl:grid-cols-[minmax(255px,310px)_minmax(0,1fr)_minmax(220px,280px)]'}`}>
      <aside aria-label="Inbox" className={`${mobilePane !== 'inbox' ? 'hidden xl:block' : ''} min-w-0 rounded-card border border-line bg-surface shadow-sm`}>
        <div className="space-y-2 border-b border-line p-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-section font-semibold text-content-primary">Inbox</h2>
            {canWorkInbound && workRows.length ? <form action={evaluateStarkInteraktPage}><input type="hidden" name="rowIds" value={workRows.map((row) => row.id).join(',')} /><PendingSubmitButton idleLabel="Evaluate page" pendingLabel="Evaluating…" pendingDetail={`Reviewing ${workRows.length} inquiries on this page`} className="rounded-ctl border border-line px-2 py-1 text-caption font-semibold text-content-brand" /></form> : null}
          </div>
          <FilterBar searchParams={searchParams} compact />
          {inboxScopes}
          {actionTabs}
        </div>
        <ReturningInquiryPreview compact result={returningData} search={searchParams} />
        <div className="divide-y divide-slate-100">
          {rows.map((row) => {
            const active = row.id === selected.id;
            const name = row.person_name || row.contact_name || row.company_name || 'Unnamed contact';
            const initials = name.trim().split(/\s+/).slice(0, 2).map((part: string) => Array.from(part)[0] ?? '').join('').toUpperCase();
            const ctwa = isCtwa(row);
            const requirement = row.pouch_type || row.packaging_type || (isIndiaMart(row) ? row.traits?.query_product_name : null);
            const activity = row.inbox_message_preview || requirement || 'Requirement not captured';
            const followUp = followUpDisplay(row.follow_up_scheduled_at);
            const queueClass = active ? 'bg-info-bg ring-1 ring-inset ring-info-border' : 'hover:bg-surface-2';
            return <Link prefetch={false} key={row.id} aria-current={active ? 'true' : undefined}
              href={paramsHref(searchParams, { review: row.id, panel: undefined, assignmentChanged: undefined, assigned: undefined, converted: undefined })}
              className={`flex gap-2.5 px-3 py-3 transition ${queueClass}`}>
              <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-ctl bg-info-bg text-small font-semibold text-info-fg">{initials}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2"><p className="truncate text-small font-semibold text-content-primary">{name}</p><span className="shrink-0 text-caption text-content-muted">{timeAgo(row.last_inbound_at || row.first_inquiry_at || row.source_modified_at)}</span></div>
                <p className="mt-0.5 truncate text-caption text-content-secondary" title={activity}>{activity}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1"><InboundNextAction action={row.next_action} /><ProviderBadge row={row} compact />{ctwa ? <CtwaHotLeadBadge compact /> : null}{followUp ? <span className={`rounded-pill border px-2 py-0.5 text-caption font-semibold ${followUp.className}`}>{followUp.label}</span> : null}</div>
              </div>
            </Link>;
          })}
        </div>
        <Pagination page={workspaceData.page} totalPages={workspaceData.totalPages} count={workspaceData.count} pageSize={workspaceData.pageSize} searchParams={searchParams} />
      </aside>

      <section id="inbound-conversation" data-inbound-pane={mobilePane} aria-label="Conversation" className={`${mobilePane !== 'chat' ? 'hidden xl:block' : ''} min-w-0 rounded-2xl border bg-white shadow-sm ${selectedIsCtwa ? 'border-orange-200 ring-1 ring-orange-100' : 'border-slate-200'}`}>
        {outsideQueue ? <p className="border-b border-blue-100 bg-blue-50 px-5 py-2 text-xs text-blue-900">Opened the requested inquiry. It is outside the current queue page or filters.</p> : null}
        <header className="space-y-2 rounded-t-card border-b border-line bg-surface p-3">
          <div className="flex flex-wrap items-start gap-2">
            <Link prefetch={false} href={paramsHref(searchParams, { review: undefined, panel: undefined })} className="xl:hidden rounded-ctl border border-line px-2.5 py-2 text-small font-semibold">Inbox</Link>
            <div className="min-w-0 flex-1"><h2 className="break-words text-section font-semibold text-content-primary">{customerName}</h2>
              <p className="break-words text-caption text-content-secondary">{selectedIsIndiaMart ? 'IndiaMART' : 'Interakt'} · {selected.setu_assigned_name || 'Pending assignment'}</p>
            </div>
            <Link prefetch={false} href={paramsHref(searchParams, { review: selected.id, panel: searchParams.panel === 'details' ? 'chat' : 'details' })} className="rounded-ctl border border-line px-2.5 py-2 text-small font-semibold">{searchParams.panel === 'details' ? 'Hide details' : 'Details'}</Link>
          </div>
          <div className="flex flex-wrap items-center gap-2"><InboundNextAction action={selected.next_action} /><LeadTypeBadge row={selected} />{selectedIsCtwa ? <CtwaHotLeadBadge /> : null}</div>
          {!canWorkSelected ? <div className="flex flex-wrap items-center gap-2 rounded-ctl border border-line p-2 text-small text-content-secondary">
            <span>{canClaimSelected ? 'This inquiry is in the shared inbox and has no Sales owner.' : 'Shared inbox: view only until assigned to you.'}</span>
            {canClaimSelected ? <form action={claimStarkSharedInboundInquiry}><input type="hidden" name="rowId" value={selected.id}/><PendingSubmitButton idleLabel="Take inquiry" pendingLabel="Assigning…" className="rounded-ctl bg-brand-700 px-3 py-2 text-white"/></form> : null}
          </div> : null}
          <div className="flex flex-wrap items-center gap-1.5" aria-label="Conversation actions">
            {selected.full_phone_number ? <a href={`tel:${selected.full_phone_number}`} className="rounded-ctl border border-line px-3 py-2 text-small font-semibold">Call</a> : null}
            {canWorkSelected ? <InboundActionDialog key={selected.id + ':call'} label="Log call"><form action={logStarkInteraktCall} className="space-y-3"><input type="hidden" name="rowId" value={selected.id} /><div className="grid grid-cols-2 gap-2"><select name="disposition" aria-label="Call outcome" required className="rounded-xl border border-slate-200 px-3 py-2 text-xs"><option value="">Choose the outcome</option><option>Connected</option><option>No answer</option><option>Call back requested</option><option>Wrong number</option></select><input name="duration" aria-label="Call duration" maxLength={80} placeholder="Duration, e.g. 4 min" className="rounded-xl border border-slate-200 px-3 py-2 text-xs" /></div><textarea name="notes" aria-label="Call notes" maxLength={2000} rows={4} placeholder="Call notes" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs" /><PendingSubmitButton disabled={!canWorkSelected} idleLabel="Log call" pendingLabel="Saving call…" className="w-full rounded-xl bg-slate-900 px-3 py-2 text-xs font-black text-white" /><p className="text-[10px] leading-4 text-slate-500">For a callback, save the call and choose Follow-up in the conversation toolbar.</p></form></InboundActionDialog> : null}
            {selected.follow_up_unavailable ? <span role="status" className="text-caption text-content-muted">Follow-up status unavailable.</span> :
              <InboundFollowUpCard key={selected.id} rowId={selected.id} customerName={customerName} canWork={canWorkSelected}
                followUp={selected.follow_up_id ? { id: selected.follow_up_id, scheduledAt: selected.follow_up_scheduled_at, notes: selected.follow_up_notes } : null} />}
            {canWorkSelected ? <InboundActionDialog key={selected.id + ':meeting'} label="Schedule meeting"><StarkMeetingPanel entityType="inbound_lead" entityId={selected.id} customerName={customerName} customerEmail={selected.email} customerPhone={selected.full_phone_number} companyName={selected.company_name || customerName} canWork={canWorkSelected} compact /></InboundActionDialog> : null}
            {canWorkSelected ? <InboundActionDialog key={selected.id + ':note'} label="Add note"><form action={addStarkInboundQuickNote} className="space-y-2"><input type="hidden" name="rowId" value={selected.id} /><textarea name="note" required maxLength={2000} rows={3} aria-label="Internal note" placeholder="Add a quick sales note…" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs" /><PendingSubmitButton idleLabel="Save note" pendingLabel="Saving note…" className="mt-2 w-full rounded-lg bg-cyan-700 px-3 py-2 text-xs font-black text-white" /></form></InboundActionDialog> : null}
          </div>
        </header>

        <div className="space-y-3 p-3">
          {!selected.first_inquiry_at && !selectedIsIndiaMart ? <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3"><p className="text-xs font-bold text-amber-900">Historical conversation is not backfilled yet</p><p className="mt-1 text-[11px] leading-5 text-amber-800">This contact may have rich history in Interakt. Setu Flow is not treating missing historical evidence as a negative qualification decision.</p></div> : null}
          {conversation.error ? <p className="rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{conversation.error}</p> : null}
          <InboundConversationPanel threadFirst conversationKey={selected.id} messages={customerMessages} {...history} customerName={customerName} />
          <section id="message-customer" className="rounded-card border border-line bg-surface p-3">
            <SalesMessageComposer compact rowId={selected.id} customerName={customerName} companyName={selected.company_name} packagingType={selected.packaging_type || indiaMartProduct} pouchType={selected.pouch_type} quantityText={selected.quantity_text} replyWindowOpen={whatsappReplyWindowOpen} canSend={canWorkSelected} />
          </section>

          <details className="rounded-card border border-line p-3"><summary className="cursor-pointer text-small font-semibold text-content-primary">Activity &amp; internal notes</summary>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><p className="text-[10px] font-black uppercase tracking-[0.12em] text-blue-600">Call activity & notes</p><p className="mt-1 text-xs text-slate-500">Internal sales context stays with this inbound inquiry and carries into the Lead notes when converted.</p></div>

            </div>
            <div className="mt-3 space-y-2">
              {activityMessages.length ? activityMessages.map((message) => <div key={message.id} className="rounded-lg border border-slate-200 bg-white px-3 py-2"><div className="flex items-center justify-between gap-3"><span className="text-[9px] font-black uppercase tracking-wide text-slate-500">{message.event_type === 'internal_note' ? 'Note' : message.event_type === 'call_logged' ? 'Call' : message.event_type?.startsWith('inbound_manual_review') ? 'Review' : 'Meeting'}</span><span className="text-[9px] text-slate-400">{timeAgo(message.sent_at || message.received_at)}</span></div><p className="mt-1 text-xs font-semibold text-slate-800">{message.message_text || 'Activity logged'}</p><p className="mt-1 text-[9px] text-slate-400">{message.actor_name || 'Stark Packmate'}</p></div>) : <p className="rounded-lg border border-dashed border-slate-200 bg-white px-3 py-3 text-[10px] text-slate-400">No call activity or notes yet.</p>}
            </div>
          </details>
          {canWorkSelected ? <details className="rounded-xl border border-line bg-surface p-4">
            <summary className="cursor-pointer text-small font-semibold">{selected.action_review_at ? 'Marked for review' : 'Mark for review'}</summary>
            {selected.action_review_at ? <div className="mt-3 space-y-2">
              <p className="text-small">{selected.action_review_reason}</p>
              <form action={clearStarkInboundReview}><input type="hidden" name="rowId" value={selected.id} /><PendingSubmitButton idleLabel="Clear review" pendingLabel="Clearing…" /></form>
            </div> : <form action={setStarkInboundReview} className="mt-3 space-y-2">
              <input type="hidden" name="rowId" value={selected.id} />
              <label className="block text-small">Reason for review<textarea name="reason" required maxLength={400} rows={2} className="mt-1 block w-full rounded-ctl border border-line p-2" /></label>
              <PendingSubmitButton idleLabel="Mark for review" pendingLabel="Saving…" />
            </form>}
            <p className="mt-2 text-small text-content-muted">Internal only. This does not message the customer or change the assigned owner.</p>
            <form action={markStarkInboundBadInquiry} className="mt-3 space-y-2 border-t border-line pt-3">
              <input type="hidden" name="rowId" value={selected.id} />
              <label className="flex items-center gap-2 text-small"><input type="checkbox" name="confirmBadInquiry" value="yes" required /> Mark as bad inquiry</label>
              <PendingSubmitButton idleLabel="Hide inquiry" pendingLabel="Hiding…" />
            </form>
          </details> : null}
        </div>
      </section>

      <aside id="inbound-details" aria-label="Customer details" className={`${searchParams.panel === 'details' && requestedId ? '' : searchParams.panel === 'chat' ? 'hidden' : 'hidden xl:block'} min-w-0 space-y-2`}>
        <div className="rounded-card border border-line bg-surface p-3">
          <div className="flex items-start justify-between gap-2"><h2 className="text-section font-semibold text-content-primary">Customer details</h2>
            <Link prefetch={false} href={paramsHref(searchParams, { review: selected.id, panel: 'chat' })} className="rounded-ctl border border-line px-2 py-1 text-small font-semibold">Close</Link>
          </div>
          <p className="mt-1 break-words text-small font-semibold">{customerName}</p>
          {selected.full_phone_number ? <div className="mt-1 flex items-center gap-2 text-small"><span>{selected.full_phone_number}</span><CopyPhoneButton phone={selected.full_phone_number} compact /></div> : null}
          <dl className="mt-2 space-y-2 border-t border-line pt-2 text-small">
            <div><dt className="text-caption text-content-muted">Sales owner</dt><dd className="font-semibold">{selected.setu_assigned_name || 'Unassigned'}</dd></div>
            <div><dt className="text-caption text-content-muted">Product interest</dt><dd className="font-semibold">{selected.pouch_type || selected.packaging_type || indiaMartProduct || 'Not captured'}</dd></div>
            <div><dt className="text-caption text-content-muted">Next follow-up</dt><dd className="font-semibold">{selected.follow_up_unavailable ? 'Unavailable' : followUpDisplay(selected.follow_up_scheduled_at)?.label ?? 'Not scheduled'}</dd></div>
          </dl>
          {canWorkSelected ? <a href="#create-lead" className="mt-3 block rounded-ctl bg-brand-700 px-3 py-2 text-center text-small font-semibold text-white">Convert to lead</a> : null}
          {canManageAssignments ? <Link prefetch={false} href="/leads/inbound/assignments" className="mt-2 block rounded-ctl border border-line px-3 py-2 text-center text-small font-semibold">Manage assignments</Link> : null}
        </div>
        <details className={`rounded-card border p-3 ${selectedIsCtwa ? 'border-orange-200 bg-orange-50/70' : 'border-slate-200 bg-white'}`}>
          <summary className="cursor-pointer text-small font-semibold text-content-primary">Qualification details</summary>
          <div className="mt-3 flex flex-wrap gap-2"><ProviderBadge row={selected} /><LeadTypeBadge row={selected} />{selectedIsCtwa ? <CtwaHotLeadBadge /> : null}</div>
          <div className="mt-3 space-y-2 text-xs">{summaryRows.map(([label, value, required]) => { const display = summaryValue(value, required); return <div key={label} className="flex items-start justify-between gap-3"><span className="text-slate-500">{label}</span><span className={`max-w-[170px] text-right font-semibold ${display.className}`}>{display.text}</span></div>; })}</div>
          {selected.quantity_text ? <p className="mt-3 rounded-lg bg-blue-50 px-2.5 py-2 text-[10px] leading-4 text-blue-700">Quantity is sales context, not a gate. Small runs can be samples/prototypes; Sales decides whether to proceed.</p> : null}
          <details className="mt-3 border-t border-slate-100 pt-3"><summary className="cursor-pointer text-[11px] font-bold text-blue-600">Edit qualification details</summary><form action={saveStarkInteraktQualification} className="mt-3 space-y-2"><input type="hidden" name="rowId" value={selected.id} /><input type="hidden" name="status" value="reviewed" />{[['companyName','Company',selected.company_name],['brandName','Brand',selected.brand_name],['packagingType','Packaging',selected.packaging_type || indiaMartProduct],['pouchType','Pouch type',selected.pouch_type],['quantityText','Quantity / requirement size',selected.quantity_text],['dimensionsPrint','Dimensions / print',selected.dimensions_print],['deliveryLocation','Delivery location',selected.delivery_location],['buyingTimeline','Buying timeline',selected.buying_timeline],['industry','Industry',selected.industry]].map(([name,label,value]) => <label key={name} className="block text-[9px] font-bold uppercase text-slate-500">{label}<input name={name} defaultValue={value || ''} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs normal-case text-slate-800" /></label>)}<input type="hidden" name="personName" value={selected.person_name || selected.contact_name || ''} /><textarea name="qualificationNotes" defaultValue={selected.qualification_notes || ''} placeholder="Qualification notes" rows={3} className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs" /><PendingSubmitButton disabled={!canWorkSelected} idleLabel="Save details" pendingLabel="Saving…" className="w-full rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white" /></form></details>
          <InboundConversationPanel intelligenceOnly messages={customerMessages} customerName={customerName} captured={{ companyName: selected.company_name, brandName: selected.brand_name, packagingType: selected.packaging_type || indiaMartProduct, pouchType: selected.pouch_type, quantityText: selected.quantity_text, industry: selected.industry, dimensionsPrint: selected.dimensions_print, deliveryLocation: selected.delivery_location, buyingTimeline: selected.buying_timeline }} evidenceAnswers={compactAnswers.map((answer) => ({ label: answer.label, value: answer.answer_text || '—' }))} />
        </details>

        {(selected.proposed_company_name || selected.proposed_brand_name || latestEvidence) ? <section className="rounded-2xl border border-violet-200 bg-violet-50 p-4 shadow-sm"><h3 className="text-[10px] font-black uppercase tracking-[0.12em] text-violet-700">✨ Setu Guru identity evidence</h3>{selected.proposed_company_name ? <div className="mt-3"><p className="text-[10px] text-violet-600">Suggested company</p><p className="text-sm font-black text-violet-950">{selected.proposed_company_name}</p>{canWorkSelected ? <form action={acceptStarkInteraktCompanySuggestion} className="mt-2"><input type="hidden" name="rowId" value={selected.id} /><input type="hidden" name="kind" value="company" /><PendingSubmitButton idleLabel="Use this company" pendingLabel="Saving…" className="rounded-lg bg-white px-2.5 py-1.5 text-[10px] font-bold text-violet-700" /></form> : null}</div> : null}{selected.proposed_brand_name ? <div className="mt-3"><p className="text-[10px] text-violet-600">Suggested brand</p><p className="text-sm font-black text-violet-950">{selected.proposed_brand_name}</p>{canWorkSelected ? <form action={acceptStarkInteraktCompanySuggestion} className="mt-2"><input type="hidden" name="rowId" value={selected.id} /><input type="hidden" name="kind" value="brand" /><PendingSubmitButton idleLabel="Use this brand" pendingLabel="Saving…" className="rounded-lg bg-white px-2.5 py-1.5 text-[10px] font-bold text-violet-700" /></form> : null}</div> : null}{latestEvidence?.evidence ? <p className="mt-3 text-[10px] leading-4 text-violet-700">Evidence: {latestEvidence.evidence}</p> : null}</section> : null}



        <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 shadow-sm">
          <div className="flex items-center justify-between"><h3 className="text-[10px] font-black uppercase tracking-[0.12em] text-emerald-800">Setu Guru</h3><span className="text-[9px] font-bold text-emerald-700">{currentGuru.label}</span></div>
          <p className="mt-2 text-xs font-bold text-emerald-950">{selected.computed_band}</p>
          {leadBlockers.length ? <p className="mt-2 text-[11px] leading-5 text-emerald-800">Sales handoff still needs: {leadBlockers.map(missingLabel).join(', ')}.</p> : <p className="mt-2 text-[11px] leading-5 text-emerald-800">Ready for Lead. Sales can proceed now; MOQ is not enforced here.</p>}
          {laterEnrichment.length ? <div className="mt-2 rounded-lg border border-emerald-100 bg-white/70 px-2.5 py-2"><p className="text-[9px] font-black uppercase tracking-wide text-emerald-700">Can collect during quote preparation</p><p className="mt-1 text-[10px] leading-4 text-emerald-800">{laterEnrichment.map(missingLabel).join(' · ')}</p></div> : null}
          {canWorkSelected && selected.guru_evaluation_status !== 'evaluated' ? <form action={evaluateStarkInteraktPage} className="mt-3"><input type="hidden" name="rowIds" value={selected.id} /><PendingSubmitButton idleLabel="✨ Evaluate this inquiry" pendingLabel="Evaluating inquiry…" pendingDetail="Setu Guru is reviewing the latest captured evidence" className="w-full rounded-lg border border-emerald-300 bg-white px-3 py-2 text-[10px] font-bold text-emerald-800" /></form> : null}
        </section>

        <section id="create-lead" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><h3 className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-600">Sales decision</h3><p className="mt-2 text-xs font-bold text-slate-950">Create Lead</p><p className="mt-1 text-[10px] leading-4 text-slate-500">Setu Guru advises; the salesperson decides. Duplicate checking always runs. The assigned Sales owner carries into the permanent Setu Lead, and captured packaging is carried into quote preparation.</p><form action={createStarkInteraktLeadOverride} className="mt-3 space-y-2"><input type="hidden" name="rowId" value={selected.id} />{leadBlockers.length ? <select name="overrideReason" required className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"><option value="">Why create now?</option><option>Customer confirmed by phone</option><option>Sufficient information to proceed</option><option>Existing relationship</option><option>Salesperson judgement</option></select> : <input type="hidden" name="overrideReason" value="Sales handoff requirements satisfied" />}<PendingSubmitButton disabled={!canWorkSelected} idleLabel="＋ Create Lead" pendingLabel="Creating Lead…" pendingDetail="Checking duplicates and carrying the captured requirement into the Lead" className="w-full rounded-xl bg-slate-950 px-3 py-2.5 text-xs font-black text-white" /></form><div className="mt-2 grid grid-cols-2 gap-2"><form action={updateStarkInteraktIntakeStatus}><input type="hidden" name="rowId" value={selected.id} /><input type="hidden" name="status" value="needs_info" /><PendingSubmitButton disabled={!canWorkSelected} idleLabel="Needs info" pendingLabel="Saving…" className="w-full rounded-lg border border-amber-200 px-2 py-2 text-[10px] font-bold text-amber-700" /></form><form action={updateStarkInteraktIntakeStatus}><input type="hidden" name="rowId" value={selected.id} /><input type="hidden" name="status" value="nurture" /><PendingSubmitButton disabled={!canWorkSelected} idleLabel="Nurture" pendingLabel="Saving…" className="w-full rounded-lg border border-slate-200 px-2 py-2 text-[10px] font-bold text-slate-600" /></form></div></section>

        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><h3 className="text-[10px] font-black uppercase tracking-[0.12em] text-blue-600">Source</h3><div className="mt-3 space-y-2 text-xs">{[['Provider', selected.provider_label || (selectedIsIndiaMart ? 'IndiaMART' : 'Interakt')], ['Channel', selected.channel_source || (selectedIsIndiaMart ? 'IndiaMART' : 'WhatsApp')], ['Acquisition', selected.acquisition_type], ['Platform', selected.ad_platform], ['Owner', selected.setu_assigned_name || selected.interakt_assignee_name]].map(([label,value]) => <div key={label} className="flex justify-between gap-3"><span className="text-slate-500">{label}</span><strong className="text-right text-slate-800">{value || '—'}</strong></div>)}</div>{selected.ad_url ? <a href={selected.ad_url} target="_blank" rel="noreferrer" className="mt-3 block rounded-lg bg-violet-50 px-3 py-2 text-[10px] font-bold text-violet-700">Open Meta ad ↗</a> : null}<details className="mt-3"><summary className="cursor-pointer text-[10px] font-bold text-slate-500">Technical attribution</summary><div className="mt-2 space-y-1 text-[9px] text-slate-500"><p>Campaign: {selected.meta_campaign_id || '—'}</p><p>Ad set: {selected.meta_adset_id || '—'}</p><p>Ad: {selected.meta_ad_id || '—'}</p></div></details></section>
      </aside>
    </div>
  </div>;
}

function Header({ canWorkInbound, canManageAssignments, canSeePending }: { canWorkInbound: boolean; canManageAssignments: boolean; canSeePending: boolean }) {
  return <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm"><div><div className="flex items-center gap-2"><span className="rounded-full bg-blue-600 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-white">Inbound</span><h1 className="text-lg font-black text-slate-950">Sales Inbox</h1></div><p className="mt-1 text-xs text-slate-500">Review Interakt and IndiaMART buyer inquiries, qualify them, and move the right opportunities into the permanent Lead pipeline.</p></div><div className="flex flex-wrap items-center gap-2"><Link prefetch={false} href="/leads" className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600">Lead Queue</Link><Link prefetch={false} href="/leads/meetings" className="rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 text-xs font-bold text-violet-700">Customer Meetings</Link>{canSeePending ? <Link prefetch={false} href={returningHref({})} className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700">Returning customers</Link> : null}{canSeePending ? <Link prefetch={false} href="/leads/inbound/pending-assignment" className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">Pending assignment</Link> : null}{canManageAssignments ? <Link prefetch={false} href="/leads/inbound/assignments" className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700">Manage assignments</Link> : null}{canWorkInbound ? <form action={refreshStarkInteraktStaging}><PendingSubmitButton idleLabel="↻ Sync Interakt" pendingLabel="Syncing Interakt…" pendingDetail="Checking Interakt for new or updated contacts" className="rounded-xl bg-slate-950 px-3 py-2 text-xs font-bold text-white" /></form> : null}</div></div>;
}

function Kpis({ kpis, searchParams }: { kpis: Awaited<ReturnType<typeof readInboundWorkspaceV2>>['kpis']; searchParams: SearchParams }) {
  const metricValue = (value: number | null) => value === null ? 'Unavailable' : value.toLocaleString();
  const items = [
    { label: 'Active', value: metricValue(kpis.active), detail: `${metricValue(kpis.browsingHidden)} browsing hidden`, icon: '◉', tone: 'blue', metric: 'active' },
    { label: 'Replied inquiries', value: metricValue(kpis.inquiries), detail: 'Marked replied in the inbox', icon: '💬', tone: 'violet', metric: 'inquiries' },
    { label: 'Needs info', value: metricValue(kpis.needsInfo), detail: 'Sales handoff gaps', icon: '◇', tone: 'amber', metric: 'needs_info' },
    { label: 'Ready', value: metricValue(kpis.ready), detail: 'Marked ready', icon: '✓', tone: 'emerald', metric: 'ready' },
    { label: 'Follow-ups', value: metricValue(kpis.followUps), detail: `${metricValue(kpis.overdue)} overdue · ${metricValue(kpis.dueToday)} today`, icon: '⏰', tone: 'amber', metric: 'follow_up' },
    { label: 'Guru coverage', value: kpis.evaluated === null || kpis.active === null ? 'Unavailable' : `${metricValue(kpis.evaluated)}/${metricValue(kpis.active)}`, detail: `${metricValue(kpis.newEvidence)} new evidence · ${metricValue(kpis.pending)} pending`, icon: '✨', tone: 'indigo', metric: 'evaluated' },
  ] as const;
  const tones: Record<string, string> = { blue: 'border-blue-100 bg-gradient-to-br from-white to-blue-50/70 hover:border-blue-300', violet: 'border-violet-100 bg-gradient-to-br from-white to-violet-50/70 hover:border-violet-300', rose: 'border-rose-100 bg-gradient-to-br from-white to-rose-50/70 hover:border-rose-300', amber: 'border-amber-100 bg-gradient-to-br from-white to-amber-50/70 hover:border-amber-300', emerald: 'border-emerald-100 bg-gradient-to-br from-white to-emerald-50/70 hover:border-emerald-300', indigo: 'border-indigo-100 bg-gradient-to-br from-white to-indigo-50/70 hover:border-indigo-300' };
  return <section aria-label="Inbound scope totals"><p className="mb-1 text-caption text-content-muted">Totals for the selected inbox, owner and provider. Search and action filters apply to the list below.</p><div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-7">{items.map((item) => <Link prefetch={false} key={item.label} href={inboundScopeMetricHref(searchParams, item.metric)} className={`group rounded-2xl border px-4 py-3 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${tones[item.tone]}`}><div className="flex items-center justify-between gap-2"><p className="text-[9px] font-black uppercase tracking-[0.12em] text-slate-500">{item.label}</p><span className="text-sm opacity-70 transition group-hover:scale-110">{item.icon}</span></div><p className="mt-1 text-xl font-black text-slate-950">{String(item.value)}</p><p className="mt-1 truncate text-[9px] text-slate-400">{item.detail}</p></Link>)}</div></section>;
}

function InboxScopes({ canSeeTeam, ready, searchParams }: { canSeeTeam: boolean; ready: boolean; searchParams: SearchParams }) {
  const scope = canSeeTeam ? searchParams.inbox ?? (searchParams.owner ? 'owner' : 'team') : 'mine';
  const options = canSeeTeam ? [['mine', 'My Inbox'], ['team', 'All inbound'], ...(ready ? [['unassigned', 'Unassigned']] : [])] : [['mine', 'My Inbox']];
  return <nav aria-label="Inbox scope" className="flex flex-wrap gap-1">{options.map(([id, label]) =>
    <Link prefetch={false} key={id} aria-current={scope === id ? 'page' : undefined}
      href={paramsHref(searchParams, { inbox: id === 'team' ? undefined : id, owner: undefined, page: undefined, review: undefined, panel: undefined })}
      className={scope === id ? 'rounded-ctl bg-info-bg px-2.5 py-1.5 text-caption font-semibold text-info-fg' : 'rounded-ctl border border-line px-2.5 py-1.5 text-caption font-semibold text-content-secondary'}>{label}</Link>)}</nav>;
}

function ActionQueueTabs({ summary, facets, searchParams }: { facets?: { reconnect: number; follow_up_work: number } | null; summary: Awaited<ReturnType<typeof readInboundWorkspaceV2>>['actionSummary']; searchParams: SearchParams }) {
  const queue = activeInboundQueue(searchParams.queue);
  const queues = summary ? { ...summary.counts, ...facets } : null;
  const quickFilters = [
    [undefined, 'All matching', summary?.total],
    ['reply_now', 'Reply now', queues?.reply_now],
    ...(facets ? [['reconnect', 'Reconnect', facets.reconnect]] : []),
    [facets ? 'follow_up_work' : 'follow_up', 'Follow-ups', facets ? facets.follow_up_work : queues?.follow_up],
    ...(facets && queue === 'follow_up' ? [['follow_up', 'Follow-ups and Reconnect', queues?.follow_up]] : []),
    ['review', 'Review', queues?.review], ['waiting', 'Waiting', queues?.waiting],
  ] as const;
  return <nav aria-label="Inbound action queues" className="flex flex-wrap gap-1">
    {quickFilters.map(([key, label, count]) => key && !summary ? null :
      <Link prefetch={false} key={label} aria-current={(queue ?? undefined) === key ? 'page' : undefined}
        href={paramsHref(searchParams, { queue: key as string | undefined, page: undefined, review: undefined, panel: undefined })}
        className={(queue ?? undefined) === key ? 'rounded-ctl border border-info-border bg-info-bg px-2 py-1.5 text-caption font-semibold text-info-fg' : 'rounded-ctl border border-line bg-surface px-2 py-1.5 text-caption font-semibold text-content-secondary'}>
        {label}{typeof count === 'number' ? ` (${count.toLocaleString()})` : ''}
      </Link>)}
    {!summary ? <p role="status" className="text-caption text-content-muted">Action queue counts are temporarily unavailable.</p> : null}
  </nav>;
}

function FilterBar({ searchParams, compact = false }: { searchParams: SearchParams; compact?: boolean }) {
  const channelFilterValue = ['ctwa', 'instagram', 'whatsapp'].includes(String(searchParams.source ?? '').toLowerCase()) ? String(searchParams.source) : 'all';
  const clearHref = paramsHref(searchParams, { q: undefined, inbox: undefined, panel: undefined, provider: undefined, status: undefined, guru: undefined, source: undefined, owner: undefined, sort: undefined, queue: undefined, page: undefined, review: undefined });
  // With a Next client-side tab change the server filters can change while
  // React preserves uncontrolled input state. Reinitialize on filter changes,
  // not on pagination or when opening another inquiry.
  const activeFilterKey = JSON.stringify([
    searchParams.q ?? '', searchParams.status ?? 'all', searchParams.guru ?? 'all',
    channelFilterValue, searchParams.owner ?? '', searchParams.sort ?? 'recent',
  ]);
  const compactSearch = compact ? <form method="get" action="/leads/inbound" role="search" className="flex gap-1.5">
    {(['view','inbox','queue','provider','columns','status','guru','source','owner','sort'] as const).map(key => searchParams[key] ? <input type="hidden" name={key} key={key} value={searchParams[key]} /> : null)}
    <input key={searchParams.q ?? ''} name="q" aria-label="Search inbound by name, company or phone" defaultValue={searchParams.q || ''} placeholder="Name, company or phone" className="min-w-0 flex-1 rounded-ctl border border-line px-2 py-2 text-small" />
    <button className="rounded-ctl bg-brand-700 px-2.5 py-2 text-small font-semibold text-white">Search</button>
  </form> : null;
  const controls = <div className={compact ? 'space-y-2 pt-2' : 'flex flex-wrap items-end gap-2 rounded-card border border-line bg-surface px-4 py-3'}>
    <form key={activeFilterKey} action="/leads/inbound"  method="get" className="flex min-w-0 flex-1 flex-wrap items-end gap-2">
      <input type="hidden" name="view" value={searchParams.view || 'review'} />
      {searchParams.inbox ? <input type="hidden" name="inbox" value={searchParams.inbox} /> : null}
      {searchParams.queue ? <input type="hidden" name="queue" value={searchParams.queue} /> : null}
      {searchParams.provider ? <input type="hidden" name="provider" value={searchParams.provider} /> : null}
      {searchParams.columns ? <input type="hidden" name="columns" value={searchParams.columns} /> : null}
      {compact ? <input type="hidden" name="q" value={searchParams.q ?? ''} /> : <label className="min-w-0 flex-1 text-caption font-semibold text-content-muted">Search<input name="q" defaultValue={searchParams.q || ''} placeholder="Search by name, company or phone" className="mt-1 w-full rounded-ctl border border-line px-3 py-2 text-small" /></label>}
      <Select name="status" label="Segment" value={searchParams.status || 'all'} options={[["all","All"],["new","New"],["inquiries","Replied inquiries"],["needs_info","Needs info"],["ready","Ready"],["follow_up","Follow-ups"],["overdue","Overdue follow-ups"],["due_today","Due today"],["upcoming","Upcoming follow-ups"],["history_pending","History pending"]]} />
      <Select name="guru" label="Setu Guru" value={searchParams.guru || 'all'} options={[["all","All"],["evaluated","Evaluated"],["new_evidence","New evidence"],["partial_history","History pending"],["pending","Pending"]]} />
      <Select name="source" label="Channel" value={channelFilterValue} options={[["all","All channels"],["ctwa","CTWA"],["instagram","Instagram"],["whatsapp","WhatsApp"]]} />
      <OwnerFilterSelect value={searchParams.owner || ''} />
      <Select name="sort" label="Sort" value={searchParams.sort || 'recent'} options={[["recent","Most recent"],["oldest","Oldest"],["score","Highest score"],["name","Name A-Z"]]} />
      <button className="rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-black text-white">Apply</button>
      <Link prefetch={false} href={clearHref} className="rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-bold text-slate-500">Clear</Link>
    </form>
    <InboundViewControls view={searchParams.view || 'review'} columns={searchParams.columns} />
  </div>;
  return compact ? <div className="min-w-0 space-y-2">{compactSearch}<details>
    <summary className="cursor-pointer text-caption font-semibold text-content-brand">More filters &amp; list view</summary>
    {controls}
  </details></div> : controls;
}

function Select({ name, label, value, options }: { name: string; label: string; value: string; options: string[][] }) {
  return <label className="text-[9px] font-bold uppercase text-slate-500">{label}<select name={name} defaultValue={value} className="mt-1 block rounded-xl border border-slate-200 px-3 py-2 text-xs normal-case">{options.map(([optionValue, text]) => <option key={optionValue} value={optionValue}>{text}</option>)}</select></label>;
}

function ListView({ rows, workspaceData, searchParams, canWorkInbound, viewerId, managerAccess }: { rows: readonly any[]; workspaceData: any; searchParams: SearchParams; canWorkInbound: boolean; viewerId?: string; managerAccess: boolean }) {
  const workRows = rows.filter(row => managerAccess || row.setu_assigned_user_id === viewerId);
  const columns = selectedColumns(searchParams.columns);
  const show = (id: string) => columns.has(id);
  return <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3"><div><h2 className="text-sm font-black text-slate-950">Inbound contacts</h2><p className="mt-0.5 text-[10px] text-slate-500">{workspaceData.count.toLocaleString()} matching records · 30 per page</p></div>{canWorkInbound && workRows.length ? <form action={evaluateStarkInteraktPage}><input type="hidden" name="rowIds" value={workRows.map((row) => row.id).join(',')} /><PendingSubmitButton idleLabel="✨ Evaluate page" pendingLabel="Evaluating…" pendingDetail={`Reviewing ${workRows.length} assigned contacts`} className="rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 text-[10px] font-black text-violet-700" /></form> : null}</div>
    <div className="overflow-x-auto"><table className="min-w-full border-collapse text-left"><thead className="bg-slate-50/80"><tr>
      {show('contact') ? <th className="whitespace-nowrap px-4 py-3 text-[10px] font-black uppercase tracking-wide text-slate-500">Contact</th> : null}{show('phone') ? <th className="whitespace-nowrap px-4 py-3 text-[10px] font-black uppercase tracking-wide text-slate-500">Phone</th> : null}{show('company') ? <th className="whitespace-nowrap px-4 py-3 text-[10px] font-black uppercase tracking-wide text-slate-500">Company</th> : null}{show('requirement') ? <th className="whitespace-nowrap px-4 py-3 text-[10px] font-black uppercase tracking-wide text-slate-500">Requirement</th> : null}{show('status') ? <th className="whitespace-nowrap px-4 py-3 text-[10px] font-black uppercase tracking-wide text-slate-500">Status</th> : null}{show('last_note') ? <th className="min-w-[280px] px-4 py-3 text-[10px] font-black uppercase tracking-wide text-slate-500">Last note</th> : null}{show('quantity') ? <th className="whitespace-nowrap px-4 py-3 text-[10px] font-black uppercase tracking-wide text-slate-500">Quantity</th> : null}{show('source') ? <th className="whitespace-nowrap px-4 py-3 text-[10px] font-black uppercase tracking-wide text-slate-500">Source</th> : null}{show('owner') ? <th className="whitespace-nowrap px-4 py-3 text-[10px] font-black uppercase tracking-wide text-slate-500">Owner</th> : null}{show('guru') ? <th className="whitespace-nowrap px-4 py-3 text-[10px] font-black uppercase tracking-wide text-slate-500">Setu Guru</th> : null}{show('score') ? <th className="whitespace-nowrap px-4 py-3 text-[10px] font-black uppercase tracking-wide text-slate-500">Score</th> : null}{show('last_activity') ? <th className="whitespace-nowrap px-4 py-3 text-[10px] font-black uppercase tracking-wide text-slate-500">Last activity</th> : null}{show('follow_up') ? <th className="whitespace-nowrap px-4 py-3 text-[10px] font-black uppercase tracking-wide text-slate-500">Follow-up</th> : null}{show('needs_reply') ? <th className="whitespace-nowrap px-4 py-3 text-[10px] font-black uppercase tracking-wide text-slate-500">Reply</th> : null}<th className="px-4 py-3 text-right text-[10px] font-black uppercase tracking-wide text-slate-500">Action</th>
    </tr></thead><tbody className="divide-y divide-slate-100">
      {rows.map((row) => { const guru = guruLabel(row.guru_evaluation_status); const ctwa = isCtwa(row); const requirement = row.pouch_type || row.packaging_type || (isIndiaMart(row) ? row.traits?.query_product_name : null) || 'Not captured'; return <tr key={row.id} className={`group transition ${ctwa ? 'bg-orange-50/55 hover:bg-orange-100/70' : 'hover:bg-blue-50/30'}`}>
        {show('contact') ? <td className="px-4 py-3"><div className="flex items-center gap-1.5"><p className="whitespace-nowrap text-xs font-black text-slate-900">{row.person_name || row.contact_name || 'Unnamed contact'}</p><ProviderBadge row={row} compact /><LeadTypeBadge row={row} compact /></div>{row.email ? <p className="mt-0.5 text-[9px] text-slate-400">{row.email}</p> : null}</td> : null}
        {show('phone') ? <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-700"><div className="flex items-center gap-2"><span>{row.full_phone_number || '—'}</span>{row.full_phone_number ? <CopyPhoneButton phone={row.full_phone_number} compact /> : null}</div></td> : null}{show('company') ? <td className="max-w-[220px] px-4 py-3"><p className="truncate text-xs font-semibold text-slate-700">{row.company_name || row.brand_name || 'Not confirmed'}</p></td> : null}{show('requirement') ? <td className="max-w-[250px] px-4 py-3"><p className="truncate text-xs font-semibold text-slate-700">{requirement}</p>{row.industry ? <p className="mt-0.5 truncate text-[9px] text-slate-400">{row.industry}</p> : null}</td> : null}{show('status') ? <td className="whitespace-nowrap px-4 py-3"><span className="inline-flex rounded-full border border-blue-200 bg-blue-50 px-2 py-1 text-[9px] font-black capitalize text-blue-700">{String(row.intake_status || 'new').replace(/_/g, ' ')}</span></td> : null}{show('last_note') ? <td className="min-w-[280px] px-4 py-3"><div className="flex items-start gap-2"><div className="min-w-0 flex-1"><p className="line-clamp-2 text-xs font-semibold text-slate-800">{row.last_note || 'No note yet'}</p>{row.last_note ? <p className="mt-1 text-[9px] text-slate-400">{row.last_note_actor || 'Team'} · {timeAgo(row.last_note_at)}</p> : null}</div>{canWorkInbound && (managerAccess || row.setu_assigned_user_id === viewerId) ? <details className="relative shrink-0"><summary title="Add note" className="flex h-7 w-7 cursor-pointer list-none items-center justify-center rounded-full border border-cyan-200 bg-cyan-50 text-sm font-black text-cyan-700">＋</summary><form action={addStarkInboundQuickNote} className="absolute right-0 z-30 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-3 text-left shadow-xl"><input type="hidden" name="rowId" value={row.id} /><textarea name="note" required maxLength={2000} rows={3} placeholder="Add a quick note…" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs" /><PendingSubmitButton idleLabel="Save note" pendingLabel="Saving…" className="mt-2 w-full rounded-lg bg-cyan-700 px-3 py-2 text-xs font-black text-white" /></form></details> : null}</div></td> : null}{show('quantity') ? <td className="whitespace-nowrap px-4 py-3 text-xs font-semibold text-slate-700">{row.quantity_text || '—'}</td> : null}
        {show('source') ? <td className="px-4 py-3"><p className="whitespace-nowrap text-xs font-semibold text-slate-700">{row.computed_source}</p>{ctwa ? <div className="mt-1"><CtwaHotLeadBadge compact /></div> : null}</td> : null}{show('owner') ? <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-700">{row.setu_assigned_name || 'Pending assignment'}</td> : null}{show('guru') ? <td className="px-4 py-3"><span className={`inline-flex whitespace-nowrap rounded-full border px-2 py-1 text-[9px] font-bold ${guru.className}`}>{guru.icon} {guru.label}</span></td> : null}{show('score') ? <td className="px-4 py-3"><div className="flex flex-col items-start gap-1"><span className={`inline-flex rounded-full border px-2 py-1 text-[10px] font-black ${scoreClass(Number(row.computed_score ?? 0))}`}>{row.computed_score ?? 0}</span>{ctwa ? <span className="text-[9px] font-black text-orange-700">+15 CTWA intent</span> : null}</div></td> : null}{show('last_activity') ? <td className="whitespace-nowrap px-4 py-3"><p className="text-xs font-semibold text-slate-700">{timeAgo(row.last_inbound_at || row.first_inquiry_at || row.source_modified_at)}</p><p className="mt-0.5 text-[9px] text-slate-400"><SystemTime timestamp={row.last_inbound_at || row.first_inquiry_at || row.source_modified_at} compact timeZone={STARK_TIME_ZONE} /></p></td> : null}{show('follow_up') ? <td className="whitespace-nowrap px-4 py-3">{(() => { const followUp = followUpDisplay(row.follow_up_scheduled_at); return followUp ? <span className={`inline-flex rounded-full border px-2 py-1 text-[9px] font-black ${followUp.className}`}>{followUp.label}</span> : <span className="text-[9px] font-bold text-slate-400">None</span>; })()}</td> : null}{show('needs_reply') ? <td className="px-4 py-3"><InboundNextAction action={row.next_action} /></td> : null}
        <td className="px-4 py-3 text-right"><Link prefetch={false} href={paramsHref(searchParams, { view: 'review', review: row.id })} className={`inline-flex rounded-lg border bg-white px-3 py-1.5 text-[10px] font-black transition ${ctwa ? 'border-orange-300 text-orange-800 group-hover:bg-orange-600 group-hover:text-white' : 'border-blue-200 text-blue-700 group-hover:bg-blue-600 group-hover:text-white'}`}>Review</Link></td>
      </tr>; })}
    </tbody></table></div>
    <Pagination page={workspaceData.page} totalPages={workspaceData.totalPages} count={workspaceData.count} pageSize={workspaceData.pageSize} searchParams={searchParams} />
  </section>;
}

function Pagination({ page, totalPages, count, pageSize, searchParams }: { page: number; totalPages: number; count: number; pageSize: number; searchParams: SearchParams }) {
  const start = count === 0 || (page - 1) * pageSize >= count ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, count);
  const startPage = totalPages <= 5 ? 1 : Math.min(Math.max(1, page - 2), Math.max(1, totalPages - 4));
  return <div className="border-t border-slate-100 px-4 py-3"><p className="text-center text-[10px] text-slate-500">{start > 0 ? `Inbox page range: ${start}–${end} of ${count}` : 'No records on this page'}</p><div className="mt-2 flex items-center justify-center gap-1"><Link prefetch={false} aria-disabled={page <= 1} href={paramsHref(searchParams, { page: String(Math.max(1, page - 1)), review: undefined })} className={`rounded-lg border px-2.5 py-1.5 text-[10px] font-bold ${page <= 1 ? 'pointer-events-none border-slate-100 text-slate-300' : 'border-slate-200 text-slate-600'}`}>‹ Prev</Link>{Array.from({ length: Math.min(5, totalPages) }, (_, index) => startPage + index).map((candidate) => <Link prefetch={false} key={candidate} href={paramsHref(searchParams, { page: String(candidate), review: undefined })} className={`rounded-lg px-2.5 py-1.5 text-[10px] font-bold ${candidate === page ? 'bg-blue-600 text-white' : 'border border-slate-200 text-slate-600'}`}>{candidate}</Link>)}<Link prefetch={false} aria-disabled={page >= totalPages} href={paramsHref(searchParams, { page: String(Math.min(totalPages, page + 1)), review: undefined })} className={`rounded-lg border px-2.5 py-1.5 text-[10px] font-bold ${page >= totalPages ? 'pointer-events-none border-slate-100 text-slate-300' : 'border-slate-200 text-slate-600'}`}>Next ›</Link></div></div>;
}
