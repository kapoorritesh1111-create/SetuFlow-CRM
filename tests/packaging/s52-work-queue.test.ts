import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { inboundWorkStatus, starkCrmFollowUpQuery, starkMeetingQuery, starkWorkBounds } from '../../src/features/sales-meetings/stark-work-queue';
import { loadStarkWorkQueueCounts } from '../../src/features/sales-meetings/stark-work-queue-counts';

const orgId = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const userId = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const sales = { orgId, userId, roles: ['sales'] };
const owner = { orgId, userId, roles: ['owner'] };
const now = new Date('2026-12-05T18:30:00.000Z');

test('work tabs match existing Inbound RPC statuses; unknown work stays unfiltered', () => {
  assert.equal(inboundWorkStatus('followups-today'), 'due_today');
  assert.equal(inboundWorkStatus('overdue'), 'overdue');
  assert.equal(inboundWorkStatus('all'), undefined);
});

test('Kolkata midnight starts the new day and month end remains half-open', () => {
  assert.deepEqual(starkWorkBounds(now), {
    now: '2026-12-05T18:30:00.000Z', start: '2026-12-05T18:30:00.000Z',
    end: '2026-12-06T18:30:00.000Z', monthStart: '2026-11-30T18:30:00.000Z',
    monthEnd: '2026-12-31T18:30:00.000Z',
  });
  assert.equal(starkWorkBounds(new Date(now.getTime() - 1)).end, now.toISOString());
});

function setup() {
  const calls: Array<{ method: string; url: URL; range: string | null }> = [];
  const db = createClient('https://db.invalid', 'synthetic-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      calls.push({ method: init?.method ?? 'GET', url: new URL(String(input)), range: new Headers(init?.headers).get('prefer') });
      return new Response(init?.method === 'HEAD' ? null : '[]', { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Range': '0-0/0' } });
    } },
  });
  return { calls, db };
}

test('meeting badge and drilldown send identical scope, status and start bounds', async () => {
  const { calls, db } = setup();
  for (const view of ['today', 'upcoming']) {
    await starkMeetingQuery(db, sales, view, now, 'id', true);
    await starkMeetingQuery(db, sales, view, now, 'id,title').order('starts_at').range(0, 99);
  }
  const normalize = (p: URLSearchParams) => {
    const params = new URLSearchParams(p);
    for (const k of ['select', 'order', 'offset', 'limit']) params.delete(k);
    return params.toString();
  };
  for (const index of [0, 2]) {
    const badge = calls[index], list = calls[index + 1];
    assert.equal(badge.method, 'HEAD');
    assert.equal(list.method, 'GET');
    assert.equal(badge.range, 'count=exact');
    assert.equal(normalize(badge.url.searchParams), normalize(list.url.searchParams));
    const params = badge.url.searchParams;
    assert.equal(params.get('organization_id'), 'eq.' + orgId);
    assert.equal(params.get('owner_user_id'), 'eq.' + userId);
    assert.equal(params.get('meeting_metadata->>sales_meeting'), 'eq.true');
    assert.equal(params.get('meeting_metadata->>meeting_status'), 'in.(scheduled,rescheduled)');
    assert.equal(params.get('or'), '(status.is.null,status.not.in.(cancelled,canceled))');
  }
  assert.deepEqual(calls[0].url.searchParams.getAll('starts_at'), ['gte.' + now.toISOString(), 'lt.2026-12-06T18:30:00.000Z']);
  assert.deepEqual(calls[2].url.searchParams.getAll('starts_at'), ['gte.' + now.toISOString()]);
  await starkMeetingQuery(db, owner, 'upcoming', now, 'id', true);
  assert.equal(calls[4].url.searchParams.has('owner_user_id'), false);
  assert.throws(() => starkMeetingQuery(db, { ...sales, orgId: 'different' }, 'upcoming', now, 'id'), /workspace required/);
});

test('CRM count and drilldown both select scheduled, same-tenant visible leads', async () => {
  const { calls, db } = setup();
  await starkCrmFollowUpQuery(db, sales, 'overdue', now, true);
  await starkCrmFollowUpQuery(db, sales, 'overdue', now);
  for (const { url, range } of calls) {
    const params = url.searchParams;
    assert.equal(params.get('organization_id'), 'eq.' + orgId);
    assert.equal(params.get('leads.organization_id'), 'eq.' + orgId);
    assert.equal(params.get('status'), 'eq.scheduled');
    assert.equal(params.get('scheduled_at'), 'lt.' + now.toISOString());
    assert.equal(params.get('leads.or'), `(owner_user_id.eq.${userId},coordinator_user_id.eq.${userId})`);
    assert.equal(range, 'count=exact');
  }
});

test('fictional meeting counts and rows agree for distinct owners, cancelled status and business midnight', async () => {
  const rows = [
    { id: 'before', owner: userId, org: orgId, starts: '2026-12-05T18:29:59.999Z', status: 'scheduled', sales: true },
    { id: 'own', owner: userId, org: orgId, starts: now.toISOString(), status: 'scheduled', sales: true },
    { id: 'peer', owner: 'peer', org: orgId, starts: '2026-12-05T19:00:00.000Z', status: 'scheduled', sales: true },
    { id: 'cancelled', owner: userId, org: orgId, starts: '2026-12-05T20:00:00.000Z', status: 'cancelled', sales: true },
    { id: 'other-tenant', owner: userId, org: 'other', starts: '2026-12-05T20:00:00.000Z', status: 'scheduled', sales: true },
    { id: 'non-sales-calendar', owner: userId, org: orgId, starts: '2026-12-05T20:00:00.000Z', status: 'scheduled', sales: false },
    { id: 'tomorrow', owner: userId, org: orgId, starts: '2026-12-06T18:30:00.000Z', status: 'scheduled', sales: true },
  ];
  const db = createClient('https://db.invalid', 'synthetic-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const p = new URL(String(input)).searchParams;
      const matches = rows.filter(row =>
        p.get('organization_id') === 'eq.' + row.org
        && (!p.has('owner_user_id') || p.get('owner_user_id') === 'eq.' + row.owner)
        && p.get('meeting_metadata->>sales_meeting') === 'eq.' + String(row.sales)
        && (p.get('meeting_metadata->>meeting_status') ?? '').slice(4,-1).split(',').includes(row.status)
        && p.getAll('starts_at').every(value => {
          if (value.startsWith('gte.')) return row.starts >= value.slice(4);
          if (value.startsWith('lt.')) return row.starts < value.slice(3);
          throw new Error('Unexpected date filter');
        }));
      return new Response(init?.method === 'HEAD' ? null : JSON.stringify(matches), {
        status: 200, headers: { 'Content-Type': 'application/json', 'Content-Range': `0-0/${matches.length}` },
      });
    } },
  });
  for (const [access, view, expected] of [
    [sales, 'today', ['own']], [owner, 'today', ['own', 'peer']], [sales, 'upcoming', ['own', 'tomorrow']],
  ] as const) {
    const [badge, list] = await Promise.all([
      starkMeetingQuery(db, access, view, now, 'id', true),
      starkMeetingQuery(db, access, view, now, 'id').range(0, 99),
    ]);
    assert.equal(badge.count, expected.length);
    assert.deepEqual(list.data.map((row: { id: string }) => row.id), expected);
  }
});

const allCounts = { followUpsToday: 0, overdue: 3, meetingsToday: 1, upcomingMeetings: 2 };
const noRetryWait = async () => {};

test('work-queue counts recover after a transient 503 and preserve an exact zero', async () => {
  const calls: string[] = [];
  const result = await loadStarkWorkQueueCounts('inbound', new AbortController().signal, async (input, options) => {
    calls.push(String(input));
    assert.equal(options?.cache, 'no-store');
    assert.equal(options?.credentials, 'same-origin');
    return calls.length === 1 ? new Response(null, { status: 503 }) : Response.json(allCounts);
  }, noRetryWait);
  assert.deepEqual(calls, ['/api/stark/work-queue-summary?surface=inbound', '/api/stark/work-queue-summary?surface=inbound']);
  assert.deepEqual(result, { state: 'loaded', counts: allCounts });
});

test('one valid count remains visible if unavailable siblings cannot be confirmed', async () => {
  let calls = 0;
  const result = await loadStarkWorkQueueCounts('leads', new AbortController().signal, async () => {
    return ++calls === 1
      ? Response.json({ followUpsToday: 0, overdue: '3', meetingsToday: -1, upcomingMeetings: 1.5 })
      : new Response(null, { status: 504 });
  }, noRetryWait);
  assert.equal(calls, 2);
  assert.deepEqual(result, { state: 'loaded', counts: { followUpsToday: 0, overdue: null, meetingsToday: null, upcomingMeetings: null } });
});

test('retry discards previously verified counts immediately if the next request loses access', async () => {
  for (const status of [401, 403]) {
    let calls = 0;
    const result = await loadStarkWorkQueueCounts('leads', new AbortController().signal, async () => {
      return ++calls === 1 ? Response.json({ meetingsToday: 6 }) : new Response(null, { status });
    }, noRetryWait);
    assert.equal(calls, 2);
    assert.deepEqual(result, { state: 'forbidden' });
  }
});

test('network errors retry once, permanent access denials do not, and abort prevents the second read', async () => {
  let calls = 0;
  const controller = new AbortController();
  assert.deepEqual(await loadStarkWorkQueueCounts('leads', controller.signal, async () => {
    calls++;
    throw new TypeError('network unavailable');
  }, noRetryWait), { state: 'unavailable' });
  assert.equal(calls, 2);
  calls = 0;
  assert.deepEqual(await loadStarkWorkQueueCounts('leads', controller.signal, async () => {
    calls++;
    return new Response(null, { status: 403 });
  }, noRetryWait), { state: 'forbidden' });
  assert.equal(calls, 1);
  calls = 0;
  await loadStarkWorkQueueCounts('leads', controller.signal, async () => {
    calls++;
    return new Response(null, { status: 503 });
  }, async () => { controller.abort(); });
  assert.equal(calls, 1);
});
