import assert from 'node:assert/strict';
import test from 'node:test';
import { recordedInboundOperatorReply } from '../../src/features/integrations/interakt/actionable-queue';
import { saveInteraktOutboundEvidence } from '../../src/features/integrations/interakt/outbound-message-evidence';

const org = 'fictional-stark', intake = 'fixture-inquiry', providerId = 'fixture-provider-message';
const actor = 'fictional-sales-user';
const at = (minute: number) => new Date(Date.UTC(2026, 11, 8, 12, minute)).toISOString();
const scope = { organization_id: org, intake_id: intake, provider: 'interakt' as const, external_message_id: providerId, direction: 'outbound' as const };
const callback = JSON.stringify({ source: 'setu_flow_inbound_sales', intake_id: intake, actor_user_id: actor });
const original = {
  ...scope, event_type: 'message_api_send_requested', actor_type: 'agent', actor_name: 'Synthetic Sales',
  message_type: 'Text', message_text: 'Synthetic quote follow-up', message_payload: { mode: 'free_text' }, media_url: null,
  sent_at: at(0), status: 'sent' as const, callback_data: callback, updated_at: at(0),
};
const receipt = (status: 'sent' | 'delivered' | 'read' | 'failed', minute: number) => ({
  ...scope, event_type: 'message_api_' + status, actor_type: 'agent', actor_name: null, message_type: null, message_text: '',
  message_payload: { transport: status }, callback_data: null, sent_at: at(minute), updated_at: at(minute), status,
  delivered_at: status === 'delivered' ? at(minute) : null, read_at: status === 'read' ? at(minute) : null,
  failed_at: status === 'failed' ? at(minute) : null,
});

function fixture() {
  const rows: any[] = [];
  let beforeUpdate: (() => void | Promise<void>) | undefined;
  return {
    rows,
    race(action: () => void | Promise<void>) { beforeUpdate = action; },
    from(table: string) {
      assert.equal(table, 'lead_intake_messages');
      const predicates: Array<[string, unknown]> = [];
      let update: Record<string, unknown> | null = null, insert: Record<string, unknown> | null = null;
      const query = {
        eq(key: string, value: unknown) { predicates.push([key,value]); return query; },
        is(key: string, value: unknown) { predicates.push([key,value]); return query; },
        select() { return query; },
        update(values: Record<string, unknown>) { update = values; return query; },
        upsert(values: Record<string, unknown>, opts: {onConflict: string; ignoreDuplicates: boolean}) {
          assert.deepEqual(opts, { onConflict: 'organization_id,provider,external_message_id', ignoreDuplicates: true });
          insert = values; return query;
        },
        async maybeSingle() {
          if (insert) {
            if (rows.some(row => ['organization_id','provider','external_message_id'].every(key => row[key] === insert?.[key]))) return { data: null };
            const row = { ...insert, id: 'fixture-id' };
            rows.push(row);
            return { data: row };
          }
          if (update && beforeUpdate) { const f = beforeUpdate; beforeUpdate = undefined; await f(); }
          const row = rows.find(item => predicates.every(([key,value]) => item[key] === value));
          if (row && update) Object.assign(row,update);
          return { data: row ? { ...row } : null };
        },
      };
      return query;
    },
  };
}

test('sparse and stale callbacks do not erase sender, body, or send time, or downgrade Read', async () => {
  const db = fixture();
  await saveInteraktOutboundEvidence(db, original, true);
  await saveInteraktOutboundEvidence(db, receipt('read',5), false);
  await saveInteraktOutboundEvidence(db, receipt('delivered',3), false);
  await saveInteraktOutboundEvidence(db, receipt('sent',1), false);
  await saveInteraktOutboundEvidence(db, receipt('failed',6), false);
  const [row] = db.rows;
  assert.equal(db.rows.length,1);
  assert.equal(row.status,'read'); assert.equal(row.actor_name,original.actor_name);
  assert.equal(row.message_text,original.message_text); assert.deepEqual(row.message_payload,original.message_payload);
  assert.equal(row.sent_at,at(0)); assert.equal(row.delivered_at,at(3)); assert.equal(row.read_at,at(5));
  assert.deepEqual(recordedInboundOperatorReply(row),{userId:actor,at:at(0),messageId:providerId});
});

test('receipt-before-app and concurrent delivery retries keep the confirmed status and exact authored send', async () => {
  const db = fixture();
  await saveInteraktOutboundEvidence(db, receipt('delivered',2), false);
  assert.equal(recordedInboundOperatorReply(db.rows[0]),null);
  db.race(() => saveInteraktOutboundEvidence(db, receipt('read',3), false));
  await saveInteraktOutboundEvidence(db, original, true);
  const [row] = db.rows;
  assert.equal(db.rows.length,1);
  assert.equal(row.status,'read'); assert.equal(row.sent_at,at(0)); assert.equal(row.read_at,at(3));
  assert.equal(row.message_text,original.message_text); assert.equal(row.callback_data,callback);
  assert.ok(recordedInboundOperatorReply(row));
  await assert.rejects(saveInteraktOutboundEvidence(db,{ ...receipt('read',4), intake_id:'different-inquiry' },false),/does not match/);
  assert.equal(row.intake_id,intake);
});

test('a failed send stays out of the verified reply count until real delivery arrives', async () => {
  const db = fixture();
  await saveInteraktOutboundEvidence(db,original,true);
  await saveInteraktOutboundEvidence(db,receipt('failed',2),false);
  await saveInteraktOutboundEvidence(db,receipt('sent',3),false);
  assert.equal(db.rows[0].status,'failed');
  assert.equal(recordedInboundOperatorReply(db.rows[0]),null);
  await saveInteraktOutboundEvidence(db,receipt('delivered',4),false);
  assert.equal(db.rows[0].status,'delivered');
  assert.ok(recordedInboundOperatorReply(db.rows[0]));
});
