import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  classifyInboundAction, type InboundActionInput, type InboundActionMessage,
} from '../../src/features/integrations/interakt/actionable-queue';

const ORG = 'fixture-org';
const ID = 'fixture-intake';
const NOW = '2026-12-05T12:00:00Z';
const YESTERDAY = '2026-12-04T12:00:00Z';
const OPEN = '2026-12-05T02:00:00+05:30';
const AFTER_CUSTOMER = '2026-12-05T03:00:00+05:30';
const NEW_INBOUND = '2026-12-05T04:00:00+05:30';

function customer(id = 'in', extra: Partial<InboundActionMessage> = {}): InboundActionMessage {
  return {
    organization_id: ORG, intake_id: ID, id, provider: 'interakt', external_message_id: id,
    direction: 'inbound', actor_type: 'customer', event_type: 'message_received',
    message_type: 'Text', status: 'received', received_at: OPEN, ...extra,
  };
}

function outbound(id = 'out', extra: Partial<InboundActionMessage> = {}): InboundActionMessage {
  return {
    organization_id: ORG, intake_id: ID, id, provider: 'interakt', external_message_id: id,
    direction: 'outbound', actor_type: 'agent', event_type: 'message_api_delivered',
    message_type: 'Text', status: 'delivered', sent_at: AFTER_CUSTOMER,
    callback_data: JSON.stringify({source:'setu_flow_inbound_sales',intake_id:ID,actor_user_id:'fixture-user'}),
    ...extra,
  };
}

function run(messages: InboundActionMessage[], extra: Partial<InboundActionInput> = {}) {
  return classifyInboundAction({
    nowUtc: NOW, organizationId: ORG, intake: {id:ID,organization_id:ORG,intake_status:'new'},
    messages, coverage: 'complete', ...extra,
  });
}

test('classifies a genuine direct WhatsApp receipt, independent of the legacy reply flag', () => {
  const open = run([customer()], {intake:{id:ID,organization_id:ORG,intake_status:'new',needs_reply:false}});
  assert.equal(open.queue,'reply_now');
  assert.equal(open.reason,'customer_waiting_open_window');
  assert.equal(open.whatsappReplyWindowOpen,true);
  assert.equal(open.latestCustomerMessageAt,'2026-12-04T20:30:00.000Z');
  const noMessage = run([], {intake:{id:ID,organization_id:ORG,intake_status:'new',needs_reply:true}});
  assert.equal(noMessage.queue,'waiting');
  assert.equal(noMessage.whatsappReplyWindowOpen,false);
});

test('uses the actual half-open 24-hour WhatsApp service window, not staging or marketplace evidence', () => {
  const boundary = run([customer('in',{received_at:YESTERDAY})]);
  assert.equal(boundary.queue,'follow_up');
  assert.equal(boundary.reason,'customer_waiting_closed_window');
  assert.equal(boundary.whatsappReplyWindowOpen,false);
  assert.equal(run([customer('in',{received_at:'2026-12-04T12:00:00.001Z'})]).queue,'reply_now');
  const marketplace = run([customer('market',{provider:'indiamart',event_type:'indiamart_enquiry',message_type:'Enquiry'})]);
  assert.equal(marketplace.queue,'follow_up');
  assert.equal(marketplace.reason,'marketplace_enquiry');
  assert.equal(marketplace.whatsappReplyWindowOpen,false);
  assert.equal(run([customer('future',{received_at:'2026-12-05T12:00:01Z'})]).whatsappReplyWindowOpen,false);
  assert.equal(run([customer('undated',{received_at:null})]).queue,'review');
});

test('structured workflow choices and bot prompts do not themselves need human reply', () => {
  const flow = customer('button',{message_type:'InteractiveButtonReply'});
  const auto = outbound('flow-prompt',{actor_type:'bot',event_type:'workflow_prompt',message_type:'WorkflowPrompt'});
  const only = run([flow,auto]);
  assert.equal(only.queue,'waiting');
  assert.equal(only.reason,'workflow_or_automation_only');
  assert.equal(only.whatsappReplyWindowOpen,true);
  assert.equal(only.latestCustomerMessageAt,null);
  assert.equal(run([customer(),auto]).queue,'reply_now');
  const recentButton = customer('new-button',{received_at:OPEN,message_type:'InteractiveFlowReply'});
  assert.equal(run([customer('old',{received_at:YESTERDAY}),recentButton]).queue,'reply_now');
  const automatedText = customer('machine',{verifiedKind:'workflow_only'});
  assert.equal(run([automatedText]).queue,'waiting');
});

test('proven human reply changes action, newer customer reopens it, failed sends never clear it', () => {
  const answered = run([customer(),outbound()]);
  assert.equal(answered.queue,'waiting');
  assert.equal(answered.reason,'human_reply_already_sent');
  assert.equal(answered.latestHumanReplyAt,'2026-12-04T21:30:00.000Z');
  assert.equal(run([customer(),outbound(),customer('latest',{received_at:NEW_INBOUND})]).queue,'reply_now');
  assert.equal(run([customer(),outbound('failed',{status:'failed',event_type:'message_api_failed'})]).queue,'reply_now');
  const operatorTemplate = outbound('template',{message_type:'Template',
    callback_data:{source:'setu_flow_lead_detail',intake_id:ID,actor_user_id:'fixture-user',mode:'template_restart'}});
  assert.equal(run([customer(),operatorTemplate]).queue,'waiting');
  const automationTemplate = outbound('automated-template',{message_type:'Template',verifiedKind:'automation'});
  assert.equal(run([customer(),automationTemplate]).queue,'reply_now');
});

test('unknown outbound and reconstructed context are reviewed; source-less agent flag is insufficient', () => {
  const unsigned = outbound('unsigned',{callback_data:null});
  const wrongContext = outbound('wrong-context',{callback_data:{source:'setu_flow_inbound_sales',intake_id:'other-intake',actor_user_id:'user'}});
  const gap = outbound('gap',{event_type:'interakt_manual_outbound_gap',status:'sent',verifiedKind:'human_reply'});
  for (const possible of [unsigned,wrongContext,gap]) {
    const result = run([customer(),possible]);
    assert.equal(result.queue,'review');
    assert.equal(result.reason,'outbound_provenance_unknown');
    assert.equal(result.latestHumanReplyAt,null);
  }
  const provenExternal = outbound('proven',{event_type:'provider_outbound',callback_data:null,verifiedKind:'human_reply'});
  assert.equal(run([customer(),provenExternal]).queue,'waiting');
});

test('manual Review and due/future follow-up use structured records, not commercial stage', () => {
  const manual = run([customer()], {manualReview:{active:true,reason:'fixture-only',markedAt:AFTER_CUSTOMER}});
  assert.equal(manual.queue,'review');
  assert.equal(manual.reason,'manual_review');
  assert.equal(Object.values(manual).includes('fixture-only'),false);
  const missing = run([customer()],{manualReview:{active:true,reason:null,markedAt:AFTER_CUSTOMER}});
  assert.equal(missing.reason,'manual_review_evidence_missing');
  const due = run([customer(),outbound()],{followUp:{status:'scheduled',scheduled_at:AFTER_CUSTOMER}});
  assert.equal(due.reason,'follow_up_due');
  assert.equal(due.followUpDue,true);
  assert.equal(run([customer(),outbound()],{followUp:{status:'scheduled',scheduled_at:'2026-12-07T08:00:00Z'}}).reason,'follow_up_scheduled');
  assert.equal(run([customer()],{followUp:{status:'scheduled',scheduled_at:'2026-12-07T08:00:00Z'}}).queue,'reply_now');
  assert.equal(run([customer()],{followUp:{status:'scheduled',scheduled_at:null}}).reason,'follow_up_evidence_missing');
  assert.equal(run([customer(),outbound()],{followUp:{status:'transferred',scheduled_at:OPEN}}).queue,'waiting');
});

test('exclusion and converted states never inflate Reply Now, even with fresh genuine messages', () => {
  const classify = (intake: Partial<InboundActionInput['intake']>) =>
    run([customer()],{intake:{id:ID,organization_id:ORG,intake_status:'new',...intake}});
  assert.equal(classify({qualified_lead_id:'crm-id'}).queue,'linked_converted');
  assert.equal(classify({intake_status:'duplicate',qualified_lead_id:'crm-id'}).reason,'duplicate');
  assert.equal(classify({sales_queue_suppressed:true,sales_queue_suppressed_reason:'JUST_BROWSING_WAITING_FOR_REQUIREMENTS'}).reason,'browsing_only');
  assert.equal(classify({sales_queue_suppressed:true,sales_queue_suppressed_reason:'indiamart_same_buyer_event_grouped'}).reason,'duplicate');
  assert.equal(classify({sales_queue_suppressed:true}).reason,'suppressed');
  assert.equal(classify({browsing_only:true,sales_queue_suppressed:false}).queue,'review');
  assert.equal(classify({bad_inquiry_at:YESTERDAY}).reason,'bad_inquiry');
  assert.equal(classify({intake_status:'ignored'}).reason,'inactive_inquiry');
  assert.equal(classify({intake_status:'unrecognized_status'}).queue,'review');
  assert.equal(classify({organization_id:'outside'}).reason,'outside_organization');
});

test('requires correctly scoped complete history; duplicate-message conflicts and exact ties go to Review', () => {
  assert.equal(run([customer()],{coverage:'partial'}).reason,'conversation_evidence_incomplete');
  assert.equal(run([customer()],{coverage:'partial'}).whatsappReplyWindowOpen,false);
  assert.equal(run([customer('foreign',{organization_id:'outside'}),customer('other',{intake_id:'outside'})]).queue,'waiting');
  const same = customer();
  assert.equal(run([same,same]).queue,'reply_now');
  assert.equal(run([same,{...same,received_at:AFTER_CUSTOMER}]).reason,'chronology_uncertain');
  assert.equal(run([customer(),outbound('tie',{sent_at:OPEN})]).reason,'chronology_uncertain');
  assert.equal(run([same,{...same,received_at:AFTER_CUSTOMER,updated_at:NOW}]).latestCustomerMessageAt,'2026-12-04T21:30:00.000Z');
  assert.throws(() => run([],{nowUtc:'2026-12-05T12:00:00'}), /valid as-of timestamp/i);
});
