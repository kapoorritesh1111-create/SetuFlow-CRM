import { test } from 'node:test';
import assert from 'node:assert/strict';
import { starkLeadActivityDisplay } from '../src/lib/stark-lead-activity-display';

const marker = '<!-- SETU_LEAD_WORKFLOW:{"qualificationStatus":"not_started"}-->';
test('system activity preserves the readable message and removes workflow state from all displayed fields', () => {
  assert.deepEqual(starkLeadActivityDisplay({
    channel: 'system', direction: 'internal',
    body: 'Interested in service family: 3 Side Seal Pouches ' + marker,
    subject: 'Qualification ' + marker,
  }), { body: 'Interested in service family: 3 Side Seal Pouches', subject: 'Qualification' });
});
test('marker-only body falls back to readable internal summary', () => {
  assert.deepEqual(starkLeadActivityDisplay({
    channel: 'note', direction: 'internal', body: marker, summary: 'Discussed packaging ' + marker,
  }), { body: 'Discussed packaging', subject: null });
});
test('customer correspondence is not rewritten', () => {
  for (const direction of ['inbound', 'outbound']) {
    const source = { channel: 'whatsapp', direction, body: ' exact customer wording ' + marker, subject: 'Original subject' };
    assert.deepEqual(starkLeadActivityDisplay(source), { body: source.body, subject: source.subject });
  }
});
