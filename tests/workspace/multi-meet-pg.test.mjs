import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {multiMeetHostRoute} from '../../src/lib/workspace/meet-recovery/multi-meet-route.mjs';
const {PGlite}=await import(process.env.SETU_TEST_PGLITE_MODULE || '@electric-sql/pglite').catch(()=>({PGlite:null}));
const hash=s=>createHash('sha256').update(s).digest('hex');
test('independent simultaneous meetings, distinct credentials, four guests plus host, notice and lifecycle isolation', {skip:!PGlite},async()=>{
 const db=new PGlite();
 const [event,event2,org,org2,owner,owner2,attempt,attempt2,run,run2]=Array.from({length:10},randomUUID);
 try{
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create table public.calendar_events(id uuid primary key, organization_id uuid,owner_user_id uuid,status text,meeting_provider text,meeting_metadata jsonb,is_all_day bool,mail_private bool,starts_at timestamptz,ends_at timestamptz);
 create table public.calendar_attendees(id uuid primary key,event_id uuid,organization_id uuid,email text);
 create table public.organization_members(organization_id uuid,user_id uuid,is_active bool);
 create table public.organization_member_product_access(organization_id uuid,user_id uuid,mail_enabled bool);
 create table public.mail_mailboxes(id uuid,organization_id uuid,status text);
 create table public.mail_mailbox_access(mailbox_id uuid,organization_id uuid,user_id uuid,can_read bool);
 create table public.org_module_grants(organization_id uuid,module_key text,enabled bool);`);
 await db.exec(readFileSync('supabase/templates/s54_multi_meet_candidate.sql','utf8'));
 for(const [e,o,u] of [[event,org,owner],[event2,org2,owner2]]){
  await db.query("insert into calendar_events values($1,$2,$3,'confirmed','custom','{\"setu_meet_v3\":true}',false,true,now()-interval '1 minute',now()+interval '1 hour')",[e,o,u]);
  await db.query("insert into organization_members values($1,$2,true)",[o,u]);
  await db.query('insert into organization_member_product_access values($1,$2,true)',[o,u]); const mb=randomUUID();
  await db.query("insert into mail_mailboxes values($1,$2,'active')",[mb,o]);await db.query('insert into mail_mailbox_access values($1,$2,$3,true)',[mb,o,u]);
  await db.query("insert into org_module_grants values($1,'setu_mail',true)",[o]);
 }
 const attendees=Array.from({length:5},randomUUID);
 for(const [i,a] of attendees.entries()) await db.query('insert into calendar_attendees values($1,$2,$3,$4)',[a,event,org,'guest'+i+'@example.invalid']);
 const host=async(op,data={},e=event,o=org,u=owner)=>(await db.query('select public.setu_workspace_meet_host_v3($1,$2,$3,$4,$5) as x',[e,o,u,op,JSON.stringify(data)])).rows[0].x;
 const guest=async(op,proof,data={},e=event)=>(await db.query('select public.setu_workspace_meet_guest_v3($1,$2,$3,$4) as x',[e,op,proof,JSON.stringify(data)])).rows[0].x;
 const worker=async(op,data={},e=event,o=org,u=owner,a=attempt)=>(await db.query('select public.setu_workspace_meet_worker_v3($1,$2,$3,$4,$5,$6) as x',[e,o,u,a,op,JSON.stringify(data)])).rows[0].x;
 await db.exec('set role authenticated');await assert.rejects(host('open'),/permission denied/);await db.exec('reset role;set role service_role');
 assert.equal(await host('open',{},event,org2,owner2),null);
 assert.equal((await host('open')).guestLimit,4);assert.equal((await host('open',{},event2,org2,owner2)).eventId,event2);
 for(let i=0;i<5;i++){
  const inv=await host('invite',{attendeeId:attendees[i],inviteHash:hash('invite'+i)});
  if(i===4){assert.equal(inv,null);continue;}
  assert.ok(inv.guestId);
  const redeem=await guest('redeem',hash('invite'+i),{sessionHash:hash('session'+i),name:'Guest '+i});assert.equal(redeem.phase,'waiting');
  assert.equal(await guest('redeem',hash('invite'+i),{sessionHash:hash('session'+i+'other'),name:'Guest '+i}),null);
  assert.equal(await guest('status',hash('session'+i),{},event2),null);
  assert.equal(await host('admit',{guestId:redeem.guestId}),true);
 }
 assert.equal((await host('status')).guests.length,4);
 assert.equal((await host('status',{},event2,org2,owner2)).guests.length,0);
 assert.equal((await host('start',{attemptId:attempt})).phase,'reserved');
 assert.equal(await host('start',{attemptId:attempt2}),null);
 assert.equal((await host('start',{attemptId:attempt2},event2,org2,owner2)).phase,'reserved');
 const rm={roomName:'setu-xcv-'+'a'.repeat(40),roomSid:'RM_normal1'},rm2={roomName:'setu-xcv-'+'b'.repeat(40),roomSid:'RM_normal2'};
 assert.equal(await worker('submit',rm),true);assert.equal(await worker('submit',rm2,event2,org2,owner2,attempt2),true);
 assert.equal(await worker('claim',{...rm,runId:run}),true);
 assert.equal(await worker('claim',{...rm,runId:run2}),null);
 assert.equal(await worker('claim',{...rm2,runId:run2},event2,org2,owner2,attempt2),true);
 assert.equal(await worker('confirm',{...rm,dispatchId:'AD_synthetic'}),true);
 assert.equal((await guest('status',hash('session0'))).noticeRequired,true);
 assert.equal(await guest('ack',hash('session0'),{attemptId:attempt2,noticeVersion:'transcription-notice-v1'}),null);
 assert.equal((await worker('state',{...rm,runId:run})).speakers.length,1);
 assert.equal((await guest('ack',hash('session0'),{attemptId:attempt,noticeVersion:'transcription-notice-v1'})).noticeRequired,false);
 assert.equal((await worker('state',{...rm,runId:run})).speakers.length,2);
 assert.equal((await worker('state',{...rm2,runId:run2},event2,org2,owner2,attempt2)).speakers.length,1);
 assert.equal(await host('close'),true);
 const stopped=await worker('state',{...rm,runId:run});assert.equal(stopped.phase,'stopping');
 assert.equal(await guest('status',hash('session0')),null);
 const freeze={...rm,runId:run,stopRevision:stopped.stopRevision};
 assert.equal(await worker('stopped',freeze),true);
 assert.equal(await worker('reserve_save',{...freeze,digest:hash('transcript')}),true);
 assert.equal(await worker('reserve_save',{...freeze,digest:hash('different')}),null);
 const saved={...freeze,digest:hash('transcript'),driveId:randomUUID()};
 assert.equal(await worker('saved',saved),true);assert.equal(await worker('saved',saved),true);
 assert.equal(await worker('saved',{...saved,driveId:randomUUID()}),null);
 assert.equal((await worker('state',{...rm2,runId:run2},event2,org2,owner2,attempt2)).phase,'capturing');
 }finally{await db.close();}
});
test('production route fail closed, exact origin, authenticated membership and only mounted room metadata',async()=>{
 const actor=randomUUID(),org=randomUUID(),event=randomUUID();let calls=0;
 const env={VERCEL_ENV:'production',SETU_WORKSPACE_MEET_ROOMS_ENABLED:'true',SETU_WORKSPACE_MEET_PROVIDER_VERIFIED:'true'};
 const loadWorkspace=async()=>({user:{id:actor},organization:{id:org},membership:{user_id:actor,organization_id:org,is_active:true}});
 const route=multiMeetHostRoute({env,loadWorkspace,verifySession:async()=>true,rpc:async x=>(calls++,x)});
 const request=(operation,origin='https://www.setuflowcrm.com')=>new Request(origin+'/api/workspace/meet-rooms/'+event,{method:'POST',body:JSON.stringify({operation}),headers:{origin,'sec-fetch-site':'same-origin','content-type':'application/json'}});
 assert.equal((await route(request('open'),event)).status,200);
 assert.equal((await route(request('start'),event)).status,404);
 assert.equal((await route(request('open','https://evil.invalid'),event)).status,404);
 env.SETU_WORKSPACE_MEET_PROVIDER_VERIFIED='false';assert.equal((await route(request('open'),event)).status,404);
 assert.equal(calls,1);
});
