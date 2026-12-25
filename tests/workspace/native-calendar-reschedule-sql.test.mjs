import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';

const {PGlite}=await import(process.env.SETU_TEST_PGLITE_MODULE||'@electric-sql/pglite').catch(()=>({PGlite:null}));
const migration='20261224083300_s54_native_calendar_invited_reschedule.sql';
const load=path=>readFileSync('supabase/'+path,'utf8');

for(const useAlias of [false,true]) test('invited native edit with '+(useAlias?'new':'original')+' pass: one room, single redemption, protected tenant and grants',{skip:!PGlite},async()=>{
 const db=new PGlite();
 const [event,legacy,org,owner,other,mailbox,attendee,legacyAttendee,wrongOrg]=Array.from({length:9},randomUUID);
 const sender='organizer@setuflowcrm.com',email='guest@example.invalid',pass='a'.repeat(64);
 const meet=(ev,op,data)=>db.query('select public.setu_workspace_meet_host_v3($1,$2,$3,$4,$5) x',[ev,org,owner,op,JSON.stringify(data)]).then(r=>r.rows[0].x);
 const cal=(ev,op,data,actor=owner,organization=org)=>db.query('select public.setu_workspace_calendar_owner_v3($1,$2,$3,$4,$5) x',[ev,organization,actor,op,JSON.stringify(data)]).then(r=>r.rows[0].x);
 const inMinutes=(m)=>new Date(Date.now()+m*60_000).toISOString();
 const body={sender,startsAt:inMinutes(230),endsAt:inMinutes(290),title:'Rescheduled',timezone:'Asia/Tbilisi',showAs:'busy',
  reminderMinutes:30,reminderChannels:['in_app','email'],description:'Private notes',location:'Room 2',
  expectedSequence:0,audience:[[email,'required']]};
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;
   create table public.calendar_events(id uuid primary key,organization_id uuid,owner_user_id uuid,status text,meeting_provider text,meeting_metadata jsonb,
     is_all_day bool,mail_private bool,starts_at timestamptz,ends_at timestamptz,visibility text,meeting_url text,recurrence_rule text,
     recurrence_series_id uuid,title text,description text,location text,timezone text,show_as text,ics_sequence int,updated_at timestamptz);
   create table public.calendar_attendees(id uuid default gen_random_uuid() primary key,event_id uuid,organization_id uuid,email text,attendee_type text,
     last_invited_sequence int,last_invitation_method text,unique(event_id,email));
   create table public.calendar_event_links(event_id uuid);
   create table public.calendar_reminders(organization_id uuid,event_id uuid,channel text,minutes_before int);
   create table public.organization_members(organization_id uuid,user_id uuid,is_active bool);
   create table public.organization_member_product_access(organization_id uuid,user_id uuid,mail_enabled bool);
   create table public.mail_mailboxes(id uuid,organization_id uuid,status text,address text);
   create table public.mail_mailbox_access(mailbox_id uuid,organization_id uuid,user_id uuid,can_read bool,can_send bool);
   create table public.org_module_grants(organization_id uuid,module_key text,enabled bool);`);
  await db.exec(load('templates/s54_multi_meet_candidate.sql'));await db.exec(load('templates/s54_native_calendar_management.sql'));
  await db.query('insert into public.organization_members values($1,$2,true)',[org,owner]);
  await db.query('insert into public.organization_member_product_access values($1,$2,true)',[org,owner]);
  await db.query("insert into public.org_module_grants values($1,'setu_mail',true)",[org]);
  await db.query("insert into public.mail_mailboxes values($1,$2,'active',$3)",[mailbox,org,sender]);
  await db.query('insert into public.mail_mailbox_access values($1,$2,$3,true,true)',[mailbox,org,owner]);
  for(const ev of [event,legacy])await db.query(`insert into calendar_events values(
   $1,$2,$3,'confirmed','custom','{"setu_meet_v3":true}',false,true,$4,$5,'private',$6,null,null,'Original',null,null,'UTC','busy',0,now())`,[ev,org,owner,inMinutes(120),inMinutes(180),'/meet/event/'+ev]);
  await db.query("insert into public.calendar_attendees values($1,$2,$3,$4,'required',0,'REQUEST')",[legacyAttendee,legacy,org,email]);
  assert.equal((await cal(legacy,'edit',body)).error,'invite_exists');
  await db.exec(load('migrations/'+migration));
  await db.exec(load('templates/s54_active_transcript_notice_candidate.sql'));
  await db.exec(load('templates/s54_updated_guest_invitation_candidate.sql'));
  const alias='c'.repeat(64);
  const issue=(actor=owner,organization=org,aid=attendee,seq=1,hash=alias)=>db.query('select public.setu_workspace_meet_update_invite_v3($1,$2,$3,$4,$5,$6) x',[event,organization,actor,aid,seq,hash]).then(r=>r.rows[0].x);
  await db.exec('set role authenticated');await assert.rejects(cal(event,'bind_invite_sender',{sender}),/permission denied/);await assert.rejects(issue(),/permission denied/);await db.exec('reset role; set role service_role');
  assert.equal(await cal(event,'bind_invite_sender',{sender},other),null);
  assert.equal(await cal(event,'reschedule',body,owner,wrongOrg),null);
  assert.equal((await cal(legacy,'bind_invite_sender',{sender})).bound,false);
  assert.equal((await cal(legacy,'reschedule',body)).error,'unverified_sender');
  assert.equal((await cal(event,'bind_invite_sender',{sender:'other@setuflowcrm.com'})).error,'unverified_sender');
  assert.equal((await cal(event,'bind_invite_sender',{sender})).bound,true);
  const original=await meet(event,'open',{name:'Organizer'});
  await db.exec('reset role');
  await db.query("insert into public.calendar_attendees values($1,$2,$3,$4,'required',0,null)",[attendee,event,org,email]);
  await db.exec('set role service_role');
  const g=await meet(event,'invite',{attendeeId:attendee,inviteHash:pass});
  assert.equal((await cal(event,'reschedule',body)).error,'unconfirmed_attendees');
  await db.exec('reset role');
  await db.query("update public.calendar_attendees set last_invitation_method='REQUEST' where id=$1",[attendee]);
  await db.exec('set role service_role');
  assert.equal((await cal(event,'reschedule',{...body,audience:[['other@example.invalid','required']]})).error,'stale');
  assert.equal((await cal(event,'reschedule',{...body,startsAt:inMinutes(12),endsAt:inMinutes(50)})).error,'invalid');
  const changed=await cal(event,'reschedule',body);assert.deepEqual(changed,{edited:true,sequence:1,total:1});
  assert.equal(await issue(other),false);assert.equal(await issue(owner,wrongOrg),false);assert.equal(await issue(owner,org,legacyAttendee),false);
  assert.equal(await issue(owner,org,attendee,2),false);assert.equal(await issue(owner,org,attendee,1,pass),false);
  assert.equal(await issue(),true);assert.equal(await issue(owner,org,attendee,1,'d'.repeat(64)),false);
  await assert.rejects(db.query('select * from workspace_meet_private.invitation_aliases'),/permission denied/);
  assert.equal((await cal(event,'reschedule',{...body,title:'Race'})).error,'delivery_in_progress');
  assert.equal((await cal(event,'forward',{email:'second@example.invalid'})).error,'delivery_in_progress');
  assert.equal(await cal(event,'finish_reschedule',{sequence:1,status:'accepted',accepted:0}),false);
  assert.equal(await cal(event,'finish_reschedule',{sequence:1,status:'accepted',accepted:1}),true);
  assert.deepEqual(await cal(event,'reschedule',body),{unchanged:true,status:'accepted',sent:1,total:1});
  assert.equal((await cal(event,'reschedule',{...body,title:'Stale version'})).error,'stale');
  const moved=await meet(event,'status',{});
  assert.equal(moved.endsAt,Date.parse(body.endsAt));assert.equal(moved.opensAt,Date.parse(body.startsAt)-15*60_000);
  assert.equal(moved.revision,original.revision);assert.deepEqual(moved.guests,original.guests.concat([{guestId:g.guestId,phase:'invited',name:null}]));
  await assert.rejects(db.query('select * from workspace_meet_private.calendar_update_receipts'),/permission denied/);
  await db.exec('reset role');
  const stored=await db.query('select invite_hash,guest_id,session_hash from workspace_meet_private.guests where event_id=$1',[event]);
  assert.deepEqual(stored.rows,[{invite_hash:pass,guest_id:g.guestId,session_hash:null}]);
  assert.deepEqual((await db.query('select title,meeting_url,ics_sequence from calendar_events where id=$1',[event])).rows,[{title:'Rescheduled',meeting_url:'/meet/event/'+event,ics_sequence:1}]);
  assert.equal((await db.query('select * from calendar_reminders where event_id=$1',[event])).rows.length,2);
  await db.query("update public.calendar_events set starts_at=clock_timestamp()+interval '3 minutes' where id=$1",[event]);
  await db.exec('set role service_role');
  assert.equal((await cal(event,'reschedule',{...body,expectedSequence:1})).error,'started');
  const redeem=await db.query("select setu_workspace_meet_guest_v3($1,'redeem',$2,$3) x",[event,useAlias?alias:pass,JSON.stringify({sessionHash:'b'.repeat(64),name:'Guest'})]);
  assert.equal(redeem.rows[0].x.guestId,g.guestId);assert.equal(redeem.rows[0].x.phase,'waiting');
  const replay=await db.query("select setu_workspace_meet_guest_v3($1,'redeem',$2,$3) x",[event,useAlias?pass:alias,JSON.stringify({sessionHash:'e'.repeat(64),name:'Guest again'})]);assert.equal(replay.rows[0].x,null);
  await db.exec('reset role');
  await db.exec(load('templates/s54_updated_guest_invitation_rollback.sql'));
  await db.exec(load('rollbacks/'+migration));
  assert.equal((await cal(event,'edit',body)).error,'invite_exists');
  assert.equal((await db.query('select count(*)::int n from workspace_meet_private.calendar_update_receipts')).rows[0].n,1);
  assert.equal((await db.query('select ics_sequence from public.calendar_events where id=$1',[event])).rows[0].ics_sequence,1);
 } finally{await db.close();}
});
