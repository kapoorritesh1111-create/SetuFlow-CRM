import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({entryPoints:['src/lib/calendar/multi-meet-scheduler.ts'],bundle:true,write:false,platform:'node',format:'esm',plugins:[{
  name:'fake-mailbox',setup(b){b.onResolve({filter:/^@\/lib\/mail\/resolve-user-mailbox$/},()=>({path:'mailbox',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const resolveUserMailbox=async()=>({id:"fixture-mailbox"});'}));},
}]});
const {createMultiMeetScheduler}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));

test('native Calendar accepts the current local hour with a future end and gives accurate errors before writes',async()=>{
  const owner='d6aaf4b5-dfc7-47a6-85e6-8b8159e765e8',org='b97913cb-3b95-4247-8ced-ffdc0d392d2a';
  const origin='https://mail.setuflowcrm.com', path='/api/workspace/calendar/meet-v3';
  const writes=[];
  const db={from(table){let row;return {select(){return this},eq(){return this},maybeSingle(){return {data:{mail_enabled:true,enabled:true}}},insert(v){assert.equal(table,'calendar_events');row=v;writes.push(v);return this},single(){return {data:{id:row.id}}}};}};
  const create=({localStartsAt,localEndsAt,timezone='Asia/Tbilisi',now='2026-12-25T09:10:00Z',guests=[]})=>{
    const route=createMultiMeetScheduler({
      env:{VERCEL_ENV:'production',SETU_WORKSPACE_MEET_ROOMS_ENABLED:'true',SETU_WORKSPACE_MEET_PROVIDER_VERIFIED:'true', SETU_WORKSPACE_MEET_GUEST_ORIGIN:'https://guest.example.invalid'},
      loadWorkspace:async()=>({user:{id:owner},organization:{id:org},membership:{user_id:owner,organization_id:org,is_active:true}}),
      verifySession:async()=>true,loadCalendarDb:async()=>db, now:()=>Date.parse(now),
      fetcher:async(_url,options)=>{const body=JSON.parse(options.body);return Response.json({eventId:body.eventId,ownerId:owner,organizationId:org});},
    });
    return route(new Request(origin+path,{method:'POST',headers:{origin,'sec-fetch-site':'same-origin','content-type':'application/json','x-vercel-oidc-token':'synthetic.test.token'},
      body:JSON.stringify({title:'Synthetic test',localStartsAt,localEndsAt,timezone,guests})}));
  };
  async function rejected(input,reason) {
    const before=writes.length;
    const response=await create(input);
    assert.equal(response.status,400,JSON.stringify(input));
    assert.match((await response.json()).error,reason);
    assert.equal(writes.length,before);
  }
  let r=await create({localStartsAt:'2026-12-25T13:00',localEndsAt:'2026-12-25T13:41'});
  assert.equal(r.status,201);
  assert.equal(writes.at(-1).starts_at,'2026-12-25T09:00:00.000Z');
  assert.equal(writes.at(-1).ends_at,'2026-12-25T09:41:00.000Z');
  await rejected({localStartsAt:'2026-12-25T12:59',localEndsAt:'2026-12-25T13:41'},/current hour/);
  await rejected({localStartsAt:'2026-12-25T13:00',localEndsAt:'2026-12-25T13:09'},/End time must be in the future/);
  await rejected({localStartsAt:'2026-12-25T13:30',localEndsAt:'2026-12-25T13:20'},/End time must be after start/);
  await rejected({localStartsAt:'2026-12-25T13:00',localEndsAt:'2026-12-25T17:01'},/up to four hours/);
  await rejected({localStartsAt:'2026-12-25T13:00',localEndsAt:'2026-12-25T13:41',guests:['a@a.tld','b@a.tld','c@a.tld','d@a.tld','e@a.tld']},/up to four attendee/);
  await rejected({localStartsAt:'2026-11-01T01:15',localEndsAt:'2026-11-01T02:30',timezone:'America/New_York',now:'2026-11-01T05:10:00Z'},/unambiguous/);
  await rejected({localStartsAt:'2027-03-14T02:15',localEndsAt:'2027-03-14T04:00',timezone:'America/New_York',now:'2027-03-14T05:00:00Z'},/valid start and end/);
  await rejected({localStartsAt:'2026-12-25T13:00',localEndsAt:'2026-12-25T13:41',timezone:'not/a_zone'},/valid meeting time zone/);

  // 09:29Z is 15:14 in Kathmandu. UTC hour bucketing would permit
  // 14:59 local (09:14Z), even though it is the previous local hour.
  const kathmandu={timezone:'Asia/Kathmandu',now:'2026-12-25T09:29:00Z',localStartsAt:'2026-12-25T15:00',localEndsAt:'2026-12-25T15:30'};
  r=await create(kathmandu);
  assert.equal(r.status,201);
  assert.equal(writes.at(-1).starts_at,'2026-12-25T09:15:00.000Z');
  await rejected({...kathmandu,localStartsAt:'2026-12-25T14:59'},/current hour/);
  r=await create({localStartsAt:'2026-12-25T13:00',localEndsAt:'2026-12-25T17:00'});
  assert.equal(r.status,201);
});
