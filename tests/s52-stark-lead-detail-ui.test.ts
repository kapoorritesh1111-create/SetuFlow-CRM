import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStarkLeadCurrentQuote } from '../src/features/leads/canonical/stark-lead-current-quote';

test('an older offer touched later does not eclipse the latest revision on Lead Detail', () => {
  const original = { id: 'original', status: 'rejected', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-08T12:00:00Z' };
  const revision = { id: 'revision', status: 'pending_approval', created_at: '2026-12-08T00:00:00Z', updated_at: '2026-12-08T00:00:00Z' };
  const quotes = Object.freeze([original, revision]);
  assert.equal(getStarkLeadCurrentQuote(quotes), revision);
  assert.deepEqual(quotes, [original, revision]);
  assert.equal(getStarkLeadCurrentQuote([revision, original]), revision);
});

test('legacy records with no creation date fall back to a valid update date', () => {
  const older = { id: 'older', created_at: '2026-12-01T00:00:00Z' };
  const undated = { id: 'undated', created_at: '' };
  const newerLegacy = { id: 'legacy', created_at: null, updated_at: '2026-12-02T00:00:00Z' };
  assert.equal(getStarkLeadCurrentQuote([older, undated, newerLegacy]), newerLegacy);
  assert.equal(getStarkLeadCurrentQuote([]), null);
});

test('equal dates yield the same current revision regardless of fetch order', () => {
  const a = { id: 'a', created_at: '2026-12-01T00:00:00Z' };
  const b = { id: 'b', created_at: '2026-12-01T00:00:00Z' };
  assert.equal(getStarkLeadCurrentQuote([a, b]), b);
  assert.equal(getStarkLeadCurrentQuote([b, a]), b);
});
