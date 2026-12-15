import assert from 'node:assert/strict';
import { test } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PackagingFilterToolbar } from './packaging-filter-toolbar';

const option = (value: string, label: string) => createElement('option', { value }, label);
const input = (name: string, defaultValue: string) => createElement('input', { name, defaultValue });
const opts = {
  preset: 'rolling_28', comparison: 'previous',
  periodOptions: option('rolling_28','Last 4 weeks'), comparisonOptions: option('previous','Previous period'),
  reportDates: input('biStart', '2026-12-01'), comparisonDates: input('biPriorStart','2026-11-01'),
  contextFields: createElement('input', { type:'hidden', name:'biSection', value:'pipeline' }),
  children: input('biProvider','indiamart'), clearHref:'/reports?biSection=pipeline',
  activeLabels: ['Provider: IndiaMART'],
} as const;

test('Home, Analytics and Reports share a collapsed toolbar that retains applied inputs and their visible label', () => {
  for (const action of ['/dashboard','/dashboard/analytics','/reports']) {
    const html = renderToStaticMarkup(createElement(PackagingFilterToolbar, {
      ...opts, activeLabels: [...opts.activeLabels], action, trend: action === '/reports' ? null : input('biMetric', 'inquiriesStarted'),
    }));
    assert.ok(html.includes(`action="${action}"`));
    assert.match(html, /aria-expanded="false"/);
    assert.match(html, /aria-controls="([^"]+)".*id="\1" hidden/);
    assert.match(html, /Provider: IndiaMART/);
    assert.match(html, /name="biProvider" value="indiamart"/);
    assert.match(html, /name="biSection" value="pipeline"/);
    assert.equal(html.includes('name="biMetric"'), action !== '/reports');
    assert.match(html, /name="biStart" value="2026-12-01"/);
  }
});

test('invalid custom dates open only the relevant date inputs, invalid record filters show a reset', () => {
  const html = renderToStaticMarkup(createElement(PackagingFilterToolbar, {
    ...opts, activeLabels: [], action: '/reports', preset:'custom', periodOptions: option('custom','Custom dates'),
    trend: null, dateError:'Please enter a start date.', filterError:'Selected provider is unavailable.',
  }));
  assert.match(html, /aria-expanded="true"/);
  assert.match(html, /<fieldset class="grid [^"]*"><input name="biStart"/);
  assert.match(html, /<fieldset hidden="" class="hidden"><input name="biPriorStart"/);
  assert.match(html, /role="alert"[^>]*>Selected provider is unavailable\..*Clear filters/);
});
