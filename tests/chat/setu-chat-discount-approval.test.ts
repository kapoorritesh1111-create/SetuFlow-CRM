import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isSetuChatDiscountApprovalsPreview } from '../../src/features/setu-chat/discount-approval-contract';

const source = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const sql = source('supabase/migrations/20261221203000_s52_chat_discount_approval_cards.sql');
const api = source('src/app/api/setu-chat/discount-approvals/route.ts');
const service = source('src/features/setu-chat/discount-approval.server.ts');
const builder = source('src/features/packaging/server/stark-named-discount-actions.ts');
const ui = source('src/features/setu-chat/discount-approval-ui.tsx');

test('requires both feature flags and preview environment', () => {
  assert.equal(isSetuChatDiscountApprovalsPreview('preview','1','1'), true);
  for (const env of ['production','development']) assert.equal(isSetuChatDiscountApprovalsPreview(env,'1','1'), false);
  assert.equal(isSetuChatDiscountApprovalsPreview('preview','0','1'), false);
  assert.equal(isSetuChatDiscountApprovalsPreview('preview','1','0'), false);
});

test('card presentation is service-only and tied to the exact existing decision', () => {
  assert.match(sql, /id uuid primary key references public\.stark_quote_discount_decisions\(id\)/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on public\.stark_chat_discount_cards from public, anon, authenticated, service_role/);
  assert.match(sql, /source_fingerprint=p_fingerprint and d\.approval_cap=public\.app_stark_discount_cap\(p_org\) and d\.status='pending'/);
  assert.match(sql, /on conflict \(id\) do nothing;\s*v_first:=found/);
  assert.match(sql, /if v_request\.requested_by is distinct from p_actor/);
  assert.doesNotMatch(sql, /insert into public\.chat_messages|stark_quote_issuances|customer_review_token|update public\.stark_quote_discount_decisions/);
});

test('quote and reviewer checks occur for reads and decisions; input contains no actor or fingerprint', () => {
  assert.match(service, /member\.is_active !== true \|\| member\.is_internal_support !== false/);
  assert.match(service, /ctx\.user\.from\('quotes'\)/);
  assert.match(service, /ctx\.user\.from\('leads'\)/);
  assert.match(service, /await assertQuoteVisible\(ctx, card\.quote_id, card\.lead_id\)/);
  assert.match(service, /p_org: STARK_CHAT_ORG, p_card: cardId, p_actor: ctx\.id, p_command: command/);
  assert.match(sql, /a\.organization_id=c\.organization_id and a\.user_id=c\.reviewer_id/);
  assert.match(sql, /app_stark_quote_discount_review\(p_org,v_card\.quote_id,v_card\.lead_id,p_actor,p_command,v_decision\.source_fingerprint\)/);
  assert.match(sql, /v_decision\.status=v_target and v_decision\.decided_by=p_actor then return v_decision\.status/);
  assert.match(api, /request\.headers\.get\('origin'\) !== request\.nextUrl\.origin/);
  assert.match(api, /private, no-store/);
});

test('approved status comes from the saved decision, not chat text or optimistic UI', () => {
  assert.match(ui, /await change\(visible\.id, command\);/);
  assert.match(ui, /Approved for this version/);
  assert.match(ui, /does not send the quote to the customer/);
  assert.match(builder, /command==='request-chat'/);
  assert.match(builder, /params.set\('chatApproval',card.id\)/);
  assert.match(service, /getDiscountApprovalReceiptHref/);
  assert.match(service, /if \(row\.first_post === true\)/);
  assert.doesNotMatch(service, /sendCanonicalQuote|issueStarkQuote|app_decide_quote_approval_tx/);
});
