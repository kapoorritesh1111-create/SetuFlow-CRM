import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizePackagingFollowups, type PackagingFollowup } from '../../src/lib/reporting/packaging-followups';
const time = '2026-12-05T08:00:00Z';
const period = { startUtc: '2026-11-05T18:30:00Z', endUtc: time };
const row = (id: string, status: string, scheduled_at: string | null, completed_at: string | null = null, organization_id = 'accepted'): PackagingFollowup =>
  ({id,status,scheduled_at,completed_at,organization_id});
test('open timing uses now while outcomes use recorded period dates only', () => {
  const a = row('a','pending','2026-12-04T08:00:00Z');
  const b = row('b','scheduled','2026-12-06T08:00:00Z');
  const c = row('c','done', '2026-12-04T08:00:00Z', period.startUtc);
  const d = row('d','completed', '2026-12-04T08:00:00Z');
  const e = row('e','completed', '2026-12-04T08:00:00Z', period.endUtc);
  const f = row('f','scheduled', '2026-12-04T08:00:00Z', null, 'another');
  const g = row('g','cancelled', '2026-12-04T08:00:00Z');
  assert.deepEqual(summarizePackagingFollowups([a,a,b,c,d,e,f,g], 'accepted', period, time),
    { overdueNow:1, upcomingNow:1, completedInPeriod:1, terminalWithoutDate:1, unknownStatus:0 });
  assert.equal(summarizePackagingFollowups(null,'accepted',period,time), null);
});
