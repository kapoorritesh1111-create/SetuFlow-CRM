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
const panel = 'min-w-0 rounded-2xl border border-line bg-surface p-4 shadow-sm sm:p-5';
const title = 'text-base font-semibold text-content-primary';
const note = 'mt-1 text-sm text-content-muted';
const link = 'inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 underline';
const detailUrl = (query: string, extra: Record<string, string>, fragment: string) => {
  const params = new URLSearchParams(query);
  Object.entries(extra).forEach(([key, value]) => params.set(key, value));
  return '/reports?' + params.toString() + '#' + fragment;
};

export function OwnerDashboardHeading({ organization, support = false, sample = false }: {
  organization: string; support?: boolean; sample?: boolean;
}) {
  return <header className="min-w-0 shrink-0">
    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-content-secondary">
      <span>{organization}</span>
      {support && <span className="rounded-full bg-surface-2 px-2 py-1 text-content-muted">Support view</span>}
      {sample && <span className="rounded-full bg-surface-2 px-2 py-1">Sample data</span>}
    </div>
    <h1 className="mt-1 text-2xl font-bold tracking-tight text-content-primary sm:text-4xl">Business performance</h1>
    <p className="mt-1 text-sm text-content-muted">See what came in, what moved forward, and what needs attention.</p>
  </header>;
}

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
          className={panel + ' block border-t-2 border-t-brand-700 hover:bg-surface-2 focus-visible:shadow-focus-ring'}>
          <span className="block text-sm font-semibold text-content-secondary">{label}</span>
          <strong className="mt-1 block break-words text-lg font-bold tabular-nums text-content-primary sm:text-3xl">{count(value)}</strong>
          <span className="mt-1 block text-xs text-content-muted">{description}</span>
          {comparison && <span className="mt-2 block text-xs font-medium text-content-secondary">{typeof prior === 'number' ? 'Prior: ' + count(prior) : 'Prior count unavailable'}</span>}
        </Link>)}
    </div>
  </section>;
}

const trendTypes = [
  ['inquiriesStarted', 'Inquiries received'], ['inboundQualified', 'Inbound leads qualified'], ['salesWon', 'First sales wins'],
] as const;
type OwnerTrendMetric = (typeof trendTypes)[number][0];
const mini = 'text-[10px] font-bold uppercase tracking-widest text-emerald-700 dark:text-emerald-300';
const sectionTitle = 'mt-1 text-lg font-bold tracking-tight text-content-primary';

export function OwnerTrend({ trend, comparison, label }: {
  trend?: Report['summary']['trend']; comparison: boolean; label: string;
}) {
  const points = trend?.points ?? [];
  const hasCurrent = points.some(p => p.current != null);
  const hasPrior = comparison && points.some(p => p.comparison != null);
  const top = Math.max(1, ...points.flatMap(p => [p.current ?? 0, hasPrior ? (p.comparison ?? 0) : 0]));
  const scale = top <= 4 ? top : Math.ceil(top / 4) * 4;
  const x = (index: number) => points.length === 1 ? 312 : 42 + (550 * index / (points.length - 1));
  const y = (n: number) => 157 - n / scale * 128;
  const line = (key: 'current' | 'comparison') => points.reduce((state, p, index) => {
    const n = p[key];
    return n == null ? { text: state.text, down: false } :
      { text: state.text + (state.down ? ' L' : ' M') + x(index) + ',' + y(n), down: true };
  }, {text: '', down: false}).text;
  const ticks = [...new Set([0, Math.round(scale / 4), Math.round(scale / 2), Math.round(3 * scale / 4), scale])];
  const step = Math.max(1, Math.ceil((points.length - 1) / 5));
  const labels = points.map((p,i) => ({p,i})).filter(({i}) => i === points.length-1 || (i % step === 0 && i < points.length - 1 - step / 2));
  return !hasCurrent ? <p className="mt-5 text-sm text-content-muted">Trend data unavailable for this period.</p> : <>
    <svg className="mt-3 block w-full overflow-visible" viewBox="0 0 628 190" role="img" aria-label={label + ' by period; exact counts available below'}>
      {ticks.map(n => <g key={n}><line x1="42" x2="592" y1={y(n)} y2={y(n)} stroke="currentColor" className="text-content-muted" opacity=".2" /><text x="33" y={y(n)+4} textAnchor="end" fill="currentColor" className="text-content-muted" fontSize="12">{n}</text></g>)}
      {hasPrior && <path d={line('comparison')} fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="5 5" className="text-content-muted" />}
      <path d={line('current')} fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" className="text-emerald-700 dark:text-emerald-300" />
      {points.map((p,i) => p.current == null ? null : <circle key={i} cx={x(i)} cy={y(p.current)} r={points.length > 14 ? 2 : 3.5} fill="currentColor" className="text-emerald-700 dark:text-emerald-300"><title>{p.label + ': ' + count(p.current)}</title></circle>)}
      {labels.map(({p,i}) => <text key={i} x={x(i)} y="179" textAnchor={i === 0 ? 'start' : i === points.length-1 ? 'end' : 'middle'} fill="currentColor" className="text-content-muted" fontSize="12">{p.label}</text>)}
    </svg>
    <div className="mt-1 flex flex-wrap gap-4 text-xs text-content-muted"><span>● Selected period</span>{comparison && <span>{hasPrior ? '┄ Comparison period' : 'Comparison trend unavailable'}</span>}</div>
    <details className="mt-2 border-t border-line pt-2">
      <summary className="cursor-pointer text-xs font-semibold text-content-secondary">View trend values</summary>
      <table className="mt-2 w-full text-left text-xs"><thead><tr><th scope="col">Period</th><th scope="col">Selected</th>{comparison && <th scope="col">Comparison</th>}</tr></thead>
        <tbody>{points.map((p,i) => <tr key={i} className="border-t border-line"><th scope="row" className="py-1 font-normal">{p.label}</th><td>{count(p.current)}</td>{comparison && <td>{count(p.comparison)}</td>}</tr>)}</tbody></table>
    </details>
  </>;
}

function MixRows({ rows, proportional = false }: { rows: readonly { label: string; count: number }[]; proportional?: boolean }) {
  const scale = proportional ? rows.reduce((n,row) => n + row.count,0) : Math.max(...rows.map(row => row.count),0);
  return <dl className="mt-3 space-y-2">{rows.map(row => <div key={row.label} className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto] items-center gap-2 text-xs">
    <dt className="text-content-secondary">{row.label}</dt><div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-emerald-600 dark:bg-emerald-400" style={{width: (scale ? row.count * 100 / scale : 0) + '%'}} /></div>
    <dd className="text-right font-bold tabular-nums text-content-primary">{count(row.count)}</dd>
  </div>)}</dl>;
}

export async function OwnerApprovalMix({ ratingRows, ratingsHref }: { ratingRows: ReturnType<typeof loadStarkOwnerSalesRatings>; ratingsHref: string }) {
  const rows = await ratingRows;
  const summary = rows?.reduce((a,r) => ({ without: a.without + r.withoutDiscount, with: a.with + r.withDiscount, unknown: a.unknown + r.unknownDiscount }), {without:0,with:0,unknown:0});
  return <>
    {summary ? <MixRows proportional rows={[{label:'No discount',count:summary.without},{label:'With discount',count:summary.with},{label:'Not verified',count:summary.unknown}]} /> : <p className={note}>Signed approval evidence unavailable.</p>}
    <Link prefetch={false} className={link} href={ratingsHref}>Open Sales &amp; Field Sales scorecard</Link>
  </>;
}

export function OwnerCockpit({ report, dateQuery, path, trendMetric, queue, approvals }: {
  report: Report; dateQuery: string; path: OwnerDashboardPath; trendMetric: OwnerTrendMetric; queue: React.ReactNode; approvals: React.ReactNode;
}) {
  const metricLabel = trendTypes.find(([id]) => id === trendMetric)?.[1] ?? 'Inquiries received';
  const provider = report.summary.providers;
  const families = report.commercial?.products;
  const familyRows = [...(families?.rows ?? [])].sort((a,b) => b.quotedQuotes - a.quotedQuotes).slice(0,4);
  return <div className="space-y-3">
    <OwnerOverview report={report} dateQuery={dateQuery} />
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <section className={panel} aria-labelledby="owner-trend">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><p className={mini}>How activity moved</p><h2 className={sectionTitle} id="owner-trend">Activity trend</h2><p className={note}>Recorded activity by event date.</p></div>
          <form method="get" action={path} className="flex flex-wrap items-end gap-1.5">
            {[...new URLSearchParams(dateQuery)].map(([key,value]) => <input key={key} type="hidden" name={key} value={value} />)}
            <input type="hidden" name="ownerView" value="overview" />
            <label className="sr-only" htmlFor="ownerTrend">Trend metric</label><select id="ownerTrend" name="ownerTrend" defaultValue={trendMetric} className="min-h-10 max-w-full rounded-lg border border-line bg-surface px-2 text-xs text-content-primary">
              {trendTypes.map(([id,label]) => <option key={id} value={id}>{label}</option>)}
            </select><button className="min-h-10 rounded-lg border border-line px-2 text-xs font-semibold text-content-primary">Show trend</button>
          </form>
        </div>
        <OwnerTrend trend={report.summary.trend} comparison={Boolean(report.request.comparison)} label={metricLabel} />
      </section>
      <section className={panel} aria-labelledby="owner-attention">
        <p className={mini}>Action queue · right now</p><h2 className={sectionTitle} id="owner-attention">Needs attention</h2>
        <p className={note}>Current work, independent of the report dates.</p>{queue}
      </section>
    </div>
    <div className={'grid gap-3 ' + (approvals ? 'lg:grid-cols-3' : 'lg:grid-cols-2')}>
      <section className={panel} aria-labelledby="owner-mix-source"><p className={mini}>Lead intake</p><h2 className={sectionTitle} id="owner-mix-source">Where demand came from</h2><p className={note}>Inquiries by recorded source.</p>
        {provider?.length ? <MixRows rows={provider.slice(0,4)} /> : <p className={note}>{provider ? 'No inquiries recorded.' : 'Source evidence unavailable.'}</p>}
        <Link prefetch={false} className={link} href={path + '?' + dateQuery + '&ownerView=inbound'}>Open source report</Link></section>
      <section className={panel} aria-labelledby="owner-mix-products"><p className={mini}>Product mix</p><h2 className={sectionTitle} id="owner-mix-products">What we’re quoting</h2><p className={note}>Quotes by service family, from saved versions.</p>
        {familyRows.length ? <MixRows rows={familyRows.map(x => ({label:x.name,count:x.quotedQuotes}))} /> : <p className={note}>{families?.status === 'available' ? 'No mapped families for this period.' : 'Family evidence unavailable or incomplete.'}</p>}
        {families?.status === 'partial' && familyRows.length > 0 && <p className={note}>Some quote lines have no verified family.</p>}
        <Link prefetch={false} className={link} href={path + '?' + dateQuery + '&ownerView=products'}>Open service-family report</Link></section>
      {approvals && <section className={panel} aria-labelledby="owner-mix-approval"><p className={mini}>Owner only · signed approvals</p><h2 className={sectionTitle} id="owner-mix-approval">How we’re winning</h2><p className={note}>Buyer-approved sales quotes by discount evidence.</p>{approvals}</section>}
    </div>
  </div>;
}

export async function OwnerQueues({ report, counts }: { report: Report; counts: ReturnType<typeof readInboundActionCounts> | Promise<null> }) {
  const inbound = await counts;
  return <ul className="mt-3 divide-y divide-line" aria-label="Current work queues, not restricted to report dates">
    {[
      ['Unassigned inbound', '/leads/inbound?inbox=unassigned', 'Open inbox'],
      ['Quotes pending approval', '/quotes?status=pending_approval', 'Open queue'],
      ['Inbound replies due', inboundActionQueueHref('reply_now'), count(inbound?.counts.reply_now)],
      ['Overdue inbound follow-ups', '/leads/inbound?status=overdue', count(inbound?.overdue)],
      ['Meetings awaiting outcome', '/leads/meetings?view=awaiting', count(report.meetings?.all.queue.outcomeOverdue)],
    ].map(([label, href, value]) => <li key={href}>
      <Link prefetch={false} href={href} className="flex min-h-11 items-center justify-between gap-2 py-1.5 text-sm font-semibold text-brand-700">
        <span>{label}</span><span className="rounded-md bg-amber-50 px-2 py-0.5 text-xs text-amber-900 dark:bg-surface-2 dark:text-content-secondary">{value}</span>
      </Link>
    </li>)}
  </ul>;
}

export function OwnerInbound({ report, dateQuery }: { report: Report; dateQuery: string }) {
  const current = report.summary.current;
  const rows = [
    ['Inquiries received', unwrap(current.inquiriesStarted)],
    ['Inbound leads qualified', unwrap(current.inboundQualified)],
    ['Inbound-linked first wins', unwrap(current.inboundSalesWon)],
  ] as const;
  const providers = report.summary.providers;
  const providerTotal = providers?.reduce((sum, row) => sum + row.count, 0) ?? 0;
  return <section className="space-y-4" aria-labelledby="owner-inbound-title">
    <div>
      <h2 id="owner-inbound-title" className="text-lg font-bold text-content-primary">Inbound results</h2>
      <p className={note}>Activity recorded in this period. These are separate totals, not a conversion funnel.</p>
    </div>
    <dl className="grid gap-2 sm:grid-cols-3">
      {rows.map(([label, value], index) => <div key={label} className={panel + ' border-l-4 ' + (index === 0 ? 'border-l-brand-700' : 'border-l-line')}>
        <dt className="text-sm font-semibold text-content-secondary">{label}</dt>
        <dd className="mt-1 text-2xl font-bold tabular-nums text-content-primary sm:text-3xl">{count(value)}</dd>
      </div>)}
    </dl>
    <div className={panel}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h3 className={title}>Inquiries by source</h3>
        <Link prefetch={false} className={link} href={detailUrl(dateQuery, { biSection: 'evidence', biEvidence: 'leads', biMetric: 'inboundQualified' }, 'source-records')}>Review qualified records <span aria-hidden="true" className="ml-1">→</span></Link>
      </div>
      <p className={note}>Sources are recorded intake providers, not marketing campaigns.</p>
      {providers === null ? <p className={note}>Provider evidence unavailable.</p>
        : !providers.length ? <p className={note}>No inquiries recorded in this period.</p>
        : <dl className="mt-3 grid gap-3">{[...providers].sort((a, b) => b.count - a.count).map(row =>
          <div key={row.label} className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><dt className="font-semibold text-content-primary">{row.label}</dt><dd className="tabular-nums text-content-secondary">{count(row.count)}{providerTotal > 0 && <span className="ml-2 text-xs text-content-muted">{new Intl.NumberFormat('en-IN', {style:'percent', maximumFractionDigits:1}).format(row.count / providerTotal)} of source records</span>}</dd></div>
            {providerTotal > 0 && <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-brand-700" style={{width: (100 * row.count / providerTotal) + '%'}} /></div>}
          </div>)}</dl>}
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
