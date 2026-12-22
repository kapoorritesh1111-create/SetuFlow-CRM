'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Clock3, LockKeyhole, Send } from 'lucide-react';
import { CHAT_CONVERSATION_ID } from './pilot';
import { parsePricingHelpApprovedUnit, parsePricingHelpCases, pricingHelpApprovedUnitCopy, type PricingHelpApprovedUnit, type PricingHelpCase } from './pricing-help-contract';

const api = '/api/setu-chat/pricing-help';
const button = 'rounded-ctl px-3 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2';

export function SetuChatPricingHelp({ userId, onOpenConversation }: {
  userId: string;
  onOpenConversation: (conversationId: string) => void | Promise<void>;
}) {
  const [cases, setCases] = useState<PricingHelpCase[]>([]);
  const [question, setQuestion] = useState('');
  const [role, setRole] = useState<'loading' | 'requester' | 'expert' | 'unavailable'>('loading');
  const [error, setError] = useState('');
  const [sendError, setSendError] = useState('');
  const [status, setStatus] = useState('');
  const [approved, setApproved] = useState<{ question: string; unit: PricingHelpApprovedUnit } | null>(null);
  const [sending, setSending] = useState(false);
  const pending = useRef<{ question: string; id: string } | null>(null);
  const sendLock = useRef(false);
  const sendAbort = useRef<AbortController | null>(null);

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await fetch(api, { signal, cache: 'no-store' });
      if (signal.aborted) return;
      if ([401, 403, 404].includes(response.status)) {
        setCases([]);
        setApproved(null);
        setRole('unavailable');
        return;
      }
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (signal.aborted) return;
      if (data.userId !== userId || data.mode !== 'learning') {
        setCases([]);
        setApproved(null);
        setRole('unavailable');
        return;
      }
      setCases(parsePricingHelpCases(data.cases));
      setRole(data.isExpert ? 'expert' : 'requester');
      setError('');
    } catch {
      if (!signal.aborted) setError('Couldn’t refresh Pricing Help. Try again shortly.');
    }
  }, [userId]);

  useEffect(() => {
    const abort = new AbortController();
    const refresh = () => {
      if (document.visibilityState === 'visible') void load(abort.signal);
    };
    refresh();
    const timer = window.setInterval(refresh, 15000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      abort.abort();
      sendAbort.current?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const prompt = question.trim();
    if (role !== 'requester' || sendLock.current || prompt.length < 2 || prompt.length > 3000) return;
    sendLock.current = true;
    setSending(true);
    setSendError('');
    setStatus('');
    if (!pending.current || pending.current.question !== prompt) pending.current = { question: prompt, id: crypto.randomUUID() };
    const requestId = pending.current.id;
    const abort = new AbortController();
    sendAbort.current = abort;
    try {
      const response = await fetch(api, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: prompt, requestId }), signal: abort.signal,
      });
      const data = await response.json();
      if (abort.signal.aborted) return;
      if (response.ok && data.kind === 'approved_unit') {
        const unit = parsePricingHelpApprovedUnit(data.unit);
        if (!unit) {
          setSendError('Your question wasn’t confirmed. Try sending it again.');
          return;
        }
        setApproved({ question: prompt, unit });
        setQuestion('');
        pending.current = null;
        return;
      }
      if (!response.ok || typeof data.conversationId !== 'string' || !CHAT_CONVERSATION_ID.test(data.conversationId) ||
          typeof data.caseId !== 'string' || !CHAT_CONVERSATION_ID.test(data.caseId)) {
        setSendError(response.status === 429 ? 'You’ve reached today’s new-question limit. Existing conversations are still available.' : 'Your question wasn’t confirmed. Try sending it again.');
        return;
      }
      const sent: PricingHelpCase = { caseId: data.caseId, conversationId: data.conversationId, question: prompt, status: 'sent' };
      setCases(rows => rows.some(row => row.caseId === sent.caseId) ? rows : [sent, ...rows]);
      setQuestion('');
      setApproved(null);
      pending.current = null;
      setStatus('Sent to Akshay');
      void load(abort.signal);
    } catch {
      if (!abort.signal.aborted) setSendError('Your question wasn’t confirmed. Check your connection and try again.');
    } finally {
      if (!abort.signal.aborted) {
        sendLock.current = false;
        setSending(false);
      }
    }
  }

  return <div className="flex h-full min-h-0 flex-col bg-surface-1">
    <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-3 text-xs text-content-secondary">
      <LockKeyhole size={14} aria-hidden /><p><strong>Learning mode.</strong> Guru answers from approved general guidance. Other questions go privately to Akshay.</p>
    </div>
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4" aria-label="Private pricing questions">
      {error && <p role="status" className="text-sm text-danger-fg">{error}</p>}
      {role === 'loading' && !error && <p role="status" className="text-sm text-content-secondary">Loading Pricing Help…</p>}
      {role === 'unavailable' && <p role="status" className="text-sm text-content-secondary">Pricing Help isn’t enabled for this account.</p>}
      {!cases.length && (role === 'requester' || role === 'expert') && <p className="text-sm text-content-secondary">{role === 'expert' ? 'Private pricing questions will appear here.' : 'Ask a pricing question. Akshay’s reply stays in its private conversation.'}</p>}
      {approved && <article className="space-y-2 rounded-card border border-line p-3" aria-live="polite">
        <p className="whitespace-pre-wrap break-words text-sm font-semibold">{approved.question}</p>
        <div className="rounded-ctl bg-surface-2 p-3 text-sm">
          <p className="mb-1 text-xs font-semibold text-content-secondary">Guru · Approved guidance</p>
          <p>{pricingHelpApprovedUnitCopy(approved.unit)}</p>
        </div>
      </article>}
      {cases.map(row => <article key={row.caseId} className="space-y-2 rounded-card border border-line p-3">
        <p className="whitespace-pre-wrap break-words text-sm font-semibold">{row.question}</p>
        {row.answer
          ? <div className="rounded-ctl bg-surface-2 p-3 text-sm"><p className="mb-1 text-xs font-semibold text-content-secondary">Akshay</p><p className="whitespace-pre-wrap break-words">{row.answer}</p></div>
          : <p className="flex items-center gap-2 text-xs text-content-secondary"><Clock3 size={14} aria-hidden />{role === 'expert' ? 'Waiting for your reply' : 'Sent to Akshay'}</p>}
        <button type="button" className={`${button} border border-line`} onClick={() => void onOpenConversation(row.conversationId)}>{role === 'expert' && !row.answer ? 'Open and reply' : 'Open conversation'}</button>
      </article>)}
    </div>
    {role === 'requester' && <form onSubmit={send} className="shrink-0 space-y-2 border-t border-line bg-surface-1 p-3">
      {status && <p role="status" className="text-xs text-content-secondary">{status}</p>}
      {sendError && <p role="alert" className="text-xs text-danger-fg">{sendError}</p>}
      <div className="flex items-end gap-2">
        <textarea aria-label="Ask a pricing question" placeholder="Ask a pricing question…" value={question} onChange={event => setQuestion(event.target.value)} readOnly={sending} maxLength={3000} rows={2} className="min-w-0 flex-1 resize-none rounded-ctl border border-line bg-surface-1 px-3 py-2 text-sm" />
        <button type="submit" aria-label="Send pricing question" className={`${button} inline-flex min-h-11 items-center gap-2 bg-brand-600 text-white disabled:opacity-60`} disabled={sending || question.trim().length < 2}><Send size={16} aria-hidden />{sending ? 'Sending…' : 'Send'}</button>
      </div>
    </form>}
  </div>;
}
