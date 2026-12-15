'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  loadStarkWorkQueueCounts, STARK_WORK_QUEUE_COUNT_KEYS,
  type StarkWorkQueueCountResult, type StarkWorkQueueSurface,
} from './stark-work-queue-counts';

export function StarkSalesWorkQueueTabs({ surface }: { surface: StarkWorkQueueSurface }) {
  return <WorkQueueCounts key={surface} surface={surface} />;
}

function WorkQueueCounts({ surface }: { surface: StarkWorkQueueSurface }) {
  const [result, setResult] = useState<StarkWorkQueueCountResult | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void loadStarkWorkQueueCounts(surface, controller.signal).then(value => {
      if (!controller.signal.aborted) setResult(value);
    });
    return () => controller.abort();
  }, [surface, attempt]);

  if (result?.state === 'forbidden') return null;

  const counts = result?.state === 'loaded' ? result.counts : null;
  const needsRetry = result !== null && STARK_WORK_QUEUE_COUNT_KEYS.some(key => counts?.[key] == null);
  const items = [
    ['Follow-ups Today', counts?.followUpsToday, surface === 'inbound' ? '/leads/inbound?status=due_today' : '/leads?work=followups-today'],
    ['Overdue', counts?.overdue, surface === 'inbound' ? '/leads/inbound?status=overdue' : '/leads?work=overdue'],
    ['Meetings Today', counts?.meetingsToday, '/leads/meetings?view=today'],
    ['Upcoming Meetings', counts?.upcomingMeetings, '/leads/meetings?view=upcoming'],
  ] as const;

  return <nav aria-label="Sales work queues" aria-busy={result === null} className="flex items-center overflow-x-auto border-b border-slate-200 bg-white px-3 sm:px-6">
    {items.map(([label, count, href]) =>
      <Link key={label} href={href} className="flex shrink-0 items-center gap-2 border-b-2 border-transparent px-3 py-3 text-xs font-semibold text-slate-600 transition hover:border-blue-500 hover:text-slate-950 sm:text-sm">
        {label}{' '}
        <span className={label === 'Overdue' && count
          ? 'rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-black text-rose-700'
          : label.includes('Meeting')
            ? 'rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-black text-violet-700'
            : 'rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-black text-slate-600'}>
          {count ?? (result === null ? <span aria-label="Loading count">…</span> : <span aria-label="Count unavailable">—</span>)}
        </span>
      </Link>)}
    {needsRetry ? <button type="button" className="shrink-0 px-3 py-2 text-xs font-semibold text-slate-600 underline" onClick={() => {
      setResult(null);
      setAttempt(value => value + 1);
    }}>Retry counts</button> : null}
  </nav>;
}
