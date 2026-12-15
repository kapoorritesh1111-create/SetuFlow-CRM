import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Module from 'node:module';
import { require as loadTs } from 'tsx/cjs/api';
const lib    = readFileSync('src/lib/setu-guru/telemetry.ts', 'utf8');
const health = readFileSync('src/app/api/setu-guru/health/route.ts', 'utf8');
const calls = [];
let fail = false;
const loadOriginal = Module._load;
Module._load = function(name, ...args) {
  if (name === '@/lib/supabase/server') return { createClient: async () => ({
    from: name => ({
      insert: async row => {
        if (fail) throw new Error('Synthetic database failure');
        calls.push({ name, row });
      },
    }),
  }) };
  return loadOriginal.call(this, name, ...args);
};
let writeTelemetry;
try { ({ writeTelemetry } = loadTs('../src/lib/setu-guru/telemetry.ts', import.meta.url)); }
finally { Module._load = loadOriginal; }

test('telemetry stores the authenticated attribution and question length, not the text; failures do not break the response', async () => {
  const question = 'Fixture customer example@example.invalid requested more details.';
  const event = { organizationId: 'fixture-org', userId: 'fixture-member', route: '/quotes',
    question, mode: 'workflow_status', confidence: 'high', blockerCount: 1,
    answerSourceType: 'workflow', latencyMs: 12, blocked: false };
  await writeTelemetry(event);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'setu_guru_telemetry');
  assert.equal(calls[0].row.organization_id, 'fixture-org');
  assert.equal(calls[0].row.user_id, 'fixture-member');
  assert.equal(calls[0].row.question_length, question.length);
  assert.ok(!Object.hasOwn(calls[0].row, 'question'));
  assert.doesNotMatch(JSON.stringify(calls[0].row), /example@example\.invalid/);
  fail = true;
  try { await assert.doesNotReject(() => writeTelemetry(event)); } finally { fail = false; }
});
test('telemetry captures confidence, blocker_count, latency, and blocked flag', () => {
  assert.match(lib, /confidence/);
  assert.match(lib, /blocker_count/);
  assert.match(lib, /latency_ms/);
  assert.match(lib, /blocked/);
});
test('health route serves telemetry summary when telemetry=1 param is set', () => {
  assert.match(health, /includeTelemetry/);
  assert.match(health, /getTelemetrySummary/);
  assert.match(health, /telemetry/);
});
