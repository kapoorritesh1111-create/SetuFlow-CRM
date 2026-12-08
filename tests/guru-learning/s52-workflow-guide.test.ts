import test from 'node:test';
import assert from 'node:assert/strict';
import { findSprint52WorkflowGuide } from '../../src/lib/setu-guru/s52-workflow-guide';
import { readGuruLearningAnswer } from '../../src/features/setu-guru/guru-learning-client';

test('existing Sprint 52 prompts keep versioned workflow answers', () => {
  for (const [question, expected] of [
    ['How do I create a lead from an inbound conversation?', 'Create Lead'],
    ['Where do I see messages after conversion?', 'Communications'],
    ['How do I schedule a meeting?', 'Schedule meeting'],
    ['How can I start a Quick Quote?', 'Quotes tab'],
    ['Where can I download a quote PDF with a QR code?', 'secure online quotation'],
    ['When is a lead Won?', 'linked order'],
    ['How do I filter reports by date?', 'Report period'],
    ['How do I start my morning owner review?', 'Mobile Home'],
    ['How do I teach Guru?', 'redacted answer'],
  ]) {
    const result = findSprint52WorkflowGuide(question);
    assert.ok(result?.answer.includes(expected), question);
    assert.equal(result?.citation.version, 2, question);
    assert.deepEqual(readGuruLearningAnswer(result), result, question);
  }
});

test('natural Stark workflow questions select the correct, bounded source', () => {
  const prompts: Array<[string, string, string]> = [
    ['I cannot identify what changes have been made so far in inbound.', 'Inbound Work Center: what changed', 'next action'],
    ['How do I convert this inbound message to a lead?', 'Inbound to CRM and existing linked leads', 'Open linked CRM lead'],
    ['A conversation is already linked. How do I find its existing lead?', 'Inbound to CRM and existing linked leads', 'Open linked CRM lead'],
    ['Where can I find the existing linked lead?', 'Inbound to CRM and existing linked leads', 'instead of making a duplicate'],
    ['Can we add a meeting or phone conversation here?', 'Launch a call, log a phone conversation, or book a meeting', 'Log call'],
    ['We can add meeting/ phone conversation here.', 'Launch a call, log a phone conversation, or book a meeting', 'Schedule meeting'],
    ['How does a salesperson launch a call from inbound?', 'Launch a call, log a phone conversation, or book a meeting', 'device dialer'],
    ['Where did my WhatsApp messages and notes go after reassignment?', 'Lead Notes and linked customer history', 'assigned-only'],
    ['Where did the remarks from the imported spreadsheet go?', 'Lead Notes and linked customer history', 'remarks saved during import'],
    ['What do I do when the WhatsApp 24-hour window closes?', 'WhatsApp reply window and Reconnect', 'A new customer reply'],
    ['How do I reopen an expired Interakt chat?', 'WhatsApp reply window and Reconnect', 'approved template'],
    ['Why is the assignee different in Interakt and Setu?', 'Interakt and Setu assignment or message mismatch', 'last visible assignment time'],
    ['Why is the message sequence different in Interakt and CRM?', 'Interakt and Setu assignment or message mismatch', 'message timestamps'],
    ['How do I reassign an inbound inquiry to another salesperson?', 'Lead and inbound assignment', 'separate ownership'],
    ['I cannot find my lead after reassignment.', 'Lead and inbound assignment', 'assigned-only'],
    ['How can I turn a Quick Quote into a quotation from my lead?', 'Quick Quote and saved CRM quotations', 'current version'],
    ['Can I send the quote since I did not change the standard pricing?', 'Standard pricing and required quote approvals', 'does not by itself require'],
    ['Does an unchanged standard quotation need pricing approval?', 'Standard pricing and required quote approvals', 'In review label alone'],
    ['Can I get a customer QR without sending or on a real protected preview quote?', 'Quotation PDF, secure QR, and revised versions', 'only for TEST records'],
    ['How do I share a revised quote without using the old PDF?', 'Quotation PDF, secure QR, and revised versions', 'share the current version'],
    ['How do I turn the accepted customer quote into an order and mark the lead Won?', 'Order handoff and the Won milestone', 'linked order'],
    ['Does an accepted quote count as a Won lead before an order exists?', 'Order handoff and the Won milestone', 'even accepting a quote'],
    ['Where can I find an inbound and field sales report to audit work by salesperson?', 'Reports: dates, comparisons, and exports', 'event actor'],
    ['How do I compare last month with the same month last year and download a PDF?', 'Reports: dates, comparisons, and exports', 'Year over year'],
    ['Can I filter a report by employee, provider, and product family and export Excel?', 'Reports: dates, comparisons, and exports', 'Recorded employee'],
    ['Can I filter for a rep, service family and no response, and export to Excel?', 'Reports: dates, comparisons, and exports', 'No response is not a general inquiry-status filter'],
    ['What should I check on the print proof before approval?', 'Artwork and the exact proof version', 'proof version'],
    ['Do we need a new proof for the customer’s revised artwork?', 'Artwork and the exact proof version', 'upload a new version'],
    ['How do I tag @Support in Sales and who is notified?', 'Setu Chat: Support mentions, replies, and phone alerts', '@Support group'],
    ['Where can I find chat mentions and how do I turn on iPhone push notifications?', 'Setu Chat: Support mentions, replies, and phone alerts', 'Home Screen'],
    ['How can I ask Akshay in a private DM?', 'Private expert questions and Teach Guru', 'Private questions'],
  ];
  for (const [question, title, safeDetail] of prompts) {
    const found = findSprint52WorkflowGuide(question);
    assert.equal(found?.citation.title, title, question);
    assert.ok(found?.answer.includes(safeDetail), question);
  }
});

test('workflow help does not answer live counts, record lookups, commercial facts, or action requests', () => {
  for (const question of [
    'What is the current quote status?', 'Send Q-20969', 'Why is the QR missing on Q-20969?',
    'What HSN do I use?', 'What is the unit price?', 'What is GST?',
    'How many leads are Won this month?', 'How many inbound inquiries did I qualify yesterday?',
    'How did my sales team perform last month?', 'How do I export all reports?',
    '@Support', '@Akshay', 'Follow up with this lead', 'Reassign this customer to Support now.',
    'Send the PDF with a customer QR now.', 'Mark this lead as Won.', 'Can I see the payment QR on this quote?',
    'Where is the quote for buyer@example.invalid?', 'How do I look up order SF-O-261208-001?',
  ]) {
    assert.equal(findSprint52WorkflowGuide(question), null, question);
  }
});

test('workflow acceptance separates failed calls, inbound meetings, and private lead notes', () => {
  const calls = findSprint52WorkflowGuide('I called and nobody picked up. Does that count as a completed customer interaction or clear WhatsApp Reply Now? How do I arrange a meeting while the inquiry is still in Inbound?');
  assert.match(calls?.answer ?? '', /call attempt, not a connected customer conversation/);
  assert.match(calls?.answer ?? '', /does not clear WhatsApp Reply Now/);
  assert.match(calls?.answer ?? '', /Arrange meeting in CRM/);
  assert.match(calls?.answer ?? '', /does not automatically create a CRM lead/);
  const notes = findSprint52WorkflowGuide('Where do I see the exhibition feedback from the two feedback columns if the lead was delegated to me?');
  assert.match(notes?.answer ?? '', /Imported \/ System Notes/);
  assert.match(notes?.answer ?? '', /columns I, J and K, if it was included/);
  assert.match(notes?.answer ?? '', /not in the shared Guru knowledge base/);
});
