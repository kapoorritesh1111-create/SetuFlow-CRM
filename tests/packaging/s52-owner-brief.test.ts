import assert from 'node:assert/strict';
import test from 'node:test';
import { canOpenStarkOwnerBrief, ownerBriefPeriod } from '../../src/features/packaging-intelligence/owner-brief';
const stark = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
test('owner brief never grants other tenants or non-admin access', () => {
  assert.equal(canOpenStarkOwnerBrief(stark, true), true);
  assert.equal(canOpenStarkOwnerBrief(stark, false), false);
  assert.equal(canOpenStarkOwnerBrief('3327b9a7-aadb-44b0-9793-30c4045d3c92', true), false);
  assert.equal(canOpenStarkOwnerBrief(undefined, true), false);
});
test('brief accepts only safe period presets and defaults to the last complete week', () => {
  for (const input of [undefined, ['today'], 'all_time', 'custom']) assert.equal(ownerBriefPeriod(input), 'last_week');
  assert.equal(ownerBriefPeriod('today'), 'today');
  assert.equal(ownerBriefPeriod('yesterday'), 'yesterday');
});
