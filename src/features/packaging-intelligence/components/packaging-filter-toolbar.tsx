'use client';

import React, { useId, useState, type ReactNode } from 'react';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import type { PackagingComparison, PackagingDatePreset } from '@/lib/reporting/packaging-dates';

export const packagingFilterControl = 'w-full min-w-0 min-h-11 rounded-ctl border border-line bg-surface px-2.5 py-1.5 text-content-primary focus-visible:shadow-focus-ring';
export const packagingFilterLabel = 'grid min-w-0 gap-0.5 text-small font-medium text-content-secondary';

type Props = {
  action: string;
  preset: PackagingDatePreset;
  comparison: PackagingComparison;
  periodOptions: ReactNode;
  comparisonOptions: ReactNode;
  trend: ReactNode;
  contextFields: ReactNode;
  reportDates: ReactNode;
  comparisonDates: ReactNode;
  children: ReactNode;
  activeLabels: string[];
  dateError?: string | null;
  filterError?: string | null;
  clearHref: string;
};

export function PackagingFilterToolbar({
  action, preset, comparison, periodOptions, comparisonOptions, trend, contextFields, reportDates,
  comparisonDates, children, activeLabels, dateError, filterError, clearHref,
}: Props) {
  const panelId = useId();
  const [open, setOpen] = useState(Boolean(dateError && (preset === 'custom' || comparison === 'custom')));
  const [customPeriod, setCustomPeriod] = useState(preset === 'custom');
  const [customComparison, setCustomComparison] = useState(comparison === 'custom');
  const buttonClass = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-ctl px-3 py-1.5 text-small font-semibold focus-visible:shadow-focus-ring';

  return <form method="get" action={action} aria-label="Report dates and filters" className="min-w-0 space-y-1.5">
    {contextFields}
    {dateError && <p role="alert" className="text-small text-warning-fg">{dateError} Apply a valid date range before exporting or saving this report.</p>}
    <div className="grid grid-cols-2 items-end gap-1.5 sm:flex sm:flex-wrap sm:gap-2">
      <label className={packagingFilterLabel}>Report period
        <select name="biPeriod" defaultValue={preset} className={packagingFilterControl}
          onChange={event => { const isCustom = event.target.value === 'custom'; setCustomPeriod(isCustom); if (isCustom) setOpen(true); }}>
          {periodOptions}
        </select>
      </label>
      <label className={packagingFilterLabel}>Compare with
        <select name="biCompare" defaultValue={comparison} className={packagingFilterControl}
          onChange={event => { const isCustom = event.target.value === 'custom'; setCustomComparison(isCustom); if (isCustom) setOpen(true); }}>
          {comparisonOptions}
        </select>
      </label>
      {trend}
      <div className={trend ? 'col-span-2 flex flex-wrap items-end gap-1.5 min-[370px]:col-span-1 sm:gap-2' : 'col-span-2 flex flex-wrap items-end gap-1.5 sm:gap-2'}>
        <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}
          className={buttonClass + ' border border-line bg-surface text-content-primary hover:bg-surface-2'}>
          <SlidersHorizontal className="hidden h-3.5 w-3.5 sm:block" aria-hidden="true" /> Filters
          {activeLabels.length ? <span className="rounded-full bg-info-bg px-1.5 text-info-fg" aria-label={activeLabels.length + ' active'}>{activeLabels.length}</span> : null}
          <ChevronDown aria-hidden="true" className={'hidden h-3.5 w-3.5 sm:block' + (open ? ' rotate-180' : '')} />
        </button>
        <button type="submit" className={buttonClass + ' bg-brand-700 text-white'} aria-label="Apply filters">Apply</button>
      </div>
    </div>
    {filterError ? <p role="alert" className="text-small text-warning-fg">
      {filterError}{' '}<a href={clearHref} className="font-semibold text-brand-700 underline">Clear filters</a>
    </p> : activeLabels.length ? <div role="status" className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-small text-content-secondary">
      <span className="sr-only">Applied filters:</span>
      {activeLabels.map(value => <span key={value} className="max-w-full break-words rounded-full bg-surface-2 px-2 py-0.5">{value}</span>)}
      <a href={clearHref} className="rounded-ctl px-1.5 py-1 font-semibold text-brand-700 underline focus-visible:shadow-focus-ring">Clear filters</a>
    </div> : null}
    {/* Keep the controls mounted so a collapsed panel never clears filters on submit. */}
    <div id={panelId} hidden={!open} className="rounded-ctl border border-line bg-surface p-3">
      <div hidden={!customPeriod && !customComparison} className="mb-3 space-y-2 border-b border-line pb-3">
        <fieldset hidden={!customPeriod} className={customPeriod ? "grid min-w-0 grid-cols-2 gap-2 sm:max-w-md" : "hidden"}>{reportDates}</fieldset>
        <fieldset hidden={!customComparison} className={customComparison ? "grid min-w-0 grid-cols-2 gap-2 sm:max-w-md" : "hidden"}>{comparisonDates}</fieldset>
      </div>
      {children}
    </div>
  </form>;
}
