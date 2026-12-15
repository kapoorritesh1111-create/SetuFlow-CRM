import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolveVisibleInboundInquiry, selectVisibleInboundInquiry } from '../../src/lib/reporting/packaging-inbound-selection';
const rows = [{ id: 'current-1' }, { id: 'current-2' }];
test('explicit inquiry never falls through to another customer', () => {
  assert.equal(selectVisibleInboundInquiry(rows,'older-record-off-page'), null);
  assert.equal(selectVisibleInboundInquiry(rows,'not-permitted'), null);
  assert.equal(selectVisibleInboundInquiry(rows,'current-2'), rows[1]);
  assert.equal(selectVisibleInboundInquiry(rows,undefined), rows[0]);
  assert.equal(selectVisibleInboundInquiry([],'current-1'), null);
});

test('off-page links accept only the exact authorized row and leave the visible queue alone', async () => {
  const canonical = { id: 'off-page' };
  const seen: string[] = [];
  const lookup = async (id: string) => {
    seen.push(id);
    return id === canonical.id ? canonical : null;
  };
  assert.deepEqual(await resolveVisibleInboundInquiry(rows, ' OFF-PAGE ', lookup), { row: canonical, outsideQueue: true });
  assert.deepEqual(await resolveVisibleInboundInquiry(rows, 'not-assigned', lookup), { row: null, outsideQueue: false });
  assert.deepEqual(await resolveVisibleInboundInquiry(rows, 'missing', async () => rows[0]), { row: null, outsideQueue: false });
  assert.deepEqual(await resolveVisibleInboundInquiry(rows, 'current-2', lookup), { row: rows[1], outsideQueue: false });
  assert.deepEqual(await resolveVisibleInboundInquiry(rows, undefined, lookup), { row: rows[0], outsideQueue: false });
  assert.deepEqual(seen, ['off-page', 'not-assigned']);
  assert.equal(rows.length, 2);
});

test('the exact lookup uses the signed-in client plus organization and assignment checks', () => {
  const path = new URL('../../src/features/integrations/interakt/inbound-workspace.ts', import.meta.url);
  const lookup = readFileSync(path, 'utf8').split('export async function readExactActiveInboundInquiry')[1];
  assert.match(lookup, /await createClient\(\)/);
  assert.doesNotMatch(lookup, /createAdminSupabaseClient/);
  assert.match(lookup, /\.eq\('organization_id', workspace\.organization\.id\)/);
  assert.match(lookup, /\.eq\('id', id\)/);
  assert.match(lookup, /if \(assignedUserId\) query = query\.eq\('setu_assigned_user_id', assignedUserId\)/);
  assert.match(lookup, /\.eq\('sales_queue_suppressed', false\)/);
});

test('Call Done checks the outcome and record ownership before writing an event', () => {
  const path = new URL('../../src/features/integrations/interakt/review-actions.ts', import.meta.url);
  const call = readFileSync(path, 'utf8').split('export async function logStarkInteraktCall')[1].split('async function requireOwnedInboundRow')[0];
  const beforeWrite = call.split(".from('lead_intake_messages').insert")[0];
  assert.match(beforeWrite, /CALL_OUTCOMES\.has\(disposition\)/);
  assert.match(beforeWrite, /await requireOwnedInboundRow\(db, organization\.id, user\.id, workspace, rowId\)/);
  assert.match(call, /actor_user_id: user\.id/);
});
