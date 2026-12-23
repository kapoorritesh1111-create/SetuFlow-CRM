import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { NextRequest } from 'next/server.js';
const require=createRequire(import.meta.url);
const mocks={
  '@/lib/workspace/auth':"export function getCurrentWorkspace(){return globalThis.WS_FIXTURE.workspace} export const getWorkspaceAccess=getCurrentWorkspace;",
  '@/lib/supabase/server':"export function createClient(){return globalThis.WS_FIXTURE.db}",
  '@/lib/mail/organizer-context':"export class MailAccessError extends Error {constructor(message,status){super(message);this.status=status}} export function mailOrganizerContext(){return globalThis.WS_FIXTURE.access()}",
  '@/lib/calendar/invite-delivery':"export function deliverCalendarInvitations(options){return globalThis.WS_FIXTURE.deliver(options)}",
  '@/lib/calendar/zoom-lifecycle':"export const getZoomConnection=()=>null;export const createZoomMeetingForEvent=()=>({ok:false});export const updateZoomMeetingForEvent=()=>({ok:false});export const cancelZoomMeetingForEvent=()=>({ok:true});",
};
async function load(file){
  const bundle=await build({entryPoints:[file],bundle:true,write:false,format:'cjs',platform:'node',external:['next/server'],plugins:[{name:'fixture',setup(b){b.onResolve({filter:/^@\/lib\/(workspace\/auth|supabase\/server|mail\/organizer-context|calendar\/(invite-delivery|zoom-lifecycle))$/},x=>({path:x.path,namespace:'mock'}));b.onResolve({filter:/^\.\/organizer-context$/},x=>({path:'@/lib/mail/organizer-context',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},x=>({contents:mocks[x.path]}));}}]});
  const m={exports:{}};new Function('module','exports','require',bundle.outputFiles[0].text)(m,m.exports,require);return m.exports;
}
const USER='user-a', OTHER='user-b', ORG='org-a', BOX='box-a';
const eventId='11111111-1111-4111-8111-111111111111';
const otherId='22222222-2222-4222-8222-222222222222';
const contactId='33333333-3333-4333-8333-333333333333';
const otherContact='44444444-4444-4444-8444-444444444444';
const date='2026-12-23T00:00:00.000Z', end='2026-12-24T00:00:00.000Z';
const event=(id,owner,title)=>({id,owner_user_id:owner,organization_id:ORG,title,starts_at:date,ends_at:end,timezone:'Asia/Tbilisi',status:'confirmed',visibility:'private',mail_private:true,show_as:'busy',meeting_provider:'none',recurrence_rule:null,recurrence_series_id:null,calendar_attendees:[{email:'guest@example.test',response_token:'secret'}],calendar_reminders:[],calendar_event_links:[],meeting_metadata:{private_token:'never-return'},meeting_host_url:'https://private.example.test',meeting_password:'secret'});
function setup(canSend=true){
  const events=[event(eventId,USER,'Own event'),event(otherId,OTHER,'Other event')];
  const contacts=[{id:contactId,organization_id:ORG,created_by:USER,first_name:'Own',last_name:'Person',email:'owner@example.test',archived_at:null},{id:otherContact,organization_id:ORG,created_by:OTHER,first_name:'Other',email:'other@example.test',archived_at:null}];
  const crmContacts=[{id:'crm-contact',organization_id:ORG,created_by:USER,first_name:'CRM contact'}];
  const state={events,contacts,crmContacts,queries:[],mutations:[],deliveries:[]};
  const tables={calendar_events:events,contacts:crmContacts,mail_personal_contacts:contacts,calendar_preferences:[{organization_id:ORG,user_id:USER,timezone:'Asia/Tbilisi',default_reminder_minutes:15}],calendar_availability:[],calendar_attendees:[],calendar_reminders:[],calendar_event_links:[],org_module_grants:[{organization_id:ORG,module_key:'setu_mail',enabled:true}]};
  const db={from(table){state.queries.push(table);let rows=tables[table]??[], tests=[],action='read',values=null,one=false,limit=Infinity;const chain={
    select(){return this},eq(k,v){tests.push(r=>r[k]===v);return this},is(k,v){tests.push(r=>(r[k]??null)===v);return this},not(k,_op,v){tests.push(r=>(r[k]??null)!==v);return this},lt(k,v){tests.push(r=>r[k]<v);return this},gt(k,v){tests.push(r=>r[k]>v);return this},in(k,v){tests.push(r=>v.includes(r[k]));return this},order(){return this},limit(v){limit=v;return this},maybeSingle(){one=true;return this},single(){one=true;return this},insert(v){action='insert';values=v;return this},update(v){action='update';values=v;return this},delete(){action='delete';return this},upsert(v){action='insert';values=v;return this},
    then(resolve,reject){let found=rows.filter(r=>tests.every(f=>f(r))).slice(0,limit);if(action!=='read'){state.mutations.push({table,action,values,ids:found.map(r=>r.id)});if(state.failMutation===table)return Promise.resolve({data:null,error:{message:'persist failed'}}).then(resolve,reject);if(action==='update')found.forEach(r=>Object.assign(r,values));if(action==='insert'){const list=Array.isArray(values)?values:[values];found=list.map(v=>({id:'55555555-5555-4555-8555-555555555555',...v}));rows.push(...found)}if(action==='delete')found.forEach(r=>rows.splice(rows.indexOf(r),1));}return Promise.resolve({data:one?found[0]??null:found,error:null}).then(resolve,reject)}
  };return chain}};
  globalThis.WS_FIXTURE={workspace:{user:{id:USER,email:'login@example.test'},organization:{id:ORG},membership:{id:'member-a'},profile:{full_name:'Calendar Owner'}},db,access:async()=>({db,organizationId:ORG,userId:USER,mailbox:{id:BOX,address:'mail@example.test'},canSend}),deliver:async opts=>{state.deliveries.push(opts);return {ok:true,sent:1,failed:0}}};
  return state;
}
const req=(pathname,method='GET',body=undefined,host='mail.setuflowcrm.com')=>new NextRequest('https://'+host+pathname,{method,headers:{host,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
test('standalone Calendar actual GET isolates owner and strips private token and CRM fields; CRM GET unchanged',async()=>{
  const state=setup(),api=await load('src/app/api/calendar/route.ts');
  try{
    const response=await api.GET(req('/api/calendar?from=2026-12-01&to=2027-01-01'));assert.equal(response.status,200);
    const payload=await response.json();assert.deepEqual(payload.events.map(e=>e.title),['Own event']);
    assert.deepEqual(payload.events[0].calendar_event_links,[]);
    assert.equal(payload.events[0].meeting_host_url,undefined);
    assert.equal(payload.events[0].meeting_password,undefined);
    assert.equal(payload.events[0].meeting_metadata,undefined);
    assert.equal(payload.events[0].calendar_attendees[0].response_token,undefined);
    const crm=await (await api.GET(req('/api/calendar?from=2026-12-01&to=2027-01-01','GET',undefined,'www.setuflowcrm.com'))).json();
    assert.equal(crm.events.length,2);assert.equal(crm.events[0].calendar_event_links.length,0);
    assert.equal(state.mutations.length,0);
  }finally{delete globalThis.WS_FIXTURE}
});
test('standalone Calendar forbids cross-owner mutations and injected links; read-only mailbox cannot send',async()=>{
  const state=setup(),api=await load('src/app/api/calendar/route.ts');
  try{
    assert.equal((await api.PATCH(req('/api/calendar','PATCH',{id:otherId,title:'Unauthorized'}))).status,404);
    assert.equal((await api.DELETE(req('/api/calendar?id='+otherId,'DELETE'))).status,404);
    assert.equal((await api.PATCH(req('/api/calendar','PATCH',{id:eventId,links:[{entityType:'lead',entityId:otherId}]}))).status,400);
    assert.equal((await api.POST(req('/api/calendar','POST',{title:'Unsafe',meetingProvider:'custom',meetingUrl:'javascript:alert(1)'}))).status,400);
    assert.equal(state.mutations.length,0);
    setup(false);
    assert.equal((await api.POST(req('/api/calendar','POST',{title:'No send'}))).status,403);
  }finally{delete globalThis.WS_FIXTURE}
});
test('standalone People actual route lists and edits personal contacts only, never looks up CRM', async()=>{
  const state=setup(),api=await load('src/app/api/contacts/route.ts'),detail=await load('src/app/api/contacts/[id]/route.ts');
  try {
    const payload=await (await api.GET(req('/api/contacts'))).json();
    assert.deepEqual(payload.contacts.map(c=>c.id),[contactId]);
    assert.deepEqual(payload.contacts[0].links,[]);assert.equal(payload.contacts[0].organization_id,undefined);
    assert.equal((await api.POST(req('/api/contacts','POST',{firstName:'Injected',email:'fake@example.test',leadId:otherId}))).status,400);
    assert.equal((await detail.PATCH(req('/api/contacts/'+otherContact,'PATCH',{firstName:'Not allowed'}),{params:{id:otherContact}})).status,404);
    assert.equal((await detail.DELETE(req('/api/contacts/'+otherContact,'DELETE'),{params:{id:otherContact}})).status,404);
    assert.equal((await detail.PATCH(req('/api/contacts/'+contactId,'PATCH',{firstName:'Edited'}),{params:{id:contactId}})).status,200);
    assert.equal(state.contacts[0].first_name,'Edited');
    assert.equal((await api.POST(req('/api/contacts','POST',{firstName:'New',email:'new@example.test'}))).status,201);
    assert.equal(state.contacts.at(-1).created_by,USER);
    assert.equal((await detail.DELETE(req('/api/contacts/'+contactId,'DELETE'),{params:{id:contactId}})).status,200);
    assert.ok(!state.queries.includes('contacts')&&!state.queries.includes('leads')&&!state.queries.includes('contact_crm_links'));assert.equal(state.crmContacts[0].first_name,'CRM contact');
  } finally {delete globalThis.WS_FIXTURE}
});
test('ICS preserves Georgian and emoji across UTF-8 folds and all-day title edits retain the original zone',async()=>{
  const {buildIcs}=await load('src/lib/calendar/ics.ts');
  const {dateTimeLocalValue,localDateTimeToUtc}=await load('src/lib/calendar/recurrence.ts');
  const title='შეხვედრა 🗓️ '.repeat(20);
  const starts='2026-12-22T20:00:00.000Z',ends='2026-12-23T20:00:00.000Z',timezone='Asia/Tbilisi';
  const wall=dateTimeLocalValue(starts,timezone),endWall=dateTimeLocalValue(ends,timezone);
  assert.equal(wall,'2026-12-23T00:00');assert.equal(localDateTimeToUtc(wall,timezone).toISOString(),starts);
  assert.equal(localDateTimeToUtc(endWall,timezone).toISOString(),ends);
  const ics=buildIcs({uid:eventId,title,startsAt:starts,endsAt:ends,timezone,isAllDay:true,organizerEmail:'mail@example.test',organizerName:'ხელი',attendees:[{email:'guest@example.test',name:title}]});
  assert.ok(ics.split('\r\n').every(line=>Buffer.byteLength(line)<=75));
  const unfolded=ics.replace(/\r\n /g,'');
  assert.ok(unfolded.includes('SUMMARY:'+title));assert.ok(unfolded.includes('DTSTART;VALUE=DATE:20261223'));assert.ok(unfolded.includes('DTEND;VALUE=DATE:20261224'));
});
test('standalone event creation, title edit and cancellation use owner and verified mailbox, not CRM context',async()=>{
  const state=setup(),api=await load('src/app/api/calendar/route.ts');
  try {
    const created=await api.POST(req('/api/calendar','POST',{title:'Personal event',localStartsAt:'2026-12-26T10:00',localEndsAt:'2026-12-26T11:00',timezone:'Asia/Tbilisi',meetingProvider:'none',visibility:'organization',allowConflict:true}));
    assert.equal(created.status,201);
    const event=(await created.json()).event;
    assert.equal(event.title,'Personal event');assert.equal(event.starts_at,'2026-12-26T06:00:00.000Z');
    const row=state.events.find(e=>e.id===event.id);assert.equal(row.owner_user_id,USER);assert.equal(row.organization_id,ORG);assert.equal(row.visibility,'private');assert.equal(row.mail_private,true);
    const edited=await api.PATCH(req('/api/calendar','PATCH',{id:eventId,title:'Own edited',allowConflict:true}));
    assert.equal(edited.status,200);assert.equal(state.events[0].title,'Own edited');
    assert.equal(state.events[0].timezone,'Asia/Tbilisi');
    assert.equal(state.deliveries[0].standaloneSender.mailboxId,BOX);
    assert.equal(state.deliveries[0].organizerEmail,'mail@example.test');
    assert.equal(state.deliveries[0].origin,'https://www.setuflowcrm.com');
    const cancelled=await api.DELETE(req('/api/calendar?id='+eventId,'DELETE'));
    assert.equal(cancelled.status,200);assert.equal(state.events[0].status,'cancelled');assert.equal(state.deliveries.at(-1).action,'cancel');
  }finally{delete globalThis.WS_FIXTURE}
});

test('removed attendees are not emailed until persistence succeeds',async()=>{
  const state=setup(),api=await load('src/app/api/calendar/route.ts');
  try{
    state.failMutation='calendar_events';
    const bad=await api.PATCH(req('/api/calendar','PATCH',{id:eventId,title:'Will fail',attendees:[],allowConflict:true}));
    assert.equal(bad.status,500);
    assert.equal(state.deliveries.length,0);
    state.failMutation=null;
    const good=await api.PATCH(req('/api/calendar','PATCH',{id:eventId,title:'Persisted',attendees:[],allowConflict:true}));
    assert.equal(good.status,200);
    assert.equal(state.events[0].title,'Persisted');
    assert.equal(state.deliveries[0].action,'cancel');
    assert.equal(state.deliveries[0].event.calendar_attendees[0].email,'guest@example.test');
  }finally{delete globalThis.WS_FIXTURE}
});

test('owner-created historical shared or linked events are read-only and cannot send or change through Mail',async()=>{
 const state=setup(),api=await load('src/app/api/calendar/route.ts');
 try{
   state.events[0].mail_private=false;state.events[0].visibility='organization';state.events[0].calendar_event_links=[{entity_id:'crm-secret'}];
   const response=await api.GET(req('/api/calendar?from=2026-12-01&to=2027-01-01'));
   const payload=await response.json();assert.equal(payload.events[0].standalone_read_only,true);assert.deepEqual(payload.events[0].calendar_event_links,[]);
   assert.equal((await api.PATCH(req('/api/calendar','PATCH',{id:eventId,title:'Incorrect edit'}))).status,403);
   assert.equal((await api.DELETE(req('/api/calendar?id='+eventId,'DELETE'))).status,403);
   assert.equal(state.mutations.length,0);
 }finally{delete globalThis.WS_FIXTURE}
});
