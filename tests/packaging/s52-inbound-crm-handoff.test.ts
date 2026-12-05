import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

test('Inbound hands meetings to CRM without scheduling or converting in the Inbound modal', () => {
  const inbound = read('src/features/integrations/interakt/components/inbound-follow-up-card.tsx');
  assert.match(inbound, /\/leads\/meetings\?inbound=/);
  assert.doesNotMatch(inbound, /<StarkMeetingPanel|createStarkInteraktLeadOverride/);
  const page = read('src/app/(app)/leads/meetings/page.tsx');
  assert.match(page, /<InboundCrmMeetingHandoff inquiryId=\{searchParams.inbound\} canWork=\{canWork\}/);
  const handoff = read('src/features/sales-meetings/InboundCrmMeetingHandoff.tsx');
  assert.match(handoff, /canWork \? await readExactActiveInboundInquiry\(inquiryId\) : null/);
  assert.match(handoff, /if \(!inquiry\) return/);
  assert.match(handoff, /<StarkMeetingPanel entityType="inbound_lead" entityId=\{inquiry.id\}/);
  assert.doesNotMatch(handoff, /createStarkInteraktLeadOverride/);
});
