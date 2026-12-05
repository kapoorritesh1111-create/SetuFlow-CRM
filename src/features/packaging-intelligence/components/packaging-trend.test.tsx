import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PackagingTrend, type PackagingTrendPoint } from './packaging-trend';

function render(points: readonly PackagingTrendPoint[], comparisonLabel?: string) {
  return renderToStaticMarkup(createElement(PackagingTrend, { points, label: 'Inquiry trend', comparisonLabel }));
}

test('does not fabricate a line for an empty or unavailable period', () => {
  for (const points of [[], [{ label: 'June 8', current: null, comparison: null }]]) {
    const result = render(points);
    assert.match(result, /Trend data is unavailable/);
    assert.doesNotMatch(result, /data-series=/);
  }
  assert.match(render([{ label: 'June 8', current: null, comparison: null }]), />Unavailable<\/span>/);
});

test('a recorded zero appears as zero, not unavailable, and a single point is centered', () => {
  const result = render([{ label: 'June 8', current: 0, comparison: null }]);
  assert.doesNotMatch(result, /[Uu]navailable/);
  assert.match(result, /<circle cx="320" cy="148"/);
  assert.match(result, />0<\/td>/);
  assert.doesNotMatch(result, /data-series="comparison"/);
});

test('preserves missing gaps while using a shared scale and dashed comparison', () => {
  const result = render([
    { label: 'June 8', current: 4, comparison: 3 },
    { label: 'June 9', current: null, comparison: 4 },
    { label: 'June 10', current: 4, comparison: 5 },
  ], 'Previous three days');
  const current = result.match(/data-series="current".*?<path d="([^"]+)"/)?.[1] ?? '';
  assert.match(current, /^M 65\.00 ([0-9.]+) M 575\.00 \1$/);
  assert.match(result, /data-series="comparison".*?stroke-dasharray="6 4"/);
  assert.match(result, /<th scope="col"[^>]*>Previous three days<\/th>/);
  assert.match(result, /<td[^>]*><span[^>]*>Unavailable<\/span><\/td>/);
  assert.match(result, /<caption[^>]*>Inquiry trend: recorded values by time bucket<\/caption>/);
});

test('invalid numeric input never produces NaN geometry or an invented zero', () => {
  const result = render([
    { label: 'June 8', current: Number.NaN, comparison: -1 },
    { label: 'June 9', current: 12, comparison: Number.POSITIVE_INFINITY },
  ], 'Previous two days');
  assert.doesNotMatch(result, /NaN|Infinity/);
  assert.equal((result.match(/>Unavailable<\/span>/g) ?? []).length, 3);
  assert.match(result, />12<\/td>/);
});
