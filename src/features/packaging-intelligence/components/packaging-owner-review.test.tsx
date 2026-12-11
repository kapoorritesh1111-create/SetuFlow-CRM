import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PackagingOwnerReview } from './packaging-owner-review';

const props: React.ComponentProps<typeof PackagingOwnerReview> = {
  dailyPath: '/dashboard', periodLabel: 'Today (partial)', timeZone: 'Asia/Kolkata',
  metrics: { inquiries: { status: 'available', count: 18 }, quotes: { status: 'available', count: 0 }, confirmedSends: 1, ordersOpened: 2, won: { status: 'unavailable', reason: 'source' } },
  currentCounts: { replyNow: 2, overdue: 0, awaitingOutcome: null },
  reportQuery: 'biPeriod=today&biCompare=none', hasRecordFilters: false,
};
test('owner review keeps current work separate from period metrics and links to existing sources', () => {
  const html = renderToStaticMarkup(<PackagingOwnerReview {...props} />);
  assert.match(html, /What changed · 5 min/);
  assert.match(html, /Current work, not limited to the report dates/);
  assert.match(html, /Today \(partial\) · Asia\/Kolkata/);
  assert.match(html, /biEvidence=leads&amp;biMetric=salesWon#source-records/);
  assert.match(html, /biEvidence=quotes#source-records/);
  assert.match(html, /biEvidence=quoteSends#source-records/);
  assert.match(html, /Confirmed quote sends<\/span><span>1/);
  assert.match(html, /href="\/quotes\?status=pending_approval"/);
  assert.match(html, /href="\/leads\/inbound\?queue=reply_now"/);
  assert.match(html, /href="\/leads\/inbound\?status=overdue"/);
  assert.match(html, /href="\/leads\/meetings\?view=awaiting"/);
  assert.match(html, /href="\/orders"/);
  assert.match(html, /biSection=operations#report-detail/);
  assert.match(html, /Production orders created<\/span><span>2/);
  assert.match(html, /href="\/dispatch-board"/);
  assert.match(html, /Overdue inbound follow-ups<\/span><span[^>]*>0/);
  assert.match(html, /Meetings awaiting outcome<\/span><span[^>]*>Count unavailable/);
  assert.match(html, /First recorded wins<\/span><span[^>]*>Count unavailable/);
});

test('mobile period shortcuts stay on the owner page; record filters never yield mismatched source links', () => {
  const html = renderToStaticMarkup(<PackagingOwnerReview {...props} dailyPath="/mobile/owner" hasRecordFilters />);
  assert.match(html, /href="\/mobile\/owner\?biPeriod=yesterday&amp;biCompare=none#owner-review"/);
  assert.match(html, /Filtered figures/);
  assert.doesNotMatch(html, /#source-records/);
  assert.match(html, /href="\/quotes\?status=pending_approval"/);
  assert.doesNotMatch(html, /<(button|form)\b/);
});

test('standalone owner brief prioritizes actionable work and preserves dates on evidence links', () => {
  const html = renderToStaticMarkup(<PackagingOwnerReview {...props} focused dailyPath="/dashboard/owner-brief"
    periodLabel="Last complete week" comparisonLabel="Previous week"
    comparison={{inquiriesStarted: { status: 'available', count: 12 }}}
    metrics={{...props.metrics, opportunities: { status: 'available', count: 4 }}}
    reportQuery="biPeriod=last_week&biCompare=previous" />);
  assert.ok(html.indexOf('What needs attention') < html.indexOf('What changed'));
  assert.match(html, /Compared with Previous week/);
  assert.match(html, /vs 12/);
  assert.match(html, /biPeriod=last_week&amp;biCompare=previous&amp;biSection=evidence&amp;biEvidence=leads&amp;biMetric=opportunitiesCreated#source-records/);
  assert.match(html, /href="\/dashboard\/owner-brief\?biPeriod=yesterday"/);
  assert.match(html, /href="\/dashboard\/owner-brief\?biPeriod=last_week"/);
  assert.match(html, /First recorded wins<\/span><span[^>]*>Count unavailable/);
  assert.doesNotMatch(html, /dispatch-board/);
});
