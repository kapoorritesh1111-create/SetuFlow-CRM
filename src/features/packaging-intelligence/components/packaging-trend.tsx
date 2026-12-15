import React from 'react';
import { Activity } from 'lucide-react';
import { workspacePanelClass } from '@/components/ui/workspace-surfaces';

export type PackagingTrendPoint = { label: string; current: number | null; comparison: number | null };

export type PackagingTrendProps = {
  points: readonly PackagingTrendPoint[];
  label: string;
  comparisonLabel?: string;
  currentLabel?: string;
  embedded?: boolean;
};

type SeriesKey = 'current' | 'comparison';
type Position = { x: number; y: number };

const chart = { left: 65, right: 575, top: 15, bottom: 148 };
const integer = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });

function numeric(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value >= 0;
}

function niceCeiling(max: number): number {
  if (max <= 4) return 4;
  const unit = 10 ** Math.floor(Math.log10(max / 4));
  const ratio = max / (unit * 4);
  const step = (ratio <= 1 ? 1 : ratio <= 2 ? 2 : ratio <= 5 ? 5 : 10) * unit;
  const top = step * 4;
  return Number.isFinite(top) ? top : max;
}

function pointsFor(points: readonly PackagingTrendPoint[], key: SeriesKey, top: number): Array<Position | null> {
  const width = chart.right - chart.left;
  const height = chart.bottom - chart.top;
  return points.map(({ [key]: value }, index) => {
    if (!numeric(value)) return null;
    return {
      x: chart.left + (points.length === 1 ? 0.5 : index / (points.length - 1)) * width,
      y: chart.bottom - value / top * height,
    };
  });
}

function pathFor(points: readonly (Position | null)[]): string {
  let open = false;
  let path = '';
  for (const point of points) {
    if (!point) { open = false; continue; }
    path += `${open ? 'L' : 'M'} ${point.x.toFixed(2)} ${point.y.toFixed(2)} `;
    open = true;
  }
  return path.trimEnd();
}

function TrendLine({ points, series }: { points: readonly (Position | null)[]; series: SeriesKey }) {
  const color = series === 'current' ? 'var(--sf-chart-1)' : 'var(--sf-chart-2)';
  return (
    <g data-series={series}>
      <path d={pathFor(points)} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round"
        strokeLinejoin="round" strokeDasharray={series === 'comparison' ? '6 4' : undefined} vectorEffect="non-scaling-stroke" />
      {points.map((point, index) => point && (
        series === 'comparison'
          ? <rect key={index} x={point.x - 2.4} y={point.y - 2.4} width="4.8" height="4.8" fill={color} />
          : <circle key={index} cx={point.x} cy={point.y} r="2.7" fill={color} />
      ))}
    </g>
  );
}

function DisplayValue({ value }: { value: number | null }) {
  return numeric(value) ? <>{integer.format(value)}</> : <span className="text-content-muted">Unavailable</span>;
}

/** Render only data supplied by the report; callers align their comparison buckets. */
export function PackagingTrend({ points, label, comparisonLabel, currentLabel = 'Selected period', embedded = false }: PackagingTrendProps) {
  const showComparison = Boolean(comparisonLabel) || points.some(({ comparison }) => numeric(comparison));
  const priorLabel = comparisonLabel || 'Comparison period';
  let hasData = false;
  let max = 0;
  for (const point of points) {
    for (const value of [point.current, point.comparison]) {
      if (numeric(value)) {
        hasData = true;
        max = Math.max(max, value);
      }
    }
  }
  const top = niceCeiling(max);
  const xIndices = points.length === 0 ? [] : points.length === 1 ? [0]
    : [...new Set([0, ...(points.length >= 5 ? [Math.floor((points.length - 1) / 2)] : []), points.length - 1])];

  return (
    <figure className={`${embedded ? '' : workspacePanelClass + ' p-5'} min-w-0`}>
      <figcaption className={embedded ? "sr-only" : undefined}>
        <h2 className="flex items-center gap-2 text-section font-semibold text-content-primary">
          <Activity className="h-4 w-4 text-brand-700" aria-hidden="true" />{label}
        </h2>
      </figcaption>
      {!hasData && <p role="status" className="mt-3 text-small text-content-muted">Trend data is unavailable for the selected period.</p>}
      {hasData && (
        <>
          <ul className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-small text-content-secondary" aria-label="Chart legend">
            <li className="flex items-center gap-1.5">
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-brand-700" />
              {currentLabel}
            </li>
            {showComparison && <li className="flex items-center gap-1.5">
              <span aria-hidden="true" className="h-2 w-2 bg-accent-500" />
              {priorLabel}
            </li>}
          </ul>
          <svg viewBox="0 0 600 176" className="mt-1 h-auto w-full" aria-hidden="true" focusable="false">
            {[1, 0.75, 0.5, 0.25, 0].map(fraction => {
              const y = chart.bottom - fraction * (chart.bottom - chart.top);
              return (
                <g key={fraction}>
                  <line x1={chart.left} x2={chart.right} y1={y} y2={y} stroke="var(--sf-chart-grid)" vectorEffect="non-scaling-stroke" />
                  <text x={chart.left - 7} y={y} dy=".33em" textAnchor="end" fontSize="12" fill="var(--sf-chart-label)">
                    {compact.format(top * fraction)}
                  </text>
                </g>
              );
            })}
            <TrendLine points={pointsFor(points, 'current', top)} series="current" />
            {showComparison && <TrendLine points={pointsFor(points, 'comparison', top)} series="comparison" />}
            {xIndices.map(index => {
              const x = points.length === 1 ? (chart.left + chart.right) / 2
                : chart.left + (chart.right - chart.left) * (index / (points.length - 1));
              const raw = points[index].label;
              const text = raw.length > 21 ? `${raw.slice(0, 20)}…` : raw;
              return <text key={index} x={x}
                textAnchor={points.length === 1 ? 'middle' : index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle'}
                y="170" fontSize="13" fill="var(--sf-chart-label)">{text}</text>;
            })}
          </svg>
        </>
      )}
      {points.length > 0 && (
        <details className="mt-1 rounded-ctl">
          <summary className="flex min-h-11 cursor-pointer items-center rounded-ctl px-1 text-small font-semibold text-brand-700 focus-visible:shadow-focus-ring focus-visible:outline-none motion-safe:transition-colors hover:bg-surface-2">
            View trend data
          </summary>
          <div className="overflow-x-auto">
            <table className="w-full text-small">
              <caption className="sr-only">{label}: recorded values by time bucket</caption>
              <thead>
                <tr className="border-b border-line text-content-secondary">
                  <th scope="col" className="py-2 text-left">Period</th>
                  <th scope="col" className="py-2 pl-3 text-right">{currentLabel}</th>
                  {showComparison && <th scope="col" className="py-2 pl-3 text-right">{priorLabel}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-content-primary">
                {points.map(({ label: period, current, comparison }, index) => (
                  <tr key={index}>
                    <th scope="row" className="py-2 text-left font-medium">{period}</th>
                    <td className="py-2 pl-3 text-right tabular-nums"><DisplayValue value={current} /></td>
                    {showComparison && <td className="py-2 pl-3 text-right tabular-nums"><DisplayValue value={comparison} /></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </figure>
  );
}
