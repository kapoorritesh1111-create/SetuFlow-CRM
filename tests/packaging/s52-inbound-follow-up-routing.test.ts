import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (name: string) => readFileSync(new URL('../../' + name, import.meta.url), 'utf8');

test('one selected inquiry owns its follow-up trigger and popup locally', () => {
  const ui = src('src/app/(app)/leads/inbound/page.tsx');
  const card = src('src/features/integrations/interakt/components/inbound-follow-up-card.tsx');
  assert.equal((ui.match(/<InboundFollowUpCard\b/g) ?? []).length,1);
  assert.match(ui, /<InboundFollowUpCard key=\{selected\.id\}/);
  assert.doesNotMatch(ui, /<InboundFollowUpTrigger/);
  assert.doesNotMatch(card, /stark:open-follow-up/);
  assert.match(card, /aria-haspopup="dialog"/);
  assert.match(card, /modalOpen && typeof document !== 'undefined' \? createPortal/);
});

test('off-page inquiry resolves scheduled follow-up only after existing tenant and assignment checks', () => {
  const workspace = src('src/features/integrations/interakt/inbound-workspace.ts');
  const lookup = workspace.split('export async function readExactActiveInboundInquiry')[1]?.split('export async function readLinkedInboundHistory')[0];
  assert.ok(lookup);
  const verified = lookup.indexOf('if (error || !row');
  const supportingRead = lookup.indexOf("(db as any).from('inbound_follow_ups')");
  assert.ok(verified >= 0 && supportingRead > verified);
  assert.match(lookup, /\.eq\('organization_id', workspace\.organization\.id\)/);
  assert.match(lookup, /\.eq\('inbound_staging_id', row\.id\)/);
  assert.match(lookup, /followUpQuery\.eq\('assigned_user_id', assignedUserId\)/);
  assert.match(lookup, /follow_up_unavailable: followUpUnavailable/);
});
