import test from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';import {randomUUID} from 'node:crypto';
const bundle=await build({entryPoints:['src/app/api/calendar/rsvp/[token]/route.ts'],bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'fixtures',setup(b){b.onResolve({filter:/^(next\/server|@\/lib\/supabase\/service-role)$/},({path})=>({path,namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path==='next/server'?'export const NextResponse=Response;export const NextRequest=Request;':'export const createServiceRoleClient=()=>globalThis.__rsvpFixture'}));}}]});
const {GET,POST}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
test('actual participant RSVP route hides organizer Meet path and handles explicit responses without GET mutation',async t=>{
 const token=randomUUID(), id=randomUUID(),attendeeId=randomUUID();
 let saves=0;const row={id:attendeeId,email:'guest@example.invalid',name:'Guest',attendee_type:'required',rsvp_status:'needs_action',calendar_events:{id,title:'Fictional meeting',starts_at:'2027-01-09T20:00:00Z',ends_at:'2027-01-09T20:30:00Z',timezone:'Asia/Tbilisi',is_all_day:false,status:'confirmed',meeting_provider:'custom',meeting_url:'/meet/event/'+id,meeting_metadata:{setu_meet_v3:true}}};
 globalThis.__rsvpFixture={from(table){assert.equal(table,'calendar_attendees');return {filters:{},select(){return this},eq(k,v){this.filters[k]=v;return this},update(p){this.payload=p;return this},maybeSingle(){return {data:this.filters.response_token===token?row:null}},single(){assert.equal(this.filters.id,attendeeId);assert.equal(this.filters.response_token,token);saves++;Object.assign(row,this.payload);return {data:row}}}}};t.after(()=>delete globalThis.__rsvpFixture);
 const context={params:{token}},req=new Request('https://mail.setuflowcrm.com/api/calendar/rsvp/'+token);
 const get=await GET(req,context);assert.equal(get.status,200);assert.equal(get.headers.get('cache-control'),'private, no-store');
 const payload=await get.json();assert.equal(payload.event.meetingUrl,null);assert.equal(payload.event.protectedMeet,true);assert.ok(!JSON.stringify(payload).includes('/meet/event/'));assert.equal(saves,0);
 assert.equal((await GET(req,{params:{token:'bad'}})).status,404);assert.equal((await GET(req,{params:{token:randomUUID()}})).status,404);
 for(const response of ['accepted','tentative','declined']){
  const result=await POST(new Request(req.url,{method:'POST',body:JSON.stringify({response}),headers:{'Content-Type':'application/json'}}),context);assert.equal(result.status,200);assert.equal((await result.json()).response,response);
 }
 assert.equal(saves,3);
 row.calendar_events.status='cancelled';assert.equal((await POST(new Request(req.url,{method:'POST',body:'{"response":"accepted"}'}),context)).status,409);assert.equal(saves,3);
});
