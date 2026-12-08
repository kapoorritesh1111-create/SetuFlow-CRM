import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = path => readFileSync(path, 'utf8');
const page = source('src/app/(app)/leads/inbound/page.tsx');

test('inbound opens on inbox on small screens, with addressable conversation and details', () => {
  assert.match(page, /const mobilePane = !requestedId \? 'inbox' : searchParams\.panel === 'details' \? 'details' : 'chat'/);
  assert.match(page, /review: row\.id, panel: undefined/);
  assert.match(page, /aria-label="Inbox"/);
  assert.match(page, /aria-label="Conversation"/);
  assert.match(page, /aria-label="Customer details"/);
  assert.ok(page.indexOf('<InboundConversationPanel threadFirst') < page.indexOf('<SalesMessageComposer compact'));
  assert.match(page, /key=\{selected\.id \+ ':meeting'\}.*entityType="inbound_lead" entityId=\{selected\.id\}/);
  assert.match(page, /action=\{createStarkInteraktLeadOverride\}/);
});

test('quick search keeps filters and uses the same server-scoped inbox read', () => {
  assert.match(page, /inboxScope: searchParams\.inbox/);
  for (const label of ['My Inbox', 'Team Inbox', 'Unassigned', 'Reconnect', 'Follow-ups']) {
    assert.ok(page.includes(label), label);
  }
  assert.match(page, /\['view','inbox','queue','provider','columns','status','guru','source','owner','sort'\]/);
  assert.match(page, /aria-label="Search inbound by name, company or phone"/);
  const reads = source('src/features/integrations/interakt/inbound-workspace.ts');
  assert.match(reads, /canSeeAll && input\.inboxScope === 'unassigned'/);
  assert.match(reads, /canSeeAll && input\.inboxScope === 'mine' \? workspace\.user\.id : scopedUserId/);
  assert.match(reads, /unassignedOnly && !inboxFacets/);
});
