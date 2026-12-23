'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ShieldCheck } from 'lucide-react';
import type { DiscountApprovalSummary, DiscountApprovalThreadModel } from './discount-approval-contract';

const endpoint = '/api/setu-chat/discount-approvals';

export function useDiscountApprovalConversations(enabled: boolean) {
  const [cards, setCards] = useState<DiscountApprovalSummary[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState('');
  const current = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    current.current?.abort();
    if (!enabled) { setCards([]); setLoading(false); setError(''); return; }
    const control = new AbortController();
    current.current = control;
    try {
      const response = await fetch(endpoint, { cache: 'no-store', signal: control.signal });
      if (response.status === 401 || response.status === 403 || response.status === 404) setCards([]);
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!control.signal.aborted) {
        setCards(Array.isArray(data.cards) ? data.cards : []);
        setError('');
      }
    } catch {
      if (!control.signal.aborted) setError('Could not refresh your approval conversations.');
    } finally {
      if (!control.signal.aborted) setLoading(false);
    }
  }, [enabled]);

  useEffect(() => {
    void refresh();
    function foreground() { if (document.visibilityState === 'visible') void refresh(); }
    const timer = enabled ? window.setInterval(foreground, 15000) : undefined;
    if (enabled) document.addEventListener('visibilitychange', foreground);
    return () => {
      current.current?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', foreground);
    };
  }, [refresh, enabled]);
  return { cards, refresh, loading, error };
}

function formatNumber(value: number | null) {
  return value === null ? '—' : Intl.NumberFormat(undefined, { maximumFractionDigits: 4 }).format(value);
}

function formatPrice(value: number | null, currency: string) {
  if (value === null) return 'Not shown';
  if (/^[A-Z]{3}$/.test(currency)) {
    try { return Intl.NumberFormat(undefined, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value); }
    catch { /* fall through to a numeric amount */ }
  }
  return [currency, value.toFixed(2)].filter(Boolean).join(' ');
}

async function change(id: string, command: 'approve' | 'reject' | 'read') {
  const response = await fetch(endpoint, {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, command }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'Could not save this action.');
  }
}

export function DiscountApprovalThread({ cardId, onChange }: { cardId: string; onChange?: () => void | Promise<void> }) {
  // Only show a card resolved for this identity. A stale fetch never paints it into another conversation.
  const [card, setCard] = useState<DiscountApprovalThreadModel | null>(null);
  const [progress, setProgress] = useState<'approve' | 'reject' | null>(null);
  const [confirmReject, setConfirmReject] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const [problem, setProblem] = useState('');
  const changing = useRef(false);
  const visible = card?.id === cardId ? card : null;

  useEffect(() => {
    const controller = new AbortController();
    setProblem('');
    setConfirmReject(false);
    async function load() {
      try {
        const res = await fetch(`${endpoint}?approval=${encodeURIComponent(cardId)}`, { cache: 'no-store', signal: controller.signal });
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (!controller.signal.aborted && data.card?.id === cardId) {
          setCard(data.card);
          if (data.card.unread) await change(cardId, 'read').then(() => onChange?.()).catch(() => {});
        }
      } catch {
        if (!controller.signal.aborted) {
          setCard(null);
          setProblem('This approval conversation is not available. Check your connection or workspace.');
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [cardId, epoch, onChange]);

  async function decide(command: 'approve' | 'reject') {
    if (!visible?.canDecide || changing.current) return;
    changing.current = true;
    setProgress(command);
    setProblem('');
    try {
      await change(visible.id, command);
      setConfirmReject(false);
      // Load the authoritative server result; never show an approval from an optimistic client state.
      setEpoch(n => n + 1);
      void onChange?.();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'Could not save this action.');
    } finally {
      changing.current = false;
      setProgress(null);
    }
  }

  return <div className="h-full overflow-y-auto bg-surface-2 px-3 py-5 sm:px-6">
    <div className="mx-auto max-w-xl">
      {problem ? <p role="alert" className="mb-3 rounded-card border border-danger-border bg-danger-bg p-3 text-sm text-danger-fg">{problem}</p> : null}
      {!visible ? (problem ? <button type="button" className="min-h-11 rounded-ctl border border-line bg-surface-1 px-4 text-sm" onClick={() => setEpoch(n => n + 1)}>Try again</button> : <p role="status" className="text-sm text-content-muted">Loading approval conversation…</p>) :
        <section aria-label="Private discount approval" className="rounded-card border border-line bg-surface-1 p-4 text-content-primary shadow-sm sm:p-5">
          <p className="flex items-center gap-2 text-sm font-semibold text-content-muted"><ShieldCheck size={16} aria-hidden /> Private discount request</p>
          <h2 className="mt-2 text-xl font-semibold">{visible.quoteNumber}{visible.version === null ? '' : ` · Version ${visible.version}`}</h2>
          <p className="mt-1 text-sm text-content-muted">Can you approve the discount on this saved quote?</p>
          {visible.stale ? <p role="status" className="mt-3 rounded-ctl border border-warning-border bg-warning-bg p-3 text-sm text-warning-fg">The current quote changed or is no longer eligible. This card does not approve the current quote.</p> : null}
          <ul className="mt-4 divide-y divide-line rounded-ctl border border-line">
            {visible.lines.map((line, index) => <li key={index} className="p-3">
              <p className="break-words text-sm font-semibold">{line.product}</p>
              <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-content-muted">
                <span>Qty {formatNumber(line.quantity)}</span>
                <span>Saved unit price {formatPrice(line.unitPrice, line.currency)}</span>
                {line.discountPercent === null ? null : <span>Discount {formatNumber(line.discountPercent)}%</span>}
              </p>
            </li>)}
          </ul>
          {visible.validUntil ? <p className="mt-3 text-sm text-content-muted">Valid through {visible.validUntil}</p> : null}
          <details className="mt-4 rounded-ctl border border-line p-3" open>
            <summary className="cursor-pointer text-sm font-semibold">Saved commercial terms</summary>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm text-content-primary">{visible.terms || 'No commercial message was saved for this version.'}</p>
          </details>
          {visible.status === 'pending'
            ? <p role="status" className="mt-4 text-sm text-content-muted">{visible.stale ? 'A new request is needed if the current quote requires approval.' : 'Waiting for the designated approver.'}</p>
            : <p role="status" className="mt-4 flex items-center gap-2 rounded-ctl border border-line bg-surface-2 p-3 text-sm font-semibold">{visible.status === 'approved' ? <><Check size={16} aria-hidden /> Approved for this version</> : 'Rejected for this version'}</p>}
          {visible.canDecide && !confirmReject ? <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" disabled={Boolean(progress)} onClick={() => void decide('approve')} className="min-h-11 rounded-ctl bg-brand-700 px-4 text-sm font-semibold text-white disabled:opacity-50">{progress === 'approve' ? 'Approving…' : 'Approve discount'}</button>
            <button type="button" disabled={Boolean(progress)} onClick={() => setConfirmReject(true)} className="min-h-11 rounded-ctl border border-line px-4 text-sm font-semibold disabled:opacity-50">Reject</button>
          </div> : null}
          {visible.canDecide && confirmReject ? <div className="mt-4 rounded-ctl border border-line p-3">
            <p className="text-sm">Reject the discount on this version?</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" disabled={Boolean(progress)} onClick={() => void decide('reject')} className="min-h-11 rounded-ctl border border-danger-border px-3 text-sm font-semibold text-danger-fg disabled:opacity-50">{progress === 'reject' ? 'Rejecting…' : 'Confirm rejection'}</button>
              <button type="button" disabled={Boolean(progress)} onClick={() => setConfirmReject(false)} className="min-h-11 px-3 text-sm">Cancel</button>
            </div>
          </div> : null}
          <p className="mt-3 text-xs text-content-muted">Deciding here does not send the quote to the customer.</p>
        </section>
      }
    </div>
  </div>;
}
