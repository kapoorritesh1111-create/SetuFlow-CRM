'use client';

import React, { useState } from 'react';
import type { PackagingComparison, PackagingDatePreset } from '@/lib/reporting/packaging-dates';
import type { OwnerDashboardPath, OwnerDashboardView } from '../owner-dashboard-query';

const presets: [PackagingDatePreset, string][] = [
  ['rolling_7', 'Last 7 days'], ['this_month', 'This month'], ['last_month', 'Last month'],
  ['today', 'Today'], ['yesterday', 'Yesterday'],
  ['this_week', 'This week'], ['last_week', 'Last complete week'],
  ['rolling_28', 'Last 4 weeks'],
  ['this_quarter', 'This quarter'], ['last_quarter', 'Last quarter'],
  ['ytd', 'Year to date'], ['custom', 'Custom dates'],
];
const comparisons: [PackagingComparison, string][] = [
  ['none', 'No comparison'], ['previous', 'Previous period'], ['wow', 'Week over week'],
  ['mom', 'Month over month'], ['qoq', 'Quarter over quarter'], ['yoy', 'Year over year'], ['custom', 'Custom comparison'],
];
const field = 'min-h-11 w-full min-w-0 rounded-ctl border border-line bg-surface px-2.5 text-sm text-content-primary';
const label = 'grid min-w-0 gap-1 text-xs font-semibold text-content-secondary';

export function PackagingOwnerDashboardPeriod({ action, view, preset, comparison, start, end, priorStart, priorEnd, selectedPeople, trendMetric }: {
  action: OwnerDashboardPath;
  trendMetric?: string;
  view: OwnerDashboardView;
  preset: PackagingDatePreset;
  comparison: PackagingComparison;
  start: string | null;
  end: string | null;
  priorStart: string | null;
  priorEnd: string | null;
  selectedPeople: readonly string[];
}) {
  const [period, setPeriod] = useState(preset);
  const [compare, setCompare] = useState(comparison);
  return <form method="get" action={action} aria-label="Dashboard dates" className="space-y-2">
    <input type="hidden" name="ownerView" value={view} />
    {trendMetric && <input type="hidden" name="ownerTrend" value={trendMetric} />}
    {selectedPeople.map(person => <input key={person} type="hidden" name="ownerPerson" value={person} />)}
    <div className="grid grid-cols-2 items-end gap-2 sm:flex sm:flex-wrap">
      <label className={label}>Report period
        <select name="biPeriod" value={period} onChange={event => setPeriod(event.target.value as PackagingDatePreset)} className={field}>
          {!presets.some(([value]) => value === preset) && <option value={preset}>{preset.replaceAll('_', ' ')}</option>}
          {presets.map(([value, title]) => <option key={value} value={value}>{title}</option>)}
        </select>
      </label>
      <label className={label}>Compare with
        <select name="biCompare" value={compare} onChange={event => setCompare(event.target.value as PackagingComparison)} className={field}>
          {comparisons.map(([value, title]) => <option key={value} value={value}>{title}</option>)}
        </select>
      </label>
      {period === 'custom' && <>
        <label className={label}>From<input type="date" name="biStart" defaultValue={start ?? undefined} required className={field} /></label>
        <label className={label}>To<input type="date" name="biEnd" defaultValue={end ?? undefined} required className={field} /></label>
      </>}
      {compare === 'custom' && <>
        <label className={label}>Compare from<input type="date" name="biPriorStart" defaultValue={priorStart ?? undefined} required className={field} /></label>
        <label className={label}>Compare to<input type="date" name="biPriorEnd" defaultValue={priorEnd ?? undefined} required className={field} /></label>
      </>}
      <button type="submit" className="min-h-11 rounded-ctl bg-brand-700 px-4 text-sm font-semibold text-white">Apply dates</button>
    </div>
  </form>;
}
