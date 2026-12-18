'use client';

import { readGuruRecordFaqIntent } from '@/lib/setu-guru/guru-record-faq-intent';
import type { GuruRecordAnswerLink } from '@/lib/setu-guru/record-answer-link';
import { guruNavigationFaq } from '@/lib/setu-guru/navigation-faq';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import RightDrawer from '@/components/RightDrawer';
import { FaIcon } from '@/components/ui/fa-icon';
import { cn } from '@/lib/utils';
import { collectSetuGuruPageContext } from '@/lib/setu-guru/page-context';
import { useTrialTour } from '@/features/trial/tour-provider';
import { getBestSetuGuruHelpTopic, getRouteHelpSummary, getSetuGuruActionHref, getSetuGuruRouteTopics, SETU_GURU_DISPATCH_CHECKLIST, type SetuGuruHelpTopic } from '@/lib/setu-guru/help-registry';
import { isSetuGuruComplianceQuestion, isSetuGuruOrgSearchQuestion, isSetuGuruPricingDefaultQuestion } from '@/lib/setu-guru/guru-response-policy';
import { SetuGuruFab } from '@/features/setu-guru/setu-guru-fab';
import { askGuruKnowledge, getGuruExpertMention, isStarkPilotGuidance, CRM_RECORD_UNAVAILABLE, STARK_COMMERCIAL_UNAVAILABLE, shouldUseGuruLearning, useGuruLearningCapabilities, waitingForGuruAccess, type GuruKnowledgeCitation } from './guru-learning-client';
import { isStarkCommercialQuestion, resolveStarkFaqTurn } from '@/lib/setu-guru/stark-commercial-intent';
import { GuruLearningTools } from './guru-learning-tools';
import { GuruAnswerLinks } from './guru-answer-links';
import { guruAnswerActionClass, guruComposerFieldClass, guruSendButtonClass } from './guru-interaction-styles';
import { formatGuruAnswerText, inferGuruAnswerActions, type GuruAnswerActionId } from '@/lib/setu-guru/answer-actions';

type HsnCatalogReview = {
  productId?: string;
  productName: string;
  currentHsn: string;
  suggestedHsn: string;
  suggestedBasis?: string;
  matchesCatalog?: boolean;
  needsApproval?: boolean;
};

type TrialShowStepAction = { type: 'show_step'; stepId: string; route: string; title: string };

type ChatMessage = {
  id: string;
  role: 'assistant' | 'user';
  content: string;
  actions?: string[];
  actionHref?: string | null;
  actionHrefs?: Record<string, string | null>;
  rows?: Array<Record<string, unknown>>;
  hsnCatalogReview?: HsnCatalogReview | null;
  sourceQuestion?: string;
  knowledgeCitation?: GuruKnowledgeCitation;
  answerLinks?: GuruAnswerActionId[];
  recordLinks?: GuruRecordAnswerLink[];
  tone?: 'normal' | 'loading' | 'error' | 'success';
  /** S24-TRIAL-205: registry-validated guided-tour step suggested by the trial coach. */
  trialAction?: TrialShowStepAction | null;
};

function isPageHelpQuestion(question: string) {
  const q = question.toLowerCase();
  return ['help', 'what can you do', 'what should i do', 'guide me', 'how do i use this page', 'what is this page'].some((phrase) => q.includes(phrase));
}

function isPackagingPricingRoute(pathname: string) {
  return pathname === '/admin/packaging-templates' || pathname.startsWith('/admin/packaging-templates/');
}

function isPackagingPricingQuestion(question: string) {
  const q = question.toLowerCase();
  return [
    'price', 'pricing', 'calculate', 'calculation', 'material', 'm2', 'm²', 'sqm', 'square metre', 'square meter',
    'pouch', 'gusset', 'finish', 'add-on', 'addon', 'zipper', 'moq', 'quantity tier', 'multiplier', 'setup', 'pre-press',
    'prepress', 'rush', 'waste', 'lead time', 'flexo', 'cylinder', 'why', 'how does this work', 'help',
  ].some((phrase) => q.includes(phrase));
}

function packagingPricingMessage(question: string): ChatMessage {
  const q = question.toLowerCase();
  const focusedOnAddons = ['finish', 'add-on', 'addon', 'zipper'].some((word) => q.includes(word));
  const focusedOnMaterial = ['material', 'm2', 'm²', 'sqm', 'square metre', 'square meter', 'gusset', 'area'].some((word) => q.includes(word));
  const focusedOnMoq = ['moq', 'quantity', 'tier', 'multiplier'].some((word) => q.includes(word));
  const focusedOnFlexo = ['flexo', 'cylinder', 'repeat length', 'web width'].some((word) => q.includes(word));

  const intro = 'This Packaging Pricing Template uses the same calculation engine as Quote Builder, so the preview is the safest place to test one known quote before activation.';
  const area = 'For “Pouch with front + back + gusset”, area per pouch = Width × (Height + Gusset) × 2 ÷ 1,000,000. Waste then increases that to billable area: Area × (1 + Waste %).';
  const material = 'Material cost per pouch = Billable area × Material rate per m². The preview line shows the material total for the full quantity; the final unit price divides the complete job total back to one pouch / piece.';
  const print = 'Printing uses the configured color multiplier. Print cost is the extra amount above the 1.00× material basis, so a 1.00× tier adds no print charge; a higher multiplier adds the difference.';
  const addons = 'A finish/add-on set to “per pouch / piece” adds that rate to every pouch. A finish set to “per m²” uses Billable area × Finish rate. Tick the option under “Finishes / add-ons to test” in Live Preview to include it.';
  const moq = 'MOQ blocks quantities below the minimum. Quantity-tier multipliers adjust the variable per-unit subtotal for the matching quantity range.';
  const setup = 'Setup / pre-press charges are job-level charges. They are added to the job total and then amortized across the quantity when SETU Flow shows price per pouch.';
  const flexo = 'For Flexo, cylinder cost is a one-time job charge based on the configured repeat-length tier rate × number of colors. If an existing cylinder is explicitly marked for reuse, that cylinder charge is waived.';
  const rush = 'Rush uplift applies to the variable priced subtotal after the quantity tier. It does not multiply fixed setup or cylinder charges.';
  const total = 'Final job total = variable subtotal after quantity tier + applicable finish/add-on pricing + rush uplift + job-level setup/service charges. Price per pouch / piece = Final job total ÷ Quantity.';

  const parts = [intro];
  if (focusedOnMaterial) parts.push(area, material);
  if (focusedOnAddons) parts.push(addons);
  if (focusedOnMoq) parts.push(moq);
  if (focusedOnFlexo) parts.push(flexo);
  if (!focusedOnMaterial && !focusedOnAddons && !focusedOnMoq && !focusedOnFlexo) parts.push(area, material, print, addons, moq, setup, rush, total);
  else parts.push(setup, rush, total);

  return {
    id: `packaging-pricing-${Date.now()}`,
    role: 'assistant',
    content: parts.join('\n\n'),
    actions: ['Check the live preview', 'Review template blockers'],
  };
}

function topicMessage(topic: SetuGuruHelpTopic, _routeTitle: string): ChatMessage {
  const approval = topic.approvalRules.length ? [`Human approval boundary: ${topic.approvalRules.join(' ')}`] : [];
  return {
    id: `${topic.id}-${Date.now()}`,
    role: 'assistant',
    content: [topic.summary, ...topic.answer, ...approval].join('\n\n'),
    actions: topic.actions,
  };
}

function rowText(row: Record<string, unknown>, key: string) {
  const value = row[key];
  return value === null || value === undefined ? '' : String(value);
}

function isExternalSourceUrl(value: string) {
  return /^https?:\/\//.test(value);
}

function isSourceRow(row: Record<string, unknown>) {
  return Boolean(row.citation || row.url || row.type === 'official' || row.type === 'trade_reference' || row.type === 'market_reference' || row.type === 'internal_review');
}

function actionKey(action: string) {
  return action.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function actionHrefFor(message: ChatMessage, action: string) {
  return message.actionHrefs?.[action] ?? message.actionHrefs?.[actionKey(action)] ?? message.actionHref ?? getSetuGuruActionHref(action);
}

function confidenceBadge(confidence: unknown) {
  const c = String(confidence ?? '').toLowerCase();
  if (c === 'high') return <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-emerald-700 ring-1 ring-emerald-200">High confidence</span>;
  if (c === 'medium') return <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-amber-700 ring-1 ring-amber-200">Medium confidence</span>;
  if (c === 'low') return <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-rose-700 ring-1 ring-rose-200">Low confidence</span>;
  return null;
}

function riskBadge(riskLevel: unknown) {
  const r = String(riskLevel ?? '').toLowerCase();
  if (r === 'high') return <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-rose-700 ring-1 ring-rose-200">High risk — approval required</span>;
  if (r === 'medium') return <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-amber-700 ring-1 ring-amber-200">Review before applying</span>;
  return null;
}

function provenanceBadge(type: unknown) {
  const t = String(type ?? '').toLowerCase().replaceAll('_', ' ');
  if (!t) return null;
  const colors: Record<string, string> = {
    official: 'text-sky-700 ring-sky-200 bg-sky-50',
    'trade reference': 'text-indigo-700 ring-indigo-200 bg-indigo-50',
    'market reference': 'text-violet-700 ring-violet-200 bg-violet-50',
    'internal review': 'text-slate-700 ring-slate-200 bg-slate-50',
    'live org data': 'text-emerald-700 ring-emerald-200 bg-emerald-50',
    'approval required': 'text-amber-700 ring-amber-200 bg-amber-50',
    'self service': 'text-teal-700 ring-teal-200 bg-teal-50',
  };
  const cls = colors[t] ?? 'text-slate-500 ring-slate-200 bg-white';
  return <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] ring-1 ${cls}`}>{t}</span>;
}

function SourceCard({ row, index }: { row: Record<string, unknown>; index: number }) {
  const sourceUrl = rowText(row, 'url');
  const fetchedAt = rowText(row, 'fetchedAt') || rowText(row, 'fetched_at');
  const fetchStatus = rowText(row, 'fetchStatus') || rowText(row, 'fetch_status');
  const isStale = fetchStatus === 'unavailable';
  return (
    <div className="setu-guru-source-row rounded-2xl border border-sky-100 bg-sky-50/70 px-3 py-3 text-xs text-slate-700">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {row.citation ? <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-black text-sky-700 ring-1 ring-sky-200">{rowText(row, 'citation')}</span> : null}
            {provenanceBadge(row.type)}
            {confidenceBadge(row.confidence)}
            {riskBadge(row.riskLevel ?? row.risk_level)}
            {isStale ? <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 ring-1 ring-amber-200">Source unavailable</span> : null}
          </div>
          <div className="mt-2 font-semibold text-slate-950">{rowText(row, 'name') || rowText(row, 'title') || `Research source ${index + 1}`}</div>
        </div>
        {isExternalSourceUrl(sourceUrl) ? <a href={sourceUrl} target="_blank" rel="noreferrer" className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[11px] font-bold text-sky-700 ring-1 ring-sky-200 hover:bg-sky-100">Open source</a> : null}
      </div>
      {row.next ? <p className="mt-2 leading-5 text-slate-600">{rowText(row, 'next')}</p> : null}
      {fetchedAt ? <p className="mt-1.5 text-[10px] text-slate-400">Retrieved: {fetchedAt}</p> : null}
      {sourceUrl && !isExternalSourceUrl(sourceUrl) ? <p className="mt-2 rounded-xl bg-white px-2 py-1 text-[11px] text-slate-500 ring-1 ring-slate-200">Reference: {sourceUrl}</p> : null}
    </div>
  );
}

function ResultRows({ rows }: { rows: Array<Record<string, unknown>> }) {
  if (!rows.length) return null;
  const sources = rows.filter(isSourceRow);
  const records = rows.filter(row => !isSourceRow(row));
  return (
    <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
      {records.slice(0, 6).map((row, index) => {
        return (
          <div key={String(row.id ?? index)} className="rounded-2xl bg-slate-50 px-3 py-2 text-xs text-slate-700">
            <div className="mb-1 flex flex-wrap items-center gap-1.5">{provenanceBadge(row.type)}{confidenceBadge(row.confidence)}{riskBadge(row.riskLevel ?? row.risk_level)}</div>
            <div className="font-semibold text-slate-950">{String(row.name ?? row.company ?? row.contact ?? 'Result')}</div>
            <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-slate-500">
              {Object.entries(row)
                .filter(([key, value]) => !['id', 'name', 'company', 'contact', 'confidence', 'riskLevel', 'risk_level', 'type'].includes(key) && value !== null && value !== undefined && value !== '')
                .slice(0, 4)
                .map(([key, value]) => <span key={key} className="rounded-full bg-white px-2 py-0.5 ring-1 ring-slate-200">{key}: {String(value)}</span>)}
            </div>
          </div>
        );
      })}
      {sources.length > 0 && <details className="text-xs">
        <summary className="cursor-pointer font-medium">Research sources</summary>
        <div className="mt-2 space-y-2">{sources.slice(0, 6).map((row, index) => <SourceCard key={String(row.id ?? index)} row={row} index={index} />)}</div>
      </details>}
    </div>
  );
}

export function SetuGuruWidget({ pathname, routeTitle, organizationName, roleLabel }: { pathname: string; routeTitle: string; organizationName?: string | null; roleLabel: string }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const pilot = useGuruLearningCapabilities(drawerOpen, organizationName ?? '');
  const [requestedAsk, setRequestedAsk] = useState<{ version: number; question: string } | null>(null);
  const pilotAnswerRequest = useRef<AbortController | null>(null);
  useEffect(() => () => pilotAnswerRequest.current?.abort(), [pathname, organizationName]);
  const router = useRouter();
  const trialTour = useTrialTour();

  const handleShowStep = useCallback((action: TrialShowStepAction) => {
    void fetch('/api/setu-guru/trial-step', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stepId: action.stepId, route: pathname }),
    }).catch(() => undefined);
    setDrawerOpen(false);
    const onStepRoute = pathname === action.route || pathname.startsWith(`${action.route}/`);
    if (onStepRoute && trialTour?.showStep(action.stepId)) return;
    router.push(`${action.route}?guruStep=${encodeURIComponent(action.stepId)}`);
  }, [pathname, router, trialTour]);

  const [inputValue, setInputValue] = useState('');
  const waitingForPilot = waitingForGuruAccess(pilot.checkingAccess, inputValue);
  const [feedbackSaved, setFeedbackSaved] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isThinking, setIsThinking] = useState(false);
  const [guruOnline, setGuruOnline] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const [expertMode, setExpertMode] = useState(false);
  const closeDrawer = useCallback(() => { setDrawerOpen(false); setExpertMode(false); setRequestedAsk(null); }, []);
  const routeHelp = useMemo(() => getRouteHelpSummary(pathname), [pathname]);
  const quickPrompts = useMemo(() => {
    const topics = getSetuGuruRouteTopics(pathname);
    if (isPackagingPricingRoute(pathname)) return topics.filter((topic) => topic.id === 'packaging-templates').slice(0, 1);
    return topics.slice(0, 4);
  }, [pathname]);

  useEffect(() => { fetch('/api/setu-guru/health', { method: 'HEAD' }).then((r) => setGuruOnline(r.ok)).catch(() => setGuruOnline(false)); }, []);
  useEffect(() => {
    function handleDockOpen() { setDrawerOpen(true); }
    window.addEventListener('setu-guru:open', handleDockOpen);
    return () => window.removeEventListener('setu-guru:open', handleDockOpen);
  }, []);
  useEffect(() => {
    const content = isPackagingPricingRoute(pathname)
      ? 'Hi, I’m Setu Guru. I can explain how this Packaging Pricing Template calculates material, print, add-ons, MOQ tiers, setup, rush, Flexo cylinder charges, and the final price per pouch / piece.'
      : `Hi, I’m Setu Guru. I can help with ${routeHelp.routeTitle || routeTitle}: ${routeHelp.summary} Ask me about blockers, missing data, pricing defaults, HS codes, compliance, or what to do next.`;
    setRequestedAsk(null);
    setMessages([{ id: `welcome-${pathname}`, role: 'assistant', content }]);
  }, [pathname, organizationName, routeHelp.routeTitle, routeHelp.summary, routeTitle]);
  useEffect(() => { const target = scrollRef.current; if (!target) return; requestAnimationFrame(() => target.scrollTo({ top: target.scrollHeight, behavior: 'smooth' })); }, [messages, isThinking, drawerOpen]);

  function appendAssistant(content: string, tone: ChatMessage['tone'] = 'normal', extra?: Partial<ChatMessage>) {
    setMessages((current) => [...current, { id: `assistant-${Date.now()}`, role: 'assistant', content, tone, ...extra }]);
  }

  async function runOrgSearch(question: string, requestedMode?: string) {
    const loadingId = `loading-${Date.now()}`;
    const ctx = collectSetuGuruPageContext();
    setIsThinking(true);
    setMessages((current) => [...current, { id: loadingId, role: 'assistant', content: 'Looking that up…', tone: 'loading' }]);
    try {
      const mode = requestedMode ?? (isSetuGuruComplianceQuestion(question) ? 'quote_compliance' : undefined);
      const response = await fetch('/api/setu-guru/org-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, route: ctx.route || pathname, pageText: ctx.pageText, mode, liveWorkspaceState: ctx.liveWorkspaceState, pageContext: { routeKey: ctx.routeKey, helpTopicId: ctx.helpTopicId, helpFile: ctx.helpFile, summary: ctx.summary, liveSearchModes: ctx.liveSearchModes, suggestedPrompts: ctx.suggestedPrompts, approvalRequiredActions: ctx.approvalRequiredActions } }),
      });
      const payload: unknown = await response.json();
      const data = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
      setMessages((current) => current.filter((message) => message.id !== loadingId).concat({
        id: `org-${Date.now()}`,
        role: 'assistant',
        content: typeof data.answer === 'string' ? formatGuruAnswerText(data.answer) : 'I couldn’t find a match.',
        actions: Array.isArray(data.actions) ? data.actions.filter((action): action is string => typeof action === 'string') : typeof data.nextAction === 'string' ? [data.nextAction] : undefined,
        actionHref: typeof data.actionHref === 'string' ? data.actionHref : null,
        actionHrefs: data.actionHrefs && typeof data.actionHrefs === 'object' ? data.actionHrefs as Record<string, string | null> : undefined,
        answerLinks: typeof data.answer === 'string' && !data.actionHref && !data.actionHrefs && !data.actions && !data.nextAction ? inferGuruAnswerActions(data.answer) : undefined,
        rows: Array.isArray(data.rows) ? data.rows.filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object' && !Array.isArray(row))) : [],
        hsnCatalogReview: data.hsnCatalogReview && typeof data.hsnCatalogReview === 'object' ? data.hsnCatalogReview as HsnCatalogReview : null,
        trialAction: data.trialAction && typeof data.trialAction === 'object' && (data.trialAction as Record<string, unknown>).type === 'show_step' && typeof (data.trialAction as Record<string, unknown>).stepId === 'string' ? (data.trialAction as TrialShowStepAction) : null,
        sourceQuestion: question,
        tone: response.ok ? 'normal' : 'error',
      }));
    } catch (error) {
      setMessages((current) => current.filter((message) => message.id !== loadingId).concat({ id: `org-error-${Date.now()}`, role: 'assistant', content: error instanceof Error ? error.message : 'I could not search your organization data right now.', tone: 'error' }));
    } finally {
      setIsThinking(false);
      requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    }
  }

  async function runPricingDefaults(question: string) {
    const loadingId = `pricing-${Date.now()}`;
    const ctx = collectSetuGuruPageContext();
    setIsThinking(true);
    setMessages((current) => [...current, { id: loadingId, role: 'assistant', content: 'Preparing draft pricing calculator defaults…', tone: 'loading' }]);
    try {
      const response = await fetch('/api/setu-guru/pricing-defaults', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question, route: ctx.route || pathname, pageContext: ctx, action: 'suggest' }) });
      const payload: unknown = await response.json();
      const data = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
      setMessages((current) => current.filter((message) => message.id !== loadingId).concat({ id: `pricing-${Date.now()}`, role: 'assistant', content: typeof data.answer === 'string' ? data.answer : 'I prepared pricing guidance, but could not load default values.', actions: typeof data.nextAction === 'string' ? [data.nextAction] : undefined, actionHref: typeof data.actionHref === 'string' ? data.actionHref : null, tone: response.ok ? 'normal' : 'error' }));
    } catch (error) {
      setMessages((current) => current.filter((message) => message.id !== loadingId).concat({ id: `pricing-error-${Date.now()}`, role: 'assistant', content: error instanceof Error ? error.message : 'I could not prepare pricing calculator defaults right now.', tone: 'error' }));
    } finally {
      setIsThinking(false);
      requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    }
  }

  async function applyHsnUpdate(message: ChatMessage) {
    const review = message.hsnCatalogReview;
    if (!review?.productName || !review.suggestedHsn) {
      appendAssistant('I need a reviewed HSN recommendation before I can apply a catalog update. Please run HSN research first.', 'error');
      return;
    }
    const approved = window.confirm(`Apply reviewed HSN ${review.suggestedHsn} to ${review.productName}?`);
    if (!approved) {
      appendAssistant('No catalog update was applied. Human approval is required before Setu Guru changes product HSN values.');
      return;
    }
    const loadingId = `apply-hsn-${Date.now()}`;
    setIsThinking(true);
    setMessages((current) => [...current, { id: loadingId, role: 'assistant', content: `Applying reviewed HSN ${review.suggestedHsn} to ${review.productName}…`, tone: 'loading' }]);
    try {
      const response = await fetch('/api/setu-guru/apply-hsn', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...review, sourceQuestion: message.sourceQuestion, approved: true }) });
      const payload: unknown = await response.json();
      const data = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
      setMessages((current) => current.filter((item) => item.id !== loadingId).concat({ id: `apply-hsn-result-${Date.now()}`, role: 'assistant', content: typeof data.answer === 'string' ? data.answer : typeof data.error === 'string' ? data.error : 'Catalog HSN update finished.', tone: response.ok ? 'success' : 'error', actions: ['Open Product Management'] }));
    } catch (error) {
      setMessages((current) => current.filter((item) => item.id !== loadingId).concat({ id: `apply-hsn-error-${Date.now()}`, role: 'assistant', content: error instanceof Error ? error.message : 'I could not apply the catalog HSN update.', tone: 'error' }));
    } finally {
      setIsThinking(false);
    }
  }

  function askTopic(topic: SetuGuruHelpTopic) {
    const answer = isPackagingPricingRoute(pathname) && topic.id === 'packaging-templates' ? packagingPricingMessage(topic.title) : topicMessage(topic, routeHelp.routeTitle || routeTitle);
    setMessages((current) => [...current, { id: `user-${topic.id}-${Date.now()}`, role: 'user', content: topic.title }, answer]);
  }

  function runExistingAnswer(question: string) {
    if (isPackagingPricingRoute(pathname) && isPackagingPricingQuestion(question)) {
      setMessages((current) => [...current, packagingPricingMessage(question)]);
      requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
      return;
    }
    if (isSetuGuruPricingDefaultQuestion(question)) { void runPricingDefaults(question); return; }
    if (isSetuGuruOrgSearchQuestion(question)) { void runOrgSearch(question); return; }
    if (isPageHelpQuestion(question)) { void runOrgSearch(question, 'page_help'); return; }
    setMessages((current) => [...current, topicMessage(getBestSetuGuruHelpTopic(question, pathname), routeHelp.routeTitle || routeTitle)]);
    requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  }

  async function handleAsk(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = inputValue.trim();
    if (!question || isThinking || waitingForPilot) return;
    setInputValue('');
    const mention = pilot.expertAvailable ? getGuruExpertMention(question) : null;
    if (mention !== null) {
      setRequestedAsk({ version: Date.now(), question: mention });
      return;
    }
    const faqQuestion = resolveStarkFaqTurn(question, [...messages].reverse().find(m => m.role === 'user')?.content);
    setMessages((current) => [...current, { id: `user-${Date.now()}`, role: 'user', content: question }]);
    const navigation = guruNavigationFaq(question);
    if (navigation) {
      appendAssistant(navigation.answer, 'normal', { answerLinks: navigation.actions, sourceQuestion: question });
      requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
      return;
    }
    const recordIntent = readGuruRecordFaqIntent(question);
    const usesPilotAnswer = pilot.enabled && shouldUseGuruLearning(faqQuestion) &&
      (isStarkPilotGuidance(faqQuestion) || (!isPageHelpQuestion(question) && !(isPackagingPricingRoute(pathname) && isPackagingPricingQuestion(question))));
    if (recordIntent || usesPilotAnswer) {
      const controller = new AbortController();
      pilotAnswerRequest.current?.abort();
      pilotAnswerRequest.current = controller;
      setIsThinking(true);
      const loadingId = `stark-knowledge-${Date.now()}`;
      appendAssistant('Looking that up…', 'loading', { id: loadingId });
      const learned = await askGuruKnowledge(faqQuestion, pathname, controller.signal);
      setMessages((current) => current.filter((message) => message.id !== loadingId));
      setIsThinking(false);
      if (controller.signal.aborted) return;
      if (learned) {
        appendAssistant(learned.answer, 'normal', { knowledgeCitation: learned.citation, answerLinks: learned.actions, recordLinks: learned.recordLinks, sourceQuestion: question });
        requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
        return;
      }
    }
    if (recordIntent) {
      appendAssistant(CRM_RECORD_UNAVAILABLE, 'normal');
      return;
    }
    if (pilot.enabled && isStarkCommercialQuestion(faqQuestion)) {
      appendAssistant(STARK_COMMERCIAL_UNAVAILABLE, 'normal', { answerLinks: ['quickQuote'], sourceQuestion: question });
      return;
    }
    runExistingAnswer(question);
  }

  function handleAction(message: ChatMessage, action: string) {
    const key = actionKey(action);
    if (key.includes('check the live preview')) { appendAssistant('Use “Test your price” on the right. Enter the same dimensions, material, colors and quantity as a known manual quote, then tick each priced finish/add-on. The preview uses the same engine as Quote Builder.'); return; }
    if (key.includes('review template blockers')) { appendAssistant('Use Template check above the preview. Fix the listed items before activation: material rates, quantity tiers, setup/pre-press handling, rush pricing and standard lead time as applicable.'); return; }
    if (key.includes('approve catalog hsn update')) { void applyHsnUpdate(message); return; }
    if (key.includes('dispatch evidence checklist')) {
      appendAssistant(SETU_GURU_DISPATCH_CHECKLIST, 'normal', { actions: ['Check order blockers', 'Review order approval boundary'] });
      return;
    }
    if (key.includes('ask ai') || key.includes('evidence checklist')) { setInputValue('what evidence or documents are needed to fix this compliance blocker?'); appendAssistant('I queued an evidence-checklist question. Send it when ready; I will draft guidance only and will not clear or waive compliance.', 'success'); requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true })); return; }
    if (key.includes('order approval boundary')) { appendAssistant('Order approval boundary: Setu Guru can explain blockers, draft evidence checklists, and route to Orders, Compliance, or Documents. It must not advance order state, approve release, waive compliance, send dispatch documents, delete evidence, or change accepted terms. An authorized person takes those actions in the order workspace.', 'normal', { actions: ['Open Orders', 'Draft dispatch evidence checklist'] }); return; }
    if (key.includes('check order blockers')) { void runOrgSearch('Check this order for commercial, document, compliance, and dispatch blockers. Do not advance order state.', 'workflow_status'); return; }
    if (key.includes('ask live research') || key.includes('research follow up')) { setInputValue('Research this with sources and check the catalog before any write-back.'); appendAssistant('I queued a source-backed research follow-up. Send it when ready; no CRM value will be saved without approval.', 'success'); requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true })); return; }
    if (key.includes('review sources')) { appendAssistant('Open Research sources above if you need to verify the evidence. An authorized person must approve any HSN, duty, margin, compliance, or catalog change.', 'normal', { actions: ['Ask live research follow-up'] }); return; }
    if (key.includes('check blocker')) { void runOrgSearch('Check this page for live blockers and tell me what needs human approval.'); return; }
    const href = actionHrefFor(message, action);
    if (href) { window.location.assign(href); return; }
    setInputValue(action);
    appendAssistant(`I queued “${action}” in the composer so you can refine it before I act.`, 'success');
    requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  }

  function saveFeedback(label: 'helpful' | 'missing') {
    const last = messages[messages.length - 1];
    if (last?.knowledgeCitation) {
      // Never send tenant-only lessons through the legacy cross-workspace localStorage bridge.
      appendAssistant(label === 'missing'
        ? 'Use Ask @Akshay to report a correction privately. Only an authorized teacher can change the approved answer.'
        : 'Thanks for letting me know.');
      return;
    }
    const feedback = { label, lastMessage: messages[messages.length - 1]?.content ?? '', pathname, routeTitle, helpFile: routeHelp.helpFile, createdAt: new Date().toISOString() };
    const existingRaw = localStorage.getItem('setu-guru-feedback-log');
    const existing = existingRaw ? (JSON.parse(existingRaw) as unknown[]) : [];
    localStorage.setItem('setu-guru-feedback-log', JSON.stringify([feedback, ...existing].slice(0, 50)));
    setFeedbackSaved(true);
    window.setTimeout(() => setFeedbackSaved(false), 2200);
  }

  const launcher = (
    <div className="hidden md:block">
      <SetuGuruFab label="Toggle Setu Guru" online={guruOnline} onClick={() => drawerOpen ? closeDrawer() : setDrawerOpen(true)} className="fixed bottom-6 right-6 z-[610]" />
    </div>
  );

  return (
    <>
      {launcher}
      <RightDrawer open={drawerOpen} onClose={closeDrawer} title={undefined} widthClassName="sm:max-w-[430px]" bodyClassName="!p-0" hideHeader>
        <div className="flex h-full min-h-0 flex-col overflow-hidden bg-surface-app">
          <header className="shrink-0 border-b border-line bg-surface-1 px-5 py-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <div className="relative grid h-12 w-12 shrink-0 place-items-center rounded-full bg-slate-950 p-1">
                  <img src="/setu-guru/guru-avatar-128.png" alt="Setu Guru avatar" className="h-full w-full rounded-full object-contain" />
                  {guruOnline && <span className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-white bg-emerald-400" />}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2"><h2 className="truncate text-[17px] font-semibold text-content-primary">Setu Guru</h2>{guruOnline ? <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-emerald-700">Online</span> : <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500">Ready</span>}</div>
                  <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-slate-500"><span className="rounded-full bg-slate-100 px-2 py-1 font-medium">{routeHelp.routeTitle || routeTitle}</span><span className="rounded-full bg-slate-100 px-2 py-1 font-medium">{roleLabel}</span><span className="rounded-full bg-slate-100 px-2 py-1 font-medium">{organizationName ?? 'Setu Flow'}</span></div>
                </div>
              </div>
              <button type="button" onClick={closeDrawer} className="rounded-full border border-line px-3 py-2 text-xs font-medium text-content-secondary transition hover:bg-surface-2">Hide</button>
            </div>
          </header>
          <div ref={scrollRef} className={`min-h-0 flex-1 overscroll-contain px-4 ${expertMode ? "flex flex-col overflow-hidden py-1" : "overflow-y-auto py-4"}`}>
            {!expertMode && <div className="rounded-panel border border-line bg-surface-1 p-4 shadow-card">
              <p className="text-xs font-semibold uppercase tracking-[0.12em] text-content-secondary">Quick starts</p>
              <p className="mt-1 text-xs leading-5 text-content-secondary">{routeHelp.summary}</p>
              <div className="mt-3 grid grid-cols-2 gap-2">{quickPrompts.map((topic) => <button key={topic.id} type="button" onClick={() => askTopic(topic)} className="rounded-ctl border border-line bg-surface-2 px-3 py-3 text-left text-xs font-medium text-content-primary transition hover:bg-surface-3">{topic.title}</button>)}</div>
            </div>}
            {drawerOpen && <GuruLearningTools
              key={organizationName ?? ''}
              capabilities={pilot}
              route={pathname}
              lastQuestion={[...messages].reverse().find((message) => message.role === 'user')?.content}
              lastReviewedAnswer={messages.slice(messages.map((message) => message.role).lastIndexOf('user') + 1)
                .find((message) => message.knowledgeCitation && !('source' in message.knowledgeCitation))?.content}
              requestedAsk={requestedAsk}
              fitAskPanel
              onAskModeChange={setExpertMode}
              onOpenChat={closeDrawer}
            />}
            {!expertMode && <div className="mt-4 space-y-3 pb-2">
              {messages.map((message) => (
                <div key={message.id} className={cn('flex', message.role === 'user' ? 'justify-end' : 'justify-start')}>
                  <div className={cn('max-w-[88%]', message.role === 'assistant' ? 'pr-8' : 'pl-8')}>
                    {message.role === 'assistant' ? <div className="mb-1 flex items-center gap-2 pl-1"><div className="grid h-6 w-6 place-items-center rounded-full bg-slate-950 p-[2px]"><img src="/setu-guru/guru-avatar-128.png" alt="Setu Guru" className="h-full w-full rounded-full object-contain" /></div><span className="text-[11px] font-semibold text-content-secondary">Setu Guru</span></div> : null}
                    <div className={cn('rounded-panel px-4 py-3 text-sm leading-6 shadow-[0_8px_24px_rgba(15,23,42,0.04)]', message.role === 'user' ? 'rounded-br-md bg-brand-700 text-white' : message.tone === 'error' ? 'rounded-bl-md border border-danger-border bg-danger-bg text-danger-fg' : message.tone === 'success' ? 'rounded-bl-md border border-success-border bg-success-bg text-success-fg' : 'rounded-bl-md border border-line bg-surface-1 text-content-primary')}>
                      {message.content.split('\n\n').map((paragraph) => <p key={paragraph} className="mb-2 last:mb-0">{paragraph}</p>)}
                      <GuruAnswerLinks actions={message.answerLinks} recordLinks={message.recordLinks} />
                      <ResultRows rows={message.rows ?? []} />
                      {message.trialAction && trialTour ? <div className="mt-3 border-t border-slate-100 pt-3"><button type="button" onClick={() => handleShowStep(message.trialAction!)} className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-emerald-700"><FaIcon icon="hand-o-right" fixedWidth />Show me: {message.trialAction.title}</button></div> : null}
                      {message.actions?.length ? <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">{message.actions.map((action) => <button key={action} type="button" onClick={() => handleAction(message, action)} className={guruAnswerActionClass}>{action}</button>)}</div> : null}
                    </div>
                  </div>
                </div>
              ))}
            </div>}
          </div>
          {!expertMode && <footer className="shrink-0 border-t border-line bg-surface-1 px-4 pb-4 pt-3">
            <div className="mb-3 flex items-center justify-between gap-2"><div className="flex gap-2"><button type="button" onClick={() => saveFeedback('helpful')} className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700">Helpful</button><button type="button" onClick={() => saveFeedback('missing')} className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800">Missing detail</button></div><span className="text-[11px] text-content-secondary">{feedbackSaved ? 'Saved' : 'Live org search ready'}</span></div>
            <form onSubmit={handleAsk} className="flex items-end gap-2 rounded-panel border border-line bg-surface-1 p-2"><textarea aria-label="Ask Setu Guru" ref={inputRef} value={inputValue} onChange={(event) => setInputValue(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} rows={1} placeholder={isPackagingPricingRoute(pathname) ? 'Ask how material, add-ons, MOQ or the pouch price is calculated…' : 'Ask about this page, products, pricing defaults, buyers, HSN codes…'} className={`max-h-28 resize-none ${guruComposerFieldClass}`} /><button type="submit" disabled={isThinking || waitingForPilot} className={guruSendButtonClass} aria-label="Send message"><FaIcon icon={isThinking ? 'circle-o-notch' : 'send'} className={isThinking ? 'animate-spin' : undefined} /></button></form>
            {waitingForPilot && <p role="status" className="mt-2 text-xs text-content-muted">Checking access to workspace guidance…</p>}
            <p className="mt-2 px-1 text-center text-[11px] text-content-secondary">Setu Guru checks page context, the help registry, and live organization data. Humans approve prices, compliance, sends, and write-backs.</p>
          </footer>}
        </div>
      </RightDrawer>
    </>
  );
}
