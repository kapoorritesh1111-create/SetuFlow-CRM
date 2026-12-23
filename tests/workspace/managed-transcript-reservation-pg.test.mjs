import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const ddl=readFileSync('supabase/templates/s54_managed_transcript_dispatch_candidate.sql','utf8');
const hostDdl=readFileSync('supabase/templates/s54_managed_transcript_host_input_candidate.sql','utf8');
const finishDdl=readFileSync('supabase/templates/s54_managed_transcript_finalize_candidate.sql','utf8');
const {PGlite}=await import(process.env.SETU_TEST_PGLITE_MODULE || '@electric-sql/pglite').catch(()=>({PGlite:null}));
test('real PostgreSQL CAS fixture: exact owner/revision/room, concurrent dispatch, single worker, tenant/RPC denial', {skip:!PGlite},async()=>{
 const db=new PGlite();
 const event='8a9e0841-f90a-4a5d-8bba-a1f986720641',org='8a9e0841-f90a-4a5d-8bba-a1f986720642',
   owner='8a9e0841-f90a-4a5d-8bba-a1f986720643',attempt='8a9e0841-f90a-4a5d-8bba-a1f986720644',
   run='8a9e0841-f90a-4a5d-8bba-a1f986720645',other='8a9e0841-f90a-4a5d-8bba-a1f986720646';
 const room='setu-xcv-'+'f'.repeat(40),sid='RM_exact1234';
 try{
   await db.exec(`create role anon;create role authenticated;create role service_role;
     create schema workspace_guest_private;
     create table workspace_guest_private.transcript_attempt(event_id uuid,room_revision integer,attempt_id uuid,phase text,provider_run uuid,private_room_sid text,private_room_name text,ends_ms bigint,worker_id text,rev bigint default 1,provider_ends_ms bigint,stop_rev bigint,digest text,drive_id uuid);
     create table workspace_guest_private.pilot_room(
       singleton boolean not null, event_id uuid not null, organization_id uuid not null, owner_id uuid not null,
       revision integer not null, phase text not null, opens_at_ms bigint not null,ends_at_ms bigint not null,media_closed boolean not null);
     insert into workspace_guest_private.pilot_room values(true,'${event}','${org}','${owner}',1,'open',
       floor(extract(epoch from clock_timestamp())*1000)::bigint-10000,
       floor(extract(epoch from clock_timestamp())*1000)::bigint+180000,false);`);
   await db.exec(ddl);await db.exec(hostDdl);await db.exec(finishDdl);
   const expires=Number((await db.query('select floor(extract(epoch from clock_timestamp())*1000)::bigint+70000 as expires')).rows[0].expires);
   const args=[event,org,owner,attempt,1,1,expires];
   await db.query("insert into workspace_guest_private.transcript_attempt(event_id,room_revision,attempt_id,phase,provider_run,private_room_sid,private_room_name,ends_ms,worker_id,provider_ends_ms) values ($1,1,$2,'capturing',null,$3,$4,$5,'transcribe-worker',$5)",[event,attempt,sid,room,expires]);
   const call=async(op,{r=null,s=null,d=null,p=null,override={}}={})=>{
     const values=args.map((x,i)=>Object.hasOwn(override,i)?override[i]:x);
     const q=await db.query('select public.setu_workspace_transcript_dispatch_v2($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) as answer',[...values,op,r,s,d,p]);
     return q.rows[0].answer;
   };
   await db.exec('set role authenticated');
   await assert.rejects(call('reserve_start'),/permission denied/);
   await db.exec('reset role;set role service_role');
   assert.equal(await call('reserve_start',{override:{2:other}}),null);
   assert.equal(await call('reserve_start'),true);
   assert.equal(await call('reserve_start',{override:{3:other}}),false);
   assert.equal(await call('reserve_start'),false);
   assert.equal(await call('attach_room',{r:room,s:sid,override:{4:2}}),null);
   assert.equal(await call('attach_room',{r:room,s:sid}),true);
   assert.equal(await call('reserve_dispatch',{r:room,s:'RM_wrong'}),null);
   assert.equal(await call('reserve_dispatch',{r:room,s:sid}),true);
   assert.equal(await call('reserve_dispatch',{r:room,s:sid}),null);
   assert.equal(await call('claim_worker',{r:room,s:sid,p:run}),true);
   assert.equal(await call('claim_worker',{r:room,s:sid,p:other}),null);
   // A provider response can be late even after a valid worker claim.
   assert.equal(await call('confirm_dispatch',{r:room,s:sid,d:'AD_synthetic'}),true);
   assert.equal((await call('status',{r:room,s:sid})).phase,'claimed');
   assert.equal(await call('worker_ready',{r:room,s:sid,p:run}),true);
   assert.equal(await call('cancel',{r:room,s:sid}),null);
   const input=async(op,data)=> (await db.query('select public.setu_workspace_transcript_host_input_v2($1,$2,$3,$4,1,$5,$6) as answer',[event,org,owner,attempt,op,data])).rows[0].answer;
   const auth={callSid:'PA_host123',epoch:other,notice:'transcription-notice-v1'};
   const publicationName='setu-capture-'+'a'.repeat(32);
   assert.equal((await input('status',auth)).acknowledged,true);
   assert.equal((await input('lease',{...auth,publicationName})).publicationName,publicationName);
   assert.equal(await input('bind',{...auth,publicationName,privateSid:'PA_capture1',trackSid:'TR_capture1',roomSid:'RM_wrong'}),null);
   assert.equal((await input('bind',{...auth,publicationName,privateSid:'PA_capture1',trackSid:'TR_capture1',roomSid:sid})).bound,true);
   assert.equal((await input('worker_read',{run})).trackSid,'TR_capture1');
   assert.equal(await input('worker_read',{run:other}),null);
   await db.exec('reset role');
   await db.query("update workspace_guest_private.transcript_attempt set phase='stopping',stop_rev=4 where event_id=$1",[event]);
   await db.exec('set role service_role');
   const finish=async(op,digest=null,driveId=null,worker=run,revision=4)=> (await db.query(
      'select public.setu_workspace_transcript_finalize_v2($1,$2,$3,$4,1,$5,$6,$7,$8,$9) as answer',
      [event,org,owner,attempt,worker,revision,op,digest,driveId])).rows[0].answer;
   assert.equal(await finish('stopped',null,null,other),null);
   assert.equal(await finish('stopped'),true);
   await db.exec('reset role');
   await db.query("update workspace_guest_private.pilot_room set phase='closed',media_closed=true where event_id=$1",[event]);
   await db.exec('set role authenticated');
   await assert.rejects(finish('read'),/permission denied/);
   await assert.rejects(input('worker_read',{run}),/permission denied/);
   await db.exec('reset role;set role service_role');
   assert.equal((await finish('read')).phase,'stopped');
   const digest='a'.repeat(64);
   assert.equal((await finish('reserve',digest)).phase,'reserved');
   assert.equal(await finish('reserve','b'.repeat(64)),null);
   assert.equal(await finish('finish',digest,other),true);
   assert.equal((await finish('read')).objectId,other);
   await db.exec('reset role');
   assert.equal(Number((await db.query('select count(*) as n from workspace_guest_private.transcript_dispatch_v2')).rows[0].n),1);
 }finally{await db.close();}
});
