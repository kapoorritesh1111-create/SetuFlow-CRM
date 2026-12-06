import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const existing = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const other = 'b97913cb-3b95-4247-8ced-ffdc0d392d2b';
const user = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [anita, simran, internal, legacyEmail, legacyName, invite, lead] = [1,2,3,4,5,6,7].map(user);
const migration = '20261206042155_s52_stark_inbound_support_assignment.sql';
const read = group => readFileSync(new URL(`../../supabase/${group}/${migration}`, import.meta.url), 'utf8');

test('Stark intake excludes Support without blocking work or changing existing routing', async () => {
  const { PGlite } = await import(process.env.S52_PGLITE_MODULE || '@electric-sql/pglite');
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create table public.organization_members(id uuid, organization_id uuid, user_id uuid, is_active bool, is_internal_support bool);
      create table public.profiles(id uuid, email text, full_name text);
      create table public.organization_invitations(id uuid, organization_id uuid, email text, metadata jsonb);
      create table public.roles(id int, name text);
      create table public.user_roles(organization_member_id uuid, role_id int);
      create table public.chat_presence(organization_id uuid,user_id uuid,last_seen_at timestamptz,status text);
      create table public.audit_logs(organization_id uuid,entity_type text,entity_id uuid,action text,payload jsonb);
      create table public.leads(id uuid,organization_id uuid,owner_user_id uuid,updated_at timestamptz);
      create table public.lead_assignment_history(lead_id uuid);
      create table public.lead_intake_staging(
        id uuid primary key default gen_random_uuid(), organization_id uuid, source_provider text,
        interakt_assignee_name text, setu_assigned_user_id uuid, setu_assigned_invitation_id uuid,
        setu_assigned_email text, setu_assigned_name text, setu_assigned_at timestamptz, setu_assignment_origin text,
        qualified_lead_id uuid, created_at timestamptz default now(), updated_at timestamptz default now(), qualified_by uuid, qualification_notes text
      );
      insert into roles values (1,'sales');
      insert into profiles values
        ('${anita}','anita.singh@starkpackmate.com','Anita Singh'),
        ('${simran}','cse@starkpackmate.com','Simran'),
        ('${internal}','operator@example.invalid','Internal Operator'),
        ('${legacyEmail}','SUPPORT@example.invalid','Workspace Operator'),
        ('${legacyName}','legacy@example.invalid',' support@example.invalid ');
      insert into organization_members select id,'${existing}',id,true,id='${internal}' from profiles;
      insert into user_roles select id,1 from profiles;
      insert into organization_invitations values ('${invite}','${existing}','support@example.invalid','{}');
      insert into lead_intake_staging (organization_id,source_provider,setu_assigned_email,setu_assignment_origin)
        values ('${existing}','interakt','operator@example.invalid','setu_auto');
      insert into lead_intake_staging (organization_id,source_provider,setu_assigned_user_id,setu_assignment_origin)
        values ('${existing}','interakt','${internal}','manual');
      insert into chat_presence values ('${existing}','${internal}',now(),'online');
      insert into leads values ('${lead}','${existing}','${anita}',now());
    `);
    await db.exec(read('migrations'));
    await db.exec(`
      create trigger trg_assign_stark_inbound_sales_owner before insert on lead_intake_staging
        for each row execute function public.assign_stark_inbound_sales_owner();
      create trigger trg_sync_stark_interakt_owner_on_change before update on lead_intake_staging
        for each row execute function public.sync_stark_interakt_owner_on_change();
      create trigger member_activated after update on organization_members
        for each row execute function public.resolve_stark_inbound_assignment_for_member();
    `);
    const row = async (sql, args) => (await db.query(sql,args)).rows[0];
    const incoming = (provider, name, org=existing) => row(
      'insert into lead_intake_staging(organization_id,source_provider,interakt_assignee_name) values ($1,$2,$3) returning *',
      [org,provider,name],
    );
    const intake = await incoming('indiamart',null);
    assert.equal(intake.setu_assigned_user_id,anita);
    const assigned = await incoming('interakt','simran simran');
    assert.equal(assigned.setu_assigned_user_id,simran);
    const first = await incoming('interakt',null);
    const second = await incoming('interakt',null);
    assert.deepEqual(new Set([first.setu_assigned_user_id,second.setu_assigned_user_id]),new Set([anita,simran]));
    for(const support of ['Internal Operator','Workspace Operator','support@example.invalid','legacy@example.invalid']) {
      assert.equal((await incoming('interakt',support)).setu_assigned_user_id,null);
      const notOverwritten = await row('update lead_intake_staging set interakt_assignee_name=$2 where id=$1 returning *',[assigned.id,support]);
      assert.equal(notOverwritten.setu_assigned_user_id,simran);
    }
    const kept = await row(`update lead_intake_staging set qualified_by=$2,qualification_notes='Worked by Support'
      where id=$1 returning *`,[intake.id,internal]);
    assert.equal(kept.setu_assigned_user_id,anita);
    assert.equal(kept.qualified_by,internal);
    const ownLinked = await row(`insert into lead_intake_staging(organization_id,source_provider,
      setu_assigned_user_id,setu_assignment_origin,qualified_lead_id) values ($1,'interakt',$2,'interakt',$3) returning *`,[existing,anita,lead]);
    await db.query("update lead_intake_staging set interakt_assignee_name='Internal Operator' where id=$1",[ownLinked.id]);
    assert.equal((await row('select owner_user_id from leads where id=$1',[lead])).owner_user_id,anita);
    for(const id of [internal,legacyEmail,legacyName]) {
      await assert.rejects(db.query("update lead_intake_staging set setu_assigned_user_id=$2 where id=$1",[intake.id,id]), {code:'23514'});
      await assert.rejects(db.query("insert into lead_intake_staging(organization_id,source_provider,setu_assigned_user_id) values ($1,'interakt',$2)",[existing,id]), {code:'23514'});
    }
    await assert.rejects(db.query("update lead_intake_staging set setu_assigned_invitation_id=$2 where id=$1",[intake.id,invite]), {code:'23514'});
    await db.query("update organization_members set is_active=true where user_id=$1",[internal]);
    assert.equal((await row("select setu_assigned_user_id from lead_intake_staging where setu_assigned_email='operator@example.invalid'")).setu_assigned_user_id,null);
    assert.ok(await row("update lead_intake_staging set qualification_notes='Legacy row stays readable and editable' where setu_assigned_user_id=$1 returning id",[internal]));
    assert.ok(await row("insert into lead_intake_staging(organization_id,source_provider,setu_assigned_user_id) values ($1,'interakt',$2) returning id",[other,internal]));
    await db.exec(read('rollbacks'));
    assert.equal((await incoming('indiamart',null)).setu_assigned_user_id,anita);
    assert.ok(await row("update lead_intake_staging set setu_assigned_user_id=$2 where id=$1 returning id",[intake.id,internal]));
  } finally {
    await db.close();
  }
});
