import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const migration = (file) => readFileSync(new URL(`../../supabase/migrations/${file}`, import.meta.url), 'utf8');
const target = readdirSync(new URL('../../supabase/migrations/', import.meta.url)).find(name => name.endsWith('_s52_chat_pricing_help.sql'));
const pgImport = process.env.SETU_TEST_PGLITE ? pathToFileURL(process.env.SETU_TEST_PGLITE).href : '@electric-sql/pglite';
const org = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const user = '018a0984-eb34-4d04-9126-9a39874c8881';
const expert = '018a0984-eb34-4d04-9126-9a39874c8882';
const stranger = '018a0984-eb34-4d04-9126-9a39874c8883';
const request = '018a0984-eb34-4d04-9126-9a39874c8884';
const replyId = '018a0984-eb34-4d04-9126-9a39874c8885';
const legacyReq = '018a0984-eb34-4d04-9126-9a39874c8886';
const orgOther = '018a0984-eb34-4d04-9126-9a39874c8887';
const newRequest = '018a0984-eb34-4d04-9126-9a39874c8888';

test('Pricing Help real Postgres paths: private routing, idempotency, restricted evidence and authorization', async () => {
  const { PGlite } = await import(pgImport);
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
      create table auth.users(id uuid primary key);
      create table public.organizations(id uuid primary key);
      create table public.profiles(id uuid primary key,full_name text);
      create table public.organization_members(organization_id uuid,user_id uuid,is_active boolean,display_name text);
      create table public.packaging_intelligence_events(organization_id uuid,created_at timestamptz,event_type text);
      create table public.chat_conversations(
        id uuid primary key,organization_id uuid,conversation_type text,title text,entity_type text,entity_id uuid,created_by uuid,updated_at timestamptz default now());
      create table public.chat_messages(
        id uuid primary key,conversation_id uuid,organization_id uuid,sender_id uuid,sender_name text,content text,message_type text,parent_message_id uuid,
        mentions uuid[],attachments jsonb,created_at timestamptz default now(),edited_at timestamptz);
      create table public.chat_participants(conversation_id uuid,organization_id uuid,user_id uuid,last_read_at timestamptz);
      create table public.chat_reactions(message_id uuid);
      create table public.chat_notifications(organization_id uuid,user_id uuid,conversation_id uuid,message_id uuid,type text,title text,content text,link text);
      insert into auth.users values ('${user}'),('${expert}'),('${stranger}');
      insert into public.organizations values ('${org}'),('${orgOther}');
      insert into public.organization_members values
        ('${org}','${user}',true,'Test salesperson'),('${org}','${expert}',true,'Test Expert'),('${org}','${stranger}',true,'Other salesperson');
    `);
    await db.exec(migration('20261208141541_s52_guru_learning_pilot.sql'));
    await db.exec(migration('20261208142510_s52_guru_expert_dm.sql'));
    await db.exec(`insert into setu_guru_learning_private.pilot_config values ('${org}','${expert}',true)`);
    await db.exec(migration(target));
    const open = (args = {}) => db.query('select * from public.app_s52_open_chat_pricing_help($1,$2,$3,$4,$5)', [
      args.org ?? org,args.user ?? user,args.expert ?? expert,args.request ?? request,args.question ?? 'How do we quote roll form?',
    ]);
    const learn = () => db.query('select key from setu_chat_pricing_private.unit_evidence');
    await db.exec('set role authenticated');
    await assert.rejects(open(), {code:'42501'});
    await assert.rejects(learn(), {code:'42501'});
    await db.exec('reset role; set role service_role');
    await assert.rejects(learn(), {code:'42501'});
    await assert.rejects(open({ expert:stranger }), {code:'42501'});
    await assert.rejects(open({ org:orgOther }), {code:'42501'});
    const first = (await open()).rows[0];
    assert.ok(first.conversation_id);
    assert.deepEqual((await open()).rows[0], first);
    await assert.rejects(open({ question:'Different text' }),{code:'23505'});
    const legacy = await db.query('select * from public.app_s52_open_guru_expert_case($1,$2,$3,$4,$5,null)', [
      org,user,expert,legacyReq,'How do we quote pouches?',
    ]);
    assert.ok(legacy.rows[0].conversation_id);
    await assert.rejects(open({ request:legacyReq,question:'How do we quote pouches?' }),{code:'23505'});
    async function list(actor) {
      return (await db.query('select * from public.app_s52_list_chat_pricing_help($1,$2)', [org,actor])).rows;
    }
    assert.equal((await list(user)).length,1);
    assert.equal((await list(expert)).length,1);
    assert.deepEqual(await list(stranger),[]);
    assert.equal((await list(user))[0].answer,null);
    await assert.rejects(db.query('select * from public.app_s52_reply_guru_expert_case($1,$2,$3,$4,$5)', [
      org,stranger,first.case_id,replyId,'Quote roll form per kg.',
    ]),{code:'42501'});
    const answer = 'Quote roll form per kg.';
    await db.query('select * from public.app_s52_reply_guru_expert_case($1,$2,$3,$4,$5)', [
      org,expert,first.case_id,replyId,answer,
    ]);
    assert.equal((await list(user))[0].answer,answer);
    await db.exec('reset role');
    const notifs = await db.query('select user_id,title,content from public.chat_notifications where conversation_id=$1 order by type', [first.conversation_id]);
    assert.equal(notifs.rows.length,2);
    assert.ok(notifs.rows.some(row => row.user_id === expert && row.title.includes('Akshay') && !row.content.includes('roll form')));
    assert.deepEqual((await learn()).rows,[{key:'roll_form_per_kg'}]);
    const denied = await db.query(`
      select setu_chat_pricing_private.unit_rule('How do we quote roll form?', x) as key
      from unnest($1::text[]) x`, [[
        'Quote roll form per kg for Customer X.', 'Quote roll form per kg, ₹90 for the current deal.',
        'No, do not quote roll form per kg.', 'Quote roll form per kg unless asked for a custom deal.',
        'Quote roll form per kg and give 7% off.',
      ]]);
    assert.ok(denied.rows.every(row => row.key === null));
    assert.equal((await db.query(`select setu_chat_pricing_private.unit_rule('What unit should we use for pouches?','Pouches are quoted per piece.') as key`)).rows[0].key,'pouches_per_piece');
    await db.query('update public.chat_messages set content=$1,edited_at=now() where id=$2', ['Private exception only.',replyId]);
    assert.deepEqual((await learn()).rows,[]);
    await db.query('update public.chat_messages set content=$1,edited_at=now() where id=$2', [answer,replyId]);
    await db.query(`insert into public.chat_messages (id,conversation_id,organization_id,sender_id,content,message_type)
      values (gen_random_uuid(),$1,$2,$3,'But this was for a customer-specific job','user')`, [first.conversation_id,org,user]);
    assert.deepEqual((await learn()).rows,[]);
    await db.exec(`update public.organization_members set is_active=false where user_id='${expert}'; set role service_role;`);
    assert.deepEqual(await list(user),[]);
    await assert.rejects(open({request:newRequest}), {code:'42501'});
  } finally {
    await db.close();
  }
});
