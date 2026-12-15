/* Local route-boundary tests. No credentials, production records or network. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { transformSync } = require('esbuild');
const { NextRequest } = require('next/server');

const path = 'src/app/api/stark/meetings/route.ts';
const compiled = transformSync(fs.readFileSync(path, 'utf8'), { loader: 'ts', format: 'cjs', target: 'node22' }).code;
const org = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const other = 'synthetic-other-workspace';
const newLead = 'crm-current';
const peerLead = 'crm-unrelated';
const date = (days) => new Date(Date.now() + days * 86400000).toISOString();
const event = (id, entityId, { type = 'inbound_lead', owner = 'sales', organization = org, test = false } = {}) => ({
  id, organization_id: organization, owner_user_id: owner, title: 'Synthetic meeting ' + id,
  starts_at: date(2), ends_at: date(2.04), status: 'confirmed',
  meeting_metadata: { sales_meeting: true, entity_type: type, entity_id: entityId, meeting_status: 'scheduled', ...(test ? { stark_test_notification: true } : {}) },
});
const mkLink = (id, entity, kind = 'inbound_lead', organization = org) =>
  ({ id: id + ':' + entity, event_id: id, entity_type: kind, entity_id: entity, organization_id: organization });
const intake = (id, lead, organization = org, assigned = 'sales') =>
  ({ id, qualified_lead_id: lead, organization_id: organization, setu_assigned_user_id: assigned });

function setup() {
  const rows = {
    leads: [
      { id: newLead, owner_user_id: 'sales', created_by: 'former', organization_id: org },
      { id: peerLead, owner_user_id: 'peer', created_by: 'peer', organization_id: org },
    ],
    lead_intake_staging: [
      intake('inbound-a', newLead, org, 'peer'),
      intake('inbound-b', newLead),
      intake('inbound-other', peerLead),
      intake('inbound-foreign', newLead, other),
    ],
    calendar_event_links: [
      mkLink('linked', 'inbound-a'),
      mkLink('both', 'inbound-a'),
      mkLink('both', newLead, 'lead'),
      mkLink('peer-owned', 'inbound-b'),
      mkLink('preview-only', 'inbound-b'),
      mkLink('metadata-mismatch', 'inbound-a'),
      mkLink('unrelated', 'inbound-other'),
      mkLink('wrong-org-intake', 'inbound-foreign'),
      mkLink('wrong-org-link', 'inbound-a', 'inbound_lead', other),
      mkLink('wrong-org-event', 'inbound-a'),
      mkLink('direct', newLead, 'lead'),
    ],
    calendar_events: [
      event('linked', 'inbound-a'),
      event('both', 'inbound-a'),
      event('peer-owned', 'inbound-b', { owner: 'peer' }),
      event('preview-only', 'inbound-b', { test: true }),
      event('metadata-mismatch', 'inbound-b'), // link exists for inbound-a, not original inbound-b
      event('unrelated', 'inbound-other'),
      event('wrong-org-intake', 'inbound-foreign'),
      event('wrong-org-link', 'inbound-a'),
      event('wrong-org-event', 'inbound-a', { organization: other }),
      event('direct', newLead, { type: 'lead' }),
    ],
  };
  const writes = [];
  const notifications = [];
  let workspace = { organization: { id: org }, user: { id: 'sales' }, currentRoles: ['sales'] };
  const setWorkspace = (id, currentRoles = ['sales'], organization = org) => {
    workspace = { organization: { id: organization }, user: { id }, currentRoles };
  };
  class Query {
    constructor(table) { this.table = table; this.filters = []; this.offset = 0; }
    select() { return this; }
    eq(col, val) { this.filters.push(row => row[col] === val); return this; }
    in(col, vals) { this.filters.push(row => vals.includes(row[col])); return this; }
    order(col) { this.sortBy = col; return this; }
    range(first, last) { this.offset = first; this.count = last + 1 - first; return this; }
    limit(count) { this.count = count; return this; }
    update(value) { this.changes = value; return this; }
    insert(value) { this.newRow = value; return this; }
    result() {
      let found = (rows[this.table] ?? []).filter(row => this.filters.every(f => f(row)));
      if (this.sortBy) found.sort((a,b) => String(a[this.sortBy]).localeCompare(String(b[this.sortBy])));
      found = found.slice(this.offset, this.count === undefined ? undefined : this.offset + this.count);
      if (this.changes) {
        found.forEach(row => Object.assign(row, this.changes));
        writes.push({ table: this.table, ids: found.map(row => row.id), method: 'update' });
      }
      if (this.newRow) {
        (rows[this.table] ??= []).push(this.newRow);
        writes.push({ table: this.table, method: 'insert' });
      }
      return found;
    }
    maybeSingle() {
      const data = this.result();
      assert.ok(data.length <= 1, 'expected at most one scoped row');
      return Promise.resolve({ data: data[0] ?? null, error: null });
    }
    then(resolve, reject) { return Promise.resolve({ data: this.result(), error: null }).then(resolve, reject); }
  }
  const db = {from: table => new Query(table)};
  const mocked = {
    '@/lib/supabase/admin': { createAdminSupabaseClient: () => db },
    '@/lib/workspace/auth': { requireWorkspace: async () => workspace },
    '@/lib/notifications/communication-notification-service': { dispatchCommunicationNotification: (...args) => { notifications.push(args); throw new Error('Notification must not run in these tests'); } },
    '@/lib/calendar/invite-delivery': { deliverCalendarInvitations: (...args) => { notifications.push(args); throw new Error('Invitation must not run in these tests'); } },
    '@/lib/calendar/stark-preview-meeting-test': {},
  };
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', compiled)(name => name.startsWith('@/') ? mocked[name] : require(name), mod, mod.exports);
  const list = (id = newLead, entityType = 'lead') => mod.exports.GET(new NextRequest('http://qa.invalid/api/stark/meetings?' + new URLSearchParams({ entityType,entityId: id })));
  const patch = (eventId, id = newLead, action = 'completed', entityType = 'lead') =>
    mod.exports.PATCH(new NextRequest('http://qa.invalid/api/stark/meetings', {
      method: 'PATCH', headers: {'content-type':'application/json'},
      body: JSON.stringify({ eventId, entityType, entityId: id, action, outcome: 'positive' }),
    }));
  return { list, patch, rows, writes, notifications, setWorkspace };
}

test('Lead Detail reads all same-organization linked meetings without duplicating, changing or re-inviting anyone', async () => {
  const {list,rows,writes,notifications} = setup();
  for (let i = 0; i < 103; i++) {
    const id = 'page-' + String(i).padStart(3, '0');
    rows.lead_intake_staging.push(intake(id, newLead));
    rows.calendar_event_links.push(mkLink(id, id));
    rows.calendar_events.push(event(id, id));
  }
  // An individual old intake with more than one page of links is covered too.
  for (let i = 0; i < 103; i++) {
    const id = 'old-' + String(i).padStart(3, '0');
    rows.calendar_event_links.push(mkLink(id, 'inbound-a'));
    rows.calendar_events.push(event(id, 'inbound-a'));
  }
  const result = await list();
  assert.equal(result.status, 200);
  const resultIds = (await result.json()).meetings.map(x => x.id);
  assert.equal(resultIds.length, 211);
  assert.equal(new Set(resultIds).size, resultIds.length);
  for (const known of ['direct','both','linked','peer-owned','preview-only','page-102','old-102']) assert.ok(resultIds.includes(known));
  for (const excluded of ['metadata-mismatch','unrelated','wrong-org-intake','wrong-org-link','wrong-org-event']) assert.ok(!resultIds.includes(excluded));
  assert.deepEqual(writes, []);
  assert.deepEqual(notifications, []);
});

test('old intake owner does not grant access to CRM; former CRM creator does not get newly linked histories', async () => {
  const {list,patch,setWorkspace,writes} = setup();
  assert.equal((await list(peerLead)).status, 404);
  assert.equal((await list('inbound-a', 'inbound_lead')).status, 404);
  setWorkspace('former');
  const directOnly = await list();
  assert.equal(directOnly.status, 200);
  assert.deepEqual((await directOnly.json()).meetings.map(x => x.id).sort(), ['both','direct']);
  assert.equal((await patch('linked')).status, 404);
  setWorkspace('sales', ['sales'], other);
  assert.equal((await list()).status, 500);
  assert.deepEqual(writes, []);
});

test('authorized event owner acts on exactly the inherited meeting; other event owners, wrong links and closed records remain protected', async () => {
  const {patch,rows,writes,notifications,setWorkspace} = setup();
  assert.equal((await patch('unrelated')).status, 404);
  assert.equal((await patch('metadata-mismatch')).status, 404);
  assert.equal((await patch('peer-owned')).status, 403);
  assert.equal((await patch('wrong-org-event')).status, 404);
  assert.equal((await patch('linked')).status, 200);
  assert.equal((await patch('linked')).status, 409);
  const complete = rows.calendar_events.find(x => x.id === 'linked');
  assert.equal(complete.meeting_metadata.meeting_status, 'completed');
  assert.equal(complete.meeting_metadata.entity_id, 'inbound-a');
  assert.equal(rows.calendar_event_links.filter(x => x.event_id === 'linked').length, 1);
  assert.equal(rows.lead_activities[0].lead_id, newLead);
  assert.deepEqual(writes, [{table:'calendar_events',ids:['linked'],method:'update'},{table:'lead_activities',method:'insert'}]);
  assert.deepEqual(notifications, []);
  setWorkspace('manager', ['manager']);
  assert.equal((await patch('peer-owned')).status, 200);
});

test('the original preview-only calendar guard also applies from Lead Detail', async () => {
  const {patch,writes} = setup();
  const previous = process.env.VERCEL_ENV;
  try {
    process.env.VERCEL_ENV = 'production';
    assert.equal((await patch('preview-only')).status, 403);
    assert.deepEqual(writes, []);
    process.env.VERCEL_ENV = 'preview';
    const result = await patch('preview-only');
    assert.equal(result.status, 200);
    assert.equal((await result.json()).testNotification, true);
  } finally {
    if (previous === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previous;
  }
});
