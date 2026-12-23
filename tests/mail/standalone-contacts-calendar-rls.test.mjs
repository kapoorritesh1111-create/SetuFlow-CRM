import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const modulePath=process.env.S54_PGLITE_MODULE;
const migration='supabase/migrations/20261223192000_s54_mail_personal_contact_calendar_isolation.sql';
const A='10000000-0000-4000-8000-000000000001', B='10000000-0000-4000-8000-000000000002', O='20000000-0000-4000-8000-000000000001', P='20000000-0000-4000-8000-000000000002', box='30000000-0000-4000-8000-000000000001';
const privateEvent='40000000-0000-4000-8000-000000000001',legacyEvent='40000000-0000-4000-8000-000000000002';
test('Postgres restrictive policies prevent cross-owner mail contact and calendar access without changing legacy events', {skip:!modulePath},async()=>{
 const {PGlite}=await import(modulePath);const db=new PGlite();
 const role=async uid=>db.exec(`reset role;set role authenticated;set request.jwt.claim.sub='${uid}'`);
 const rows=async sql=>(await db.query(sql)).rows;
 try{
 await db.exec(`
 create role anon;create role authenticated;create schema auth;
 create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
 create table public.organizations(id uuid primary key);
 create table public.organization_members(organization_id uuid,user_id uuid,is_active boolean);
 create table public.org_module_grants(organization_id uuid,module_key text,enabled boolean);
 create table public.organization_member_product_access(organization_id uuid,user_id uuid,mail_enabled boolean);
 create table public.mail_mailboxes(id uuid primary key,organization_id uuid,status text);
 create table public.mail_mailbox_access(mailbox_id uuid,organization_id uuid,user_id uuid,can_read boolean);
 create table public.calendar_events(id uuid primary key,organization_id uuid,owner_user_id uuid,visibility text);
 create table public.calendar_attendees(id integer primary key,event_id uuid,organization_id uuid);
 create table public.calendar_reminders(id integer primary key,event_id uuid,organization_id uuid);
 create table public.calendar_event_links(id integer primary key,event_id uuid,organization_id uuid);
 create table public.contacts(id integer primary key,organization_id uuid,created_by uuid);
 grant select on public.organization_members,public.org_module_grants,public.organization_member_product_access,public.mail_mailboxes,public.mail_mailbox_access to authenticated;
 grant select,insert,update,delete on public.calendar_events,public.calendar_attendees,public.calendar_reminders,public.calendar_event_links,public.contacts to authenticated;
 insert into auth.users values('${A}'),('${B}');
 insert into public.organizations values('${O}'),('${P}');
 insert into public.organization_members values('${O}','${A}',true),('${O}','${B}',true);
 insert into public.org_module_grants values('${O}','setu_mail',true);
 insert into public.organization_member_product_access values('${O}','${A}',true),('${O}','${B}',true);
 insert into public.mail_mailboxes values('${box}','${O}','active');
 insert into public.mail_mailbox_access values('${box}','${O}','${A}',true),('${box}','${O}','${B}',true);
 insert into public.calendar_events values('${legacyEvent}','${O}','${A}','organization');
 insert into public.contacts values(1,'${O}','${A}');
 `);
 // Simulate broad existing permissive CRM policies; migration must ADD restrictions without replacing these.
 for(const table of ['calendar_events','calendar_attendees','calendar_reminders','calendar_event_links','contacts'])await db.exec(`alter table public.${table} enable row level security;create policy legacy_org on public.${table} for all to authenticated using (organization_id='${O}') with check(organization_id='${O}');`);
 await db.exec(readFileSync(migration,'utf8'));
 await role(A);
 await db.exec(`insert into public.mail_personal_contacts(organization_id,created_by,first_name,email) values('${O}','${A}','A private','same@example.test');insert into public.calendar_events(id,organization_id,owner_user_id,visibility,mail_private) values('${privateEvent}','${O}','${A}','private',true);insert into public.calendar_attendees values(1,'${privateEvent}','${O}'),(2,'${legacyEvent}','${O}');insert into public.calendar_reminders values(1,'${privateEvent}','${O}'),(2,'${legacyEvent}','${O}');insert into public.calendar_event_links values(2,'${legacyEvent}','${O}');`);
 await assert.rejects(db.exec(`insert into public.mail_personal_contacts(organization_id,created_by,first_name,email) values('${P}','${A}','Wrong org','bad@example.test')`));
 await assert.rejects(db.exec(`update public.calendar_events set mail_private=false where id='${privateEvent}'`));
 await assert.rejects(db.exec(`update public.calendar_events set mail_private=true,visibility='private' where id='${legacyEvent}'`));
 await assert.rejects(db.exec(`update public.calendar_events set visibility='organization' where id='${privateEvent}'`));
 await assert.rejects(db.exec(`insert into public.calendar_event_links values(1,'${privateEvent}','${O}')`));
 await role(B);
 assert.deepEqual(await rows('select first_name from public.mail_personal_contacts'),[]);
 await db.exec(`insert into public.mail_personal_contacts(organization_id,created_by,first_name,email) values('${O}','${B}','B private','same@example.test')`);
 assert.deepEqual(await rows('select first_name from public.mail_personal_contacts'),[{first_name:'B private'}]);
 assert.deepEqual(await rows(`update public.mail_personal_contacts set first_name='Stolen' where created_by='${A}' returning first_name`),[]);
 assert.deepEqual(await rows('select id from public.contacts'),[{id:1}]); // CRM table unchanged
 assert.deepEqual(await rows('select id from public.calendar_events'),[{id:legacyEvent}]);
 assert.deepEqual(await rows('select id from public.calendar_attendees'),[{id:2}]);
 assert.deepEqual(await rows('select id from public.calendar_reminders'),[{id:2}]);
 assert.deepEqual(await rows('select id from public.calendar_event_links'),[{id:2}]);
 assert.deepEqual(await rows(`update public.calendar_events set visibility='organization' where id='${privateEvent}' returning id`),[]);
 assert.deepEqual(await rows(`update public.calendar_events set visibility='private' where id='${legacyEvent}' returning id`),[{id:legacyEvent}]);
 await db.exec(`reset role;update public.organization_member_product_access set mail_enabled=false where user_id='${B}'`);
 await role(B);
 assert.deepEqual(await rows('select first_name from public.mail_personal_contacts'),[]);
 await assert.rejects(db.exec(`insert into public.mail_personal_contacts(organization_id,created_by,first_name,email) values('${O}','${B}','Disabled','bad@example.test')`));
 }finally{await db.close()}
});
