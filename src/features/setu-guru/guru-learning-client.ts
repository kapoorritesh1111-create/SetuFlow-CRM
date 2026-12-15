import { inferGuruAnswerActions, readGuruAnswerActionIds, type GuruAnswerActionId } from '@/lib/setu-guru/answer-actions';
import { readGuruRecordFaqIntent } from '@/lib/setu-guru/guru-record-faq-intent';
import { guruRecordAnswerLinks, type GuruRecordAnswerLink } from '@/lib/setu-guru/record-answer-link';
import { guruNavigationFaq } from '@/lib/setu-guru/navigation-faq';
import { useCallback, useEffect, useState } from 'react';
import { classifyFilteredLeadCount } from '@/lib/setu-guru/lead-count-intent';
import { isSetuGuruOrgSearchQuestion, shouldUseLiveResearch } from '@/lib/setu-guru/guru-response-policy';
import { isStarkCommercialQuestion } from '@/lib/setu-guru/stark-commercial-intent';
import { canUseLearnedGuruAnswer, isLearnedPackagingApplicationQuestion } from '@/lib/setu-guru/learning-knowledge';

export type GuruLearningCapabilities = { enabled: boolean; canTeach: boolean; canPracticeTeaching: boolean; expertAvailable: boolean; canReviewExpert: boolean };
export type GuruKnowledgeCitation =
  | { title: string; version: number; knowledgeId: string }
  | { title: string; version: number; source: 'sprint52_workflow' | 'stark_commercial' | 'crm_record' };
export type GuruLearningAnswer = { answer: string; citation: GuruKnowledgeCitation; actions: GuruAnswerActionId[]; recordLinks?: GuruRecordAnswerLink[]; href?: '/quick-quote' };
export type GuruExpertCase = { caseId: string; href: string; question: string; status: 'asked' | 'answered'; answer?: string };

const disabled: GuruLearningCapabilities = { enabled: false, canTeach: false, canPracticeTeaching: false, expertAvailable: false, canReviewExpert: false };
const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const scope = '/api/setu-guru/learning';

function dataObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export async function guruLearningRequest(suffix = '', request?: RequestInit) {
  const response = await fetch(scope + suffix, { cache: 'no-store', ...request });
  const data = dataObject(await response.json().catch(() => ({})));
  if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Setu Guru could not complete the request. Please try again.');
  return data;
}

export const guruLearningJson = (body: unknown, signal?: AbortSignal): RequestInit => ({
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
});

export function readGuruCapabilities(data: unknown): GuruLearningCapabilities {
  const options = dataObject(data);
  if (options.enabled !== true) return disabled;
  return { enabled: true, canTeach: options.canTeach === true, canPracticeTeaching: options.canPracticeTeaching === true, expertAvailable: options.expertAvailable === true, canReviewExpert: options.canReviewExpert === true };
}

export function useGuruLearningCapabilities(active: boolean, scopeKey = '') {
  const [attempt, setAttempt] = useState(0);
  const retryAccess = useCallback(() => setAttempt((previous) => previous + 1), []);
  const [session, setSession] = useState<{scopeKey: string; attempt: number; capabilities: GuruLearningCapabilities; accessError: boolean} | null>(null);
  useEffect(() => {
    if (!active) { setSession(null); return; }
    const controller = new AbortController();
    const finish = (capabilities: GuruLearningCapabilities, accessError = false) => {
      if (!controller.signal.aborted) setSession({scopeKey, attempt, capabilities, accessError});
    };
    const timeout = setTimeout(() => {
      finish(disabled, true);
      controller.abort();
    }, 6000);
    void guruLearningRequest('', { signal: controller.signal })
      .then((data) => finish(readGuruCapabilities(data), typeof data.enabled !== 'boolean'))
      .catch(() => finish(disabled, true))
      .finally(() => clearTimeout(timeout));
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [active, scopeKey, attempt]);
  if (active && session?.scopeKey === scopeKey && session.attempt === attempt) {
    return { ...session.capabilities, checkingAccess: false, accessError: session.accessError, retryAccess };
  }
  return { ...disabled, checkingAccess: active, accessError: false, retryAccess };
}

export function getGuruExpertMention(question: string): string | null {
  return /^@akshay(?=[\s,.!:?]|$)/i.test(question.trim())
    ? question.trim().replace(/^@akshay[\s,.!:?]*/i, '').trim()
    : null;
}

export const STARK_COMMERCIAL_UNAVAILABLE = 'I couldn’t verify the current rule. Check Quick Quote or ask your pricing owner before quoting.';
export const CRM_RECORD_UNAVAILABLE = 'I couldn’t verify that record from your current workspace. Check that you’re in Stark Packmate, then try the lead name or phone number again.';
export function isStarkPilotGuidance(question: string) {
  // Only the server decides whether org-specific help matches. This client
  // preflight must not bundle the workspace's guide text for other tenants.
  const q = question.trim();
  if (readGuruRecordFaqIntent(q) || isStarkCommercialQuestion(q)) return true;
  if (shouldUseLiveResearch(q) || classifyFilteredLeadCount(q)) return false;
  if (isLearnedPackagingApplicationQuestion(q) && !isSetuGuruOrgSearchQuestion(q)) return true;
  return /^(?:(?:how|where|what|when|why|can|could|should|do|does|after|if|is|are)\b|(?:i|we) (?:can|need|want|am|think)|(?:ask akshay|teach guru|schedule|log|open|start|use)\b)/i.test(q);
}
export function shouldUseGuruLearning(question: string) {
  return isStarkPilotGuidance(question) || (!isSetuGuruOrgSearchQuestion(question) && canUseLearnedGuruAnswer(question));
}

export function waitingForGuruAccess(checkingAccess: boolean, input: string) {
  const question = input.trim();
  return checkingAccess && Boolean(question) && !guruNavigationFaq(question) && !readGuruRecordFaqIntent(question) &&
    (getGuruExpertMention(question) !== null || shouldUseGuruLearning(question));
}

export function readGuruLearningAnswer(data: unknown): GuruLearningAnswer | null {
  const payload = dataObject(data);
  const source = dataObject(payload.citation);
  if (typeof payload.answer !== 'string' || !payload.answer.trim()
    || typeof source.title !== 'string' || !source.title.trim()
    || typeof source.version !== 'number' || !Number.isSafeInteger(source.version) || source.version < 1) return null;
  if (source.source === 'crm_record') {
    const recordLinks = guruRecordAnswerLinks(payload.recordLinks, payload.recordHref, payload.recordLinkLabel);
    return { answer: payload.answer, citation: { title: source.title, version: source.version, source: 'crm_record' }, actions: [], recordLinks };
  }
  if (source.source === 'sprint52_workflow' || source.source === 'stark_commercial') {
    return { answer: payload.answer,
      citation: { title: source.title, version: source.version, source: source.source },
      actions: source.source === 'sprint52_workflow' ? readGuruAnswerActionIds(payload.actions) : payload.href === '/quick-quote' ? ['quickQuote'] : [],
      ...(source.source === 'stark_commercial' && payload.href === '/quick-quote' ? { href: '/quick-quote' } : {}),
    };
  }
  if (typeof source.knowledgeId !== 'string' || !idPattern.test(source.knowledgeId)) return null;
  return { answer: payload.answer, citation: { title: source.title, version: source.version, knowledgeId: source.knowledgeId }, actions: inferGuruAnswerActions(payload.answer) };
}

export async function askGuruKnowledge(question: string, route: string, signal?: AbortSignal) {
  if (!shouldUseGuruLearning(question)) return null;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) return null;
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, (isStarkCommercialQuestion(question) || readGuruRecordFaqIntent(question)) ? 10000 : 5000);
  try {
    return readGuruLearningAnswer(await guruLearningRequest('/query', guruLearningJson({ question, route }, controller.signal)));
  } catch { return null; }
  finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

export function getGuruExpertHref(href: unknown) {
  if (typeof href !== 'string' || !href.startsWith('/') || href.startsWith('//') || href.includes('\\')) return null;
  const destination = new URL(href, 'https://setu-guru.invalid');
  if (destination.origin !== 'https://setu-guru.invalid' || !['/setu-guru', '/dashboard'].includes(destination.pathname)
    || destination.searchParams.get('chat') !== 'open') return null;
  const conversationId = destination.searchParams.get('conversation_id');
  if (!conversationId || !idPattern.test(conversationId)) return null;
  // The dashboard redirects some phones and workspace roles before Chat mounts.
  return '/setu-guru?' + new URLSearchParams({ chat: 'open', conversation_id: conversationId });
}

export function readGuruExpertCases(data: unknown): GuruExpertCase[] {
  const cases = dataObject(data).cases;
  if (!Array.isArray(cases)) return [];
  return cases.flatMap((item): GuruExpertCase[] => {
    const row = dataObject(item);
    const href = getGuruExpertHref(row.href);
    if (typeof row.caseId !== 'string' || !idPattern.test(row.caseId) || !href
      || typeof row.question !== 'string' || !row.question.trim()) return [];
    const answer = typeof row.answer === 'string' ? row.answer.trim() : '';
    if (row.status === 'answered' && answer) return [{ caseId: row.caseId, href, question: row.question, status: 'answered', answer }];
    return [{ caseId: row.caseId, href, question: row.question, status: 'asked' }];
  }).slice(0, 30);
}

export type GuruKnowledgeEntry = { id: string; question: string; answer: string; version: number; source: 'text' | 'voice' | 'expert' };
export type GuruLearningSummary = { knowledge: GuruKnowledgeEntry[]; activity: { topic: string; outcome: string; count: number }[]; workflow: { event: string; count: number }[] };

export function readGuruLearningSummary(data: unknown): GuruLearningSummary {
  const payload = dataObject(data);
  const objects = (value: unknown) => Array.isArray(value) ? value.map(dataObject) : [];
  const knowledge = objects(payload.knowledge).flatMap((row): GuruKnowledgeEntry[] =>
    typeof row.id === 'string' && idPattern.test(row.id) && typeof row.question === 'string' && typeof row.answer === 'string'
    && typeof row.version === 'number' && Number.isSafeInteger(row.version) && row.version > 0
    && (row.source === 'text' || row.source === 'voice' || row.source === 'expert')
      ? [{ id: row.id, question: row.question, answer: row.answer, version: row.version, source: row.source }] : []);
  const activity = objects(payload.activity).flatMap((row): GuruLearningSummary['activity'] =>
    typeof row.topic === 'string' && typeof row.outcome === 'string' && typeof row.count === 'number' && Number.isSafeInteger(row.count)
      ? [{ topic: row.topic, outcome: row.outcome, count: row.count }] : []);
  const workflow = objects(payload.workflow).flatMap((row): GuruLearningSummary['workflow'] =>
    typeof row.event_type === 'string' && typeof row.count === 'number' && Number.isSafeInteger(row.count)
      ? [{ event: row.event_type, count: row.count }] : []);
  return { knowledge, activity, workflow };
}
