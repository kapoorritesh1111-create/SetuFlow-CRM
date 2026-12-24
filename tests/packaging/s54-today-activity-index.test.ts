import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildTodayLayerState } from '../../src/features/workspace/today';

test('Today filter retains inbound flag and last activity independently of missing timestamps and case', () => {
  const leads = ['a','b','c'].map(id=>({id, company_name:id,lead_type:'buyer' as const,updated_at:'2026-12-01T00:00:00Z'}));
  const activities = [{lead_id:'a',kind:'INBOUND_mail',occurred_at:null},{lead_id:'b',kind:'outbound',occurred_at:'2026-12-24T01:00:00Z'},{lead_id:'a',kind:'outbound',occurred_at:'2026-12-23T00:00:00Z'},{lead_id:'unrelated',kind:'inbound',occurred_at:'2026-12-24T00:00:00Z'}];
  const state = buildTodayLayerState({mode:'buyers',activeFilter:'needs-reply',nowIso:'2026-12-24T03:00:00Z',leads,activities});
  assert.deepEqual(state.filteredLeadIds,['a']);
  assert.equal(state.counts.needsReply,1);
  assert.equal(state.items.find(row=>row.leadId==='a')?.waitingSince,'2026-12-23T00:00:00Z');
  assert.equal(state.items.find(row=>row.leadId==='b')?.flags.needsReply,false);
});

test('activity row reads stay linear across 918 leads and 6476 activity rows', () => {
  let leadIdReads=0;
  const leads=Array.from({length:918},(_,i)=>({id:String(i),company_name:String(i),lead_type:'buyer' as const}));
  const activities=Array.from({length:6476},(_,i)=>({get lead_id(){leadIdReads++;return String(i%918)},kind:'outbound',occurred_at:'2026-12-24T00:00:00Z'}));
  const state=buildTodayLayerState({mode:'buyers',nowIso:'2026-12-24T03:00:00Z',leads,activities});
  assert.equal(state.items.length,918);
  assert.equal(state.counts.needsReply,0);
  assert.ok(leadIdReads<=3*activities.length, String(leadIdReads));
});
