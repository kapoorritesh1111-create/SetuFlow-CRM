import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLinkedLeadHistory, getStarkLinkedLeadHistory } from '../src/features/integrations/interakt/lead-linked-history';
import { hideRepeatedInboundNoteSummaries, mergeLeadNotes } from '../src/lib/stark-linked-lead-notes';

const time = '2026-12-08T07:00:00.000Z';
const incoming = (id:string, extra:Record<string,unknown>={}) => ({
  id,intake_id:'old',provider:'interakt',external_message_id:id,event_type:'message_received',
  direction:'inbound',message_text:'Customer '+id,created_at:time,...extra
});
test('combines linked providers, preserves media and event types, and collapses only exact sent mirror', () => {
  const items = [
    incoming('a',{media_url:'https://example.invalid/art.pdf',message_payload:{attachment_name:'Art.pdf'}}),
    incoming('b',{intake_id:'recent',direction:'outbound',message_text:'Same text'}),
    incoming('india',{intake_id:'legacy',provider:'indiamart'}),
    incoming('call',{event_type:'call_logged',direction:'system',message_text:'Call recorded'}),
    incoming('note',{event_type:'internal_note',direction:'system',message_text:'Private note'}),
  ];
  const merged = buildLinkedLeadHistory([
    {id:'mirror',channel:'whatsapp',direction:'outbound',provider_message_id:'b',metadata:{intake_id:'recent'},body:'Same text',created_at:time},
    {id:'different',channel:'whatsapp',direction:'outbound',provider_message_id:'different',metadata:{intake_id:'recent'},body:'Same text',created_at:time},
  ],[{id:'meeting',kind:'meeting_scheduled',message:'Meeting recorded',created_at:time}],items,[]);
  assert.equal(merged.items.filter(x=>x.body==='Same text').length,2);
  assert.equal(merged.items.some(x=>x.id==='comm-mirror'),false);
  assert.equal(merged.items.find(x=>x.id==='inbound-a')?.attachmentName,'Art.pdf');
  assert.equal(merged.items.find(x=>x.id==='inbound-india')?.subject,'IndiaMART');
  assert.equal(merged.items.find(x=>x.id==='inbound-call')?.channel,'call');
  assert.equal(merged.items.find(x=>x.id==='activity-meeting')?.messageType,'Meeting');
  assert.deepEqual(merged.notes.map(n=>n.message),['Private note']);
  assert.equal(merged.items.some(x=>x.body==='Private note'),false);
});

test('notes previously transferred at the exact instant do not repeat; another original note stays', () => {
  const note = {id:'saved',message:'Artwork approved',occurred_at:time};
  const imported = {id:'original',message:note.message,occurred_at:'2026-12-08T07:00:00+00:00'};
  const later = {id:'later',message:note.message,occurred_at:'2026-12-08T07:12:00Z'};
  assert.deepEqual(mergeLeadNotes([note],[imported,later]).map(n=>n.id),['later','saved']);
  assert.equal(hideRepeatedInboundNoteSummaries('Delivery: Delhi\nInbound notes:\n• Artwork approved\n• Not yet loaded\nInbound source: Interakt',[note]),'Delivery: Delhi\nInbound notes:\n• Not yet loaded\nInbound source: Interakt');
});

test('history reads stay in the active tenant, reject another lead’s legacy claim and select direct recipient', async () => {
  const tables:Record<string,any[]> = {
    lead_intake_staging:[
      {id:'recent',organization_id:'org',source_provider:'interakt',qualified_lead_id:'lead',last_inbound_at:'2026-12-08T08:00:00Z'},
      {id:'old',organization_id:'org',source_provider:'interakt',qualified_lead_id:'lead',last_inbound_at:time},
      {id:'india-only',organization_id:'org',source_provider:'indiamart',qualified_lead_id:'india-lead',last_inbound_at:new Date().toISOString()},
      {id:'legacy',organization_id:'org',source_provider:'indiamart',qualified_lead_id:null},
      {id:'conflict',organization_id:'org',source_provider:'interakt',qualified_lead_id:null},
      {id:'other',organization_id:'org',source_provider:'interakt',qualified_lead_id:'different'},
      {id:'forbidden',organization_id:'other',source_provider:'interakt',qualified_lead_id:'lead'},
    ],
    lead_intake_inquiries:[
      ...['old','conflict','legacy','other','forbidden'].map(intake_id=>({intake_id,organization_id:'org',provider:'interakt',qualified_lead_id:'lead'})),
      {intake_id:'conflict',organization_id:'org',provider:'interakt',qualified_lead_id:'different'},
    ],
    lead_intake_messages:['recent','old','conflict','legacy','other','forbidden'].map(id=>incoming(id,{intake_id:id,organization_id:id==='forbidden'?'other':'org'})),
  };
  const db = {from(name:string) {
    let rows = [...tables[name]];
    const q:any = {
      select(){return q;},
      eq(k:string,v:unknown){rows=rows.filter(r=>r[k]===v);return q;},
      neq(k:string,v:unknown){rows=rows.filter(r=>r[k]!==v);return q;},
      is(k:string,v:unknown){return q.eq(k,v);},
      not(k:string,_op:string,v:unknown){return q.neq(k,v);},
      in(k:string,v:unknown[]){rows=rows.filter(r=>v.includes(r[k]));return q;},
      order(){return q;},
      limit(n:number){rows=rows.slice(0,n);return q;},
      then(f:Function){return Promise.resolve(f({data:rows}));},
    };
    return q;
  }};
  const r=await getStarkLinkedLeadHistory(db,'org','lead',[],[]);
  assert.equal(r.intake?.id,'recent');
  assert.deepEqual(r.items.map(i=>i.id).sort(),['inbound-legacy','inbound-old','inbound-recent']);
  assert.match(r.whatsappHistoryNotice ?? '',/could not be shown/);
  const india = await getStarkLinkedLeadHistory(db,'org','india-lead',[],[]);
  assert.equal(india.intake?.id,'india-only');
  assert.equal(india.linkedInterakt,false);
  assert.equal(india.whatsappReplyWindowOpen,false);
});
