import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {build} from 'esbuild';
const {PGlite}=await import(process.env.SETU_TEST_PGLITE_MODULE||'@electric-sql/pglite').catch(()=>({PGlite:null}));
test('standalone Calendar exposes only exact private native owner link; external auth and other relative URLs stay hidden',async()=>{
 const bundle=await build({entryPoints:['src/lib/mail/standalone-calendar.ts'],bundle:true,write:false,platform:'node',format:'esm'});
 const {standaloneCalendarEvent}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
 const id=randomUUID(),link='/meet/event/'+id,event={id,mail_private:true,visibility:'private',meeting_provider:'custom',meeting_metadata:{setu_meet_v3:true,secret:'do not expose'},calendar_event_links:[],meeting_url:link};
 assert.equal(standaloneCalendarEvent(event).meeting_url,link);
 assert.deepEqual(standaloneCalendarEvent(event).meeting_metadata,{setu_meet_v3:true});
 for(const altered of [{...event,meeting_url:'/meet/event/'+randomUUID()},{...event,mail_private:false},{...event,meeting_metadata:{}},{...event,meeting_url:link+'?token=unsafe'},{...event,meeting_url:'//evil.example'}])assert.equal(standaloneCalendarEvent(altered).meeting_url,null);
});
test('serialized service-only native edit and forward refuse nonowner, existing guests, duplicate and fifth guest',{skip:!PGlite},async()=>{
 const db=new PGlite();const [e,o,u,other]=Array.from({length:4},randomUUID);
 try{
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create table public.calendar_events(id uuid primary key,organization_id uuid,owner_user_id uuid,status text,meeting_provider text,meeting_metadata jsonb,is_all_day bool,mail_private bool,starts_at timestamptz,ends_at timestamptz,visibility text,meeting_url text,recurrence_rule text,recurrence_series_id uuid,title text,description text,location text,timezone text,show_as text,ics_sequence int,updated_at timestamptz);
 create table public.calendar_attendees(id uuid default gen_random_uuid() primary key,event_id uuid,organization_id uuid,email text,attendee_type text,unique(event_id,email));
 create table public.calendar_event_links(event_id uuid);
 create table public.calendar_reminders(organization_id uuid,event_id uuid,channel text,minutes_before int);
 create table public.organization_members(organization_id uuid,user_id uuid,is_active bool);
 create table public.organization_member_product_access(organization_id uuid,user_id uuid,mail_enabled bool);
 create table public.mail_mailboxes(id uuid,organization_id uuid,status text);
 create table public.mail_mailbox_access(mailbox_id uuid,organization_id uuid,user_id uuid,can_read bool);
 create table public.org_module_grants(organization_id uuid,module_key text,enabled bool);`);
 await db.exec(readFileSync('supabase/templates/s54_multi_meet_candidate.sql','utf8'));
 await db.exec(readFileSync('supabase/templates/s54_native_calendar_management.sql','utf8'));
 await db.query("insert into calendar_events values($1,$2,$3,'confirmed','custom',$5::jsonb,false,true,now()+interval '2 hours',now()+interval '3 hours','private',$4,null,null,'Original',null,null,'UTC','busy',0,now())",[e,o,u,'/meet/event/'+e,JSON.stringify({setu_meet_v3:true})]);
 await db.query("insert into organization_members values($1,$2,true)",[o,u]);
 await db.query("insert into organization_member_product_access values($1,$2,true)",[o,u]);
 const mb=randomUUID();await db.query("insert into mail_mailboxes values($1,$2,'active')",[mb,o]);await db.query("insert into mail_mailbox_access values($1,$2,$3,true)",[mb,o,u]);await db.query("insert into org_module_grants values($1,'setu_mail',true)",[o]);
 const call=async(op,data,actor=u)=>(await db.query('select public.setu_workspace_calendar_owner_v3($1,$2,$3,$4,$5) x',[e,o,actor,op,JSON.stringify(data)])).rows[0].x;
 const edit={title:'Updated',description:'Agenda',location:'Office',timezone:'UTC',showAs:'busy',startsAt:new Date(Date.now()+7200000).toISOString(),endsAt:new Date(Date.now()+10800000).toISOString(),reminderMinutes:15,reminderChannels:['in_app']};
 await db.exec('set role authenticated');await assert.rejects(call('edit',edit),/permission denied/);await db.exec('reset role;set role service_role');
 assert.equal(await call('edit',edit,other),null);assert.equal((await call('edit',edit)).edited,true);
 assert.ok((await call('forward',{email:'guest0@example.invalid'})).attendeeId);
 assert.equal((await call('edit',edit)).error,'invite_exists');
 assert.equal((await call('forward',{email:'guest0@example.invalid'})).error,'already_invited');
 for(let i=1;i<4;i++)assert.ok((await call('forward',{email:'guest'+i+'@example.invalid'})).attendeeId);
 assert.equal((await call('forward',{email:'guest4@example.invalid'})).error,'capacity');
 }finally{await db.close();}
});
