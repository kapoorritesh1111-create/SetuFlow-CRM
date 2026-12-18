import React from 'react';
import Link from 'next/link';
import type { loadPackagingReport, loadStarkOwnerSalesRatings } from '@/lib/reporting/packaging-kpi-source';
import type { PackagingKpiValue } from '@/lib/reporting/packaging-kpis';
import { inboundActionQueueHref } from '@/features/integrations/interakt/inbound-action-page';
import type { readInboundActionCounts } from '@/features/integrations/interakt/inbound-workspace';
import type { OwnerDashboardPath } from '../owner-dashboard-query';
import { StarkSalesRatings } from './stark-sales-ratings';

type Report = NonNullable<Awaited<ReturnType<typeof loadPackagingReport>>>;
const number = new Intl.NumberFormat('en-IN');
const count = (value: number | null | undefined) => typeof value === 'number' ? number.format(value) : 'Unavailable';
const unwrap = (value?: PackagingKpiValue) => value?.status === 'available' ? value.count : null;
const panel = 'min-w-0 rounded-panel border border-line bg-surface p-4';
const title = 'text-base font-semibold text-content-primary';
const note = 'mt-1 text-sm text-content-muted';
const link = 'inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 underline';
const detailUrl = (query: string, extra: Record<string, string>, fragment: string) => {
  const params = new URLSearchParams(query);
  Object.entries(extra).forEach(([key, value]) => params.set(key, value));
  return '/reports?' + params.toString() + '#' + fragment;
};

export function OwnerOverview({ report, dateQuery }: { report: Report; dateQuery: string }) {
  const { current, comparison } = report.summary;
  const tiles = [
    ['Inbound inquiries', unwrap(current.inquiriesStarted), unwrap(comparison?.inquiriesStarted),
      { biEvidence: 'inquiries' }, 'Inquiries that reached SETU from recorded feeds.'],
    ['Inbound leads qualified', unwrap(current.inboundQualified), unwrap(comparison?.inboundQualified),
      { biEvidence: 'leads', biMetric: 'inboundQualified' }, 'Inbound leads qualified into CRM.'],
    ['Quotes sent', report.commercial?.confirmedSendFacts?.length, report.commercial?.previousConfirmedSendCount,
      { biEvidence: 'quoteSends' }, 'Provider-confirmed sends only.'],
    ['First sales wins', unwrap(current.salesWon), unwrap(comparison?.salesWon),
      { biEvidence: 'leads', biMetric: 'salesWon' }, 'First recorded wins, not booked revenue.'],
  ] as const;
  return <section aria-labelledby="company-at-a-glance" className="space-y-2">
    <h2 className={title} id="company-at-a-glance">Company at a glance</h2>
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      {tiles.map(([label, value, prior, fields, description]) =>
        <Link prefetch={false} key={label} href={detailUrl(dateQuery, { biSection: 'evidence', ...fields } as Record<string, string>, 'source-records')}
          className={panel + ' block hover:bg-surface-2 focus-visible:shadow-focus-ring'}>
          <span className="block text-sm font-semibold text-content-secondary">{label}</span>
          <strong className="mt-1 block break-words text-lg font-bold tabular-nums text-content-primary sm:text-2xl">{count(value)}</strong>
          <span className="mt-1 block text-xs text-content-muted">{description}</span>
          {comparison && <span className="mt-2 block text-xs font-medium text-content-secondary">{typeof prior === 'number' ? 'Prior: ' + count(prior) : 'Prior count unavailable'}</span>}
        </Link>)}
    </div>
  </section>;
}

export async function OwnerQueues({ report, counts }: { report: Report; counts: ReturnType<typeof readInboundActionCounts> | Promise<null> }) {
  const inbound = await counts;
  return <ul className="grid gap-x-4 divide-y divide-line pb-2 sm:grid-cols-2 sm:divide-y-0" aria-label="Current work queues, not restricted to report dates">
    {[
      ['Quotes pending approval', '/quotes?status=pending_approval', 'Open queue'],
      ['Inbound replies due', inboundActionQueueHref('reply_now'), count(inbound?.counts.reply_now)],
      ['Overdue inbound follow-ups', '/leads/inbound?status=overdue', count(inbound?.overdue)],
      ['Meetings awaiting outcome', '/leads/meetings?view=awaiting', count(report.meetings?.all.queue.outcomeOverdue)],
    ].map(([label, href, value]) => <li key={href}>
      <Link prefetch={false} href={href} className="flex min-h-11 items-center justify-between gap-2 py-1.5 text-sm font-semibold text-brand-700">
        <span>{label}</span><span className="text-xs text-content-muted">{value}</span>
      </Link>
    </li>)}
    <li className="pb-2 pt-2 text-xs text-content-muted sm:col-span-2">These are current queues, not counts for the selected period.</li>
  </ul>;
}

export function OwnerInbound({ report, dateQuery }: { report: Report; dateQuery: string }) {
  const current = report.summary.current;
  const rows = [
    ['Inquiries received', unwrap(current.inquiriesStarted)],
    ['Inbound leads qualified', unwrap(current.inboundQualified)],
    ['Inbound-linked first wins', unwrap(current.inboundSalesWon)],
  ] as const;
  return <section className="grid gap-3 md:grid-cols-2" aria-label="Inbound performance">
    <div className={panel}>
      <h2 className={title}>Inbound results</h2>
      <p className={note}>Separate counts in this period, not a conversion rate for the same leads.</p>
      <dl className="mt-3 divide-y divide-line">
        {rows.map(([label, value]) => <div key={label} className="flex justify-between gap-2 py-2 text-sm"><dt>{label}</dt><dd className="font-semibold tabular-nums">{count(value)}</dd></div>)}
      </dl>
      <Link prefetch={false} className={link} href={detailUrl(dateQuery, { biSection: 'evidence', biEvidence: 'leads', biMetric: 'inboundQualified' }, 'source-records')}>Review qualified records</Link>
    </div>
    <div className={panel}>
      <h2 className={title}>Inquiries by source</h2>
      <p className={note}>Source means the recorded intake provider, not the marketing campaign.</p>
      {report.summary.providers === null ? <p className={note}>Provider evidence unavailable.</p>
        : !report.summary.providers.length ? <p className={note}>No inquiries recorded in this period.</p>
        : <dl className="mt-3 divide-y divide-line">{report.summary.providers.map(row =>
          <div key={row.label} className="flex justify-between gap-2 py-2 text-sm"><dt>{row.label}</dt><dd className="font-semibold tabular-nums">{count(row.count)}</dd></div>)}</dl>}
    </div>
  </section>;
}

const personMetrics: ['inquiryQualified' | 'quoteCreated' | 'firstWin', string][] = [
  ['inquiryQualified', 'Qualified inbound'], ['quoteCreated', 'Quotes created'], ['firstWin', 'First wins'],
];

export function OwnerPeople({ report, dateQuery, path, selected, staleSelection }: {
  report: Report; dateQuery: string; path: OwnerDashboardPath; selected: readonly string[]; staleSelection: boolean;
}) {
  const scorecard = report.summary.scorecard;
  const rows = scorecard?.rows ?? [];
  const selectedSet = new Set(selected);
  const visible = staleSelection ? [] : selectedSet.size ? rows.filter(row => selectedSet.has(row.userId)) : rows;
  const clear = path + '?' + dateQuery + '&ownerView=people';
  return <section className={panel} aria-labelledby="owner-people-title">
    <h2 className={title} id="owner-people-title">Activity by person</h2>
    <p className={note}>Credit goes to the person who performed the recorded action, not whoever is assigned the lead today. Compare one or more people below. Named team and department filters aren’t available here.</p>
    {scorecard === null ? <p className={note}>Employee activity unavailable.</p> : rows.length === 0 ? <p className={note}>No named employee activity in this period.</p> : <>
      <details className="my-2 rounded-lg border border-line px-3">
        <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-semibold">Choose people{selectedSet.size > 0 ? ' (' + selectedSet.size + ' selected)' : ''}</summary>
        <form action={path} method="get" className="pb-3">
          <input type="hidden" name="ownerView" value="people" />
          {[...new URLSearchParams(dateQuery)].map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}
          <fieldset className="grid gap-x-3 sm:grid-cols-2">
            <legend className="mb-1 text-xs text-content-muted">Select any people with recorded activity in this period.</legend>
            {rows.map(row => <label key={row.userId} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" name="ownerPerson" value={row.userId} defaultChecked={selectedSet.has(row.userId)} />{row.label}
            </label>)}
          </fieldset>
          <button type="submit" className="min-h-11 rounded-ctl bg-brand-700 px-3 text-sm font-semibold text-white">Apply people</button>
          <Link prefetch={false} href={clear} className={link + ' ml-4'}>Clear selection</Link>
        </form>
      </details>
      {staleSelection ? <p role="alert" className="text-sm text-content-secondary">One or more people are unavailable for this period. <Link prefetch={false} href={clear} className="underline">Clear selection</Link></p>
        : <div className="max-w-full overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Selected people and recorded activity</caption>
            <thead><tr><th scope="col" className="py-2 text-left">Team member</th>{personMetrics.map(([key, label]) =>
              <th key={key} scope="col" className="px-2 py-2 text-right">{label}</th>)}</tr></thead>
            <tbody className="divide-y divide-line border-t border-line">
              {visible.map(row => <tr key={row.userId}><th scope="row" className="py-2 text-left font-medium">{row.label}</th>
                {personMetrics.map(([key]) => <td key={key} className="px-2 py-2 text-right tabular-nums">{count(row.counts[key])}</td>)}</tr>)}
              {!selectedSet.size && <tr><th scope="row" className="py-2 text-left font-medium">Actor not identified</th>
                {personMetrics.map(([key]) => <td key={key} className="px-2 py-2 text-right tabular-nums">{count(scorecard.unattributed[key])}</td>)}</tr>}
            </tbody>
          </table>
        </div>}
    </>}
    <details className="mt-3 rounded-lg border border-line px-3">
      <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-semibold">Activity by role</summary>
      <p className={note}>Recorded activity grouped by each person’s current role, excluding internal support. Multiple roles are shown together to avoid double counting. This shows all staff in the period, independent of the people selected above.</p>
      {!report.currentRoleActivity ? <p className={note + ' pb-3'}>Current role evidence unavailable.</p>
        : !report.currentRoleActivity.length ? <p className={note + ' pb-3'}>No eligible roles recorded.</p>
        : <div className="mt-2 max-w-full overflow-x-auto pb-2"><table className="w-full text-sm">
          <caption className="sr-only">Activity by current role</caption>
          <thead><tr><th scope="col" className="py-2 text-left">Current role</th>
            {personMetrics.map(([key, label]) => <th key={key} scope="col" className="px-2 py-2 text-right">{label}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-line border-t border-line">{report.currentRoleActivity.map(group => <tr key={group.role}>
            <th scope="row" className="py-2 text-left font-medium">{group.role}</th>
            {personMetrics.map(([key]) => <td className="px-2 py-2 text-right tabular-nums" key={key}>{count(group.counts[key])}</td>)}
          </tr>)}</tbody>
        </table></div>}
    </details>
    <Link prefetch={false} className={link} href={'/dashboard/analytics?' + dateQuery + '#team-report'}>Detailed team and inbound activity</Link>
  </section>;
}

export function OwnerProducts({ report, dateQuery }: { report: Report; dateQuery: string }) {
  const data = report.commercial?.products;
  return <section className={panel} aria-labelledby="owner-products-title">
    <h2 className={title} id="owner-products-title">Quotations by service family</h2>
    <p className={note}>Based on the saved quotation version. A quote can contain more than one service family. These are quote counts, not booked sales or revenue.</p>
    {!data || data.status === 'unavailable' ? <p className={note}>Service family evidence unavailable.</p>
      : !data.rows.length ? <p className={note}>{data.status === 'partial' ? 'No verified families. Some quote lines are missing family evidence.' : 'No mapped service families in this period.'}</p>
      : <dl className="mt-3 divide-y divide-line">
        {data.rows.map(row => <div key={row.familyId} className="flex items-center justify-between gap-2 py-1 text-sm">
          <dt><Link prefetch={false} className={link} href={detailUrl(dateQuery, { biSection: 'commercial', biProductFamily: row.familyId }, 'report-detail')}>{row.name}</Link></dt>
          <dd className="font-semibold tabular-nums">{count(row.quotedQuotes)}</dd>
        </div>)}
      </dl>}
    {data?.status === 'partial' && data.rows.length > 0 && <p className={note}>Partial coverage: some quotation lines lack family evidence.</p>}
    <Link prefetch={false} className={link} href={detailUrl(dateQuery, { biSection: 'commercial' }, 'report-detail')}>Open quotation and service family report</Link>
  </section>;
}

export async function OwnerRatings({ ratingRows }: { ratingRows: ReturnType<typeof loadStarkOwnerSalesRatings> }) {
  const rows = await ratingRows;
  const roleGroups = new Map<string, { approved: number; noDiscount: number; discounted: number; unknown: number }>();
  for (const row of rows ?? []) {
    const totals = roleGroups.get(row.roleLabel) ?? { approved: 0, noDiscount: 0, discounted: 0, unknown: 0 };
    totals.approved += row.approved;
    totals.noDiscount += row.withoutDiscount;
    totals.discounted += row.withDiscount;
    totals.unknown += row.unknownDiscount;
    roleGroups.set(row.roleLabel, totals);
  }
  return <div className="space-y-3">
    <section className={panel} aria-labelledby="owner-ratings-by-role">
      <h2 id="owner-ratings-by-role" className={title}>Buyer approvals by sales role</h2>
      <p className={note}>Uses the quote creator’s current eligible role. People in both roles are shown separately, so approvals aren’t counted twice.</p>
      {!rows ? <p className={note}>Role totals unavailable.</p>
        : !roleGroups.size ? <p className={note}>No eligible sales roles were found.</p>
        : <dl className="mt-3 grid gap-2 md:grid-cols-3">{[...roleGroups].map(([role, totals]) =>
          <div key={role} className="rounded-lg border border-line p-3 text-sm">
            <dt className="font-semibold">{role}</dt>
            <dd className="mt-1">{count(totals.approved)} approved</dd>
            <dd className="text-content-muted">{count(totals.noDiscount)} without discount · {count(totals.discounted)} with discount · {count(totals.unknown)} unknown</dd>
          </div>)}</dl>}
    </section>
    <StarkSalesRatings rows={rows} />
  </div>;
}
