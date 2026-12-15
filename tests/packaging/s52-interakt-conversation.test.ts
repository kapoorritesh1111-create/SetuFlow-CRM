import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeUnavailableInteraktQuotes, INTERAKT_CONTEXT_GAP, interaktReferenceIsFromCustomer, reconcileInteraktConversation } from '../../src/features/integrations/interakt/conversation-reconciliation';

const phone = '+91 55555 01010';
const scope = new Map([['inquiry', phone], ['elsewhere', phone]]);
const row = (id: string, patch: Record<string, unknown> = {}) => ({
  id, intake_id: 'inquiry', provider: 'interakt', external_message_id: id,
  event_type: 'message_received', direction: 'inbound', message_text: 'Same answer', ...patch,
});
const quote = (id: string, ref: string, from = phone) => row(id, { message_payload: { message_context: { id: ref, from } } });
const gap = (ref: string) => row('gap:'+ref, { event_type: INTERAKT_CONTEXT_GAP, external_message_id: 'interakt-context-gap:'+ref, message_text: 'Legacy inferred outbound placeholder' });

test('four customer-sender references do not become four outbound messages or collapse real repeated replies', () => {
  const refs = ['one', 'two', 'three', 'four'];
  const replies = refs.map(ref => quote('reply:'+ref, ref));
  const actual = reconcileInteraktConversation([...refs.map(gap), ...replies, replies[0], quote('another reply', 'one')], scope);
  assert.deepEqual(actual.messages.map(x => x.id), [...replies.map(x => x.id), 'another reply']);
  assert.equal(actual.unresolvedQuotes, 4);
  assert.equal(actual.customerQuotes, 4);
  const caption = describeUnavailableInteraktQuotes(actual.unresolvedQuotes, actual.customerQuotes);
  assert.match(caption, /4 quoted messages are missing/);
  assert.match(caption, /customer’s number/);
  assert.doesNotMatch(caption, /sent|outbound/i);
});

test('exact loaded message and workflow prompt resolve references; wrong intake or provider cannot', () => {
  const actual = reconcileInteraktConversation([
    gap('matches'), quote('reply', 'matches'), row('matches'),
    quote('answer','question'), row('workflow-question:question',{event_type:'workflow_prompt',direction:'outbound'}),
    quote('remaining','other'), row('other',{intake_id:'elsewhere'}),
    quote('provider','another'), row('another',{provider:'indiamart'}),
    quote('still-missing','empty'), row('empty',{message_text:''}),
  ], scope);
  assert.equal(actual.unresolvedQuotes, 3);
  assert.equal(actual.customerQuotes, 3);
});

test('sender attribution requires the same full number; unresolved legacy metadata proves no direction', () => {
  assert.equal(interaktReferenceIsFromCustomer('915555501010',phone),true);
  assert.equal(interaktReferenceIsFromCustomer('5555501010',phone),false);
  assert.equal(interaktReferenceIsFromCustomer('other 915555501010',phone),false);
  const actual = reconcileInteraktConversation([gap('legacy'), quote('future','new','+91 55555 02020')], scope);
  assert.equal(actual.unresolvedQuotes,2);
  assert.equal(actual.customerQuotes,0);
  assert.equal(actual.messages.length,1);
});
