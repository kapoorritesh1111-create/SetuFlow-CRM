'use client';

import React, { useState } from 'react';
import { MessageCircle, Phone, ArrowUpRight } from 'lucide-react';
import { PackagingTrend } from './packaging-trend';
import type { InteractionActivity } from '@/lib/reporting/packaging-interactions';

const fmt = new Intl.NumberFormat('en-IN');
const display = (value: number | null) => value === null ? 'Unavailable' : fmt.format(value);

export function PackagingCustomerInteractions({ activity, repliesDue, queueHref, period }: {
  activity: InteractionActivity;
  repliesDue: number | null;
  queueHref: string;
  period: string;
}) {
  const [mode, setMode] = useState<'messages' | 'calls'>('messages');
  const messages = mode === 'messages';
  const t = activity.totals;
  const stats = messages ? [
    { label: 'Customer messages received', value: t.received },
    { label: 'Confirmed team replies sent', value: t.sent },
  ] : [
    { label: 'Logged call attempts', value: t.attempts },
    { label: 'Connected', value: t.connected },
    { label: 'No answer', value: t.unanswered },
  ];
  return (
    <section aria-labelledby="customer-interactions-heading" className="min-w-0 rounded-panel border border-line bg-surface p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="customer-interactions-heading" className="text-section font-semibold text-content-primary">Customer interactions</h2>
          <p className="mt-1 text-small text-content-muted">{messages ? 'Recorded WhatsApp activity' : 'Calls logged in Inbound Sales'} · {period}</p>
        </div>
        <div className="inline-flex max-w-full gap-1 rounded-ctl bg-surface-2 p-1" role="group" aria-label="Interaction type">
          {(['messages', 'calls'] as const).map(option => {
            const Icon = option === 'messages' ? MessageCircle : Phone;
            return <button key={option} type="button" aria-pressed={mode === option} onClick={() => setMode(option)}
              className={`inline-flex min-h-11 items-center gap-2 rounded-ctl px-3 text-small font-semibold focus-visible:shadow-focus-ring ${mode === option ? 'bg-surface text-brand-700 shadow-sm' : 'text-content-secondary'}`}>
              <Icon size={16} aria-hidden="true" />{option === 'messages' ? 'Messages' : 'Calls'}
            </button>;
          })}
        </div>
      </header>
      <ul className="mt-4 grid gap-2 sm:grid-cols-3">
        {stats.map(stat => <li key={stat.label} className="rounded-card border border-line bg-surface-2 p-3">
          <div className="text-small font-medium text-content-secondary">{stat.label}</div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-content-primary">{display(stat.value)}</div>
        </li>)}
        {messages && <li><a href={queueHref} className="block h-full rounded-card border border-line bg-surface-2 p-3 hover:bg-surface focus-visible:shadow-focus-ring">
          <div className="flex items-center gap-1 text-small font-semibold text-brand-700">Inbound replies due now <ArrowUpRight size={14} aria-hidden="true" /></div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-content-primary">{display(repliesDue)}</div>
          <div className="mt-1 text-xs text-content-muted">Live queue · all supported sources</div>
        </a></li>}
      </ul>
      <div className="mt-4">
        <PackagingTrend embedded label={messages ? 'Recorded WhatsApp message trend' : 'Logged call outcome trend'}
          currentLabel={messages ? 'Messages received' : 'Connected'} comparisonLabel={messages ? 'Confirmed replies sent' : 'No answer'}
          points={activity.points.map(point => ({label: point.label, current: messages ? point.received : point.connected,
            comparison: messages ? point.sent : point.unanswered}))} />
      </div>
      <p className="mt-1 text-small text-content-muted">{messages
        ? 'Team replies from Inbound Sales and linked CRM Leads. Excludes automation and activity not recorded in SETU Flow.'
        : 'Attempts include other recorded outcomes, so the two lines may not add up to the total.'}</p>
    </section>
  );
}
