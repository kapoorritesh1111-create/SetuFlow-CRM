import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const modulePath = process.env.S52_PGLITE_MODULE;
const ids = (n) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
test('Stark Guru expert conversations store one private, retry-safe DM with no public attachment or ordinary-chat change', { skip: !modulePath }, async () => {
  const { PGlite } = await import(modulePath);
  const db = new PGlite();
  const stark = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
  const [asker, expert, other, outsider, otherOrg, requestId, ordinary, channel] = Array.from({length: 8}, (_,i)=>ids(i+1));
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth;
      grant usage on schema auth to authenticated;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
      create table auth.users(id uuid primary key);
      create table organizations(id uuid primary key);
      create table organization_members(organization_id uuid, user_id uuid, is_active bool, display_name text);
      create table profiles(id uuid primary key, full_name text);
      create table packaging_intelligence_events(organization_id uuid,event_type text,created_at timestamptz default now());
      create table chat_conversations(id uuid primary key, organization_id uuid, conversation_type text check (conversation_type in ('channel','dm','group','entity_thread','system')),
        title text, entity_type text, entity_id uuid, created_by uuid, updated_at timestamptz default now());
      create table chat_messages(id uuid primary key default gen_random_uuid(), conversation_id uuid references chat_conversations on delete cascade,
        organization_id uuid, sender_id uuid, sender_name text, content text, message_type text check (message_type in ('user','system','bot')),
        mentions uuid[] default '{}', attachments jsonb default '[]', parent_message_id uuid, pinned_at timestamptz,
        created_at timestamptz default now());
      create table chat_participants(conversation_id uuid references chat_conversations on delete cascade, organization_id uuid,
        user_id uuid, last_read_at timestamptz, primary key(conversation_id,user_id));
      create table chat_notifications(organization_id uuid,user_id uuid,conversation_id uuid,message_id uuid,type text check (type in ('mention','reply','system','assignment','approval','escalation')),title text,content text,link text);
      create table chat_reactions(message_id uuid references chat_messages on delete cascade,user_id uuid,emoji text);
      alter table chat_conversations enable row level security;
      alter table chat_messages enable row level security;
      alter table chat_participants enable row level security;
      alter table chat_notifications enable row level security;
      alter table chat_reactions enable row level security;
      grant select,insert,update,delete on organization_members,chat_conversations,chat_messages,chat_participants,chat_notifications,chat_reactions to authenticated,service_role;
      create policy old_chat_conversations on chat_conversations to authenticated using
        (organization_id in (select organization_id from organization_members where user_id=auth.uid()));
      create policy old_chat_messages on chat_messages to authenticated using
        (organization_id in (select organization_id from organization_members where user_id=auth.uid()));
      create policy old_chat_participants on chat_participants to authenticated using
        (organization_id in (select organization_id from organization_members where user_id=auth.uid()));
      create policy old_chat_notifications on chat_notifications to authenticated using (user_id=auth.uid());
      create policy old_chat_reactions on chat_reactions to authenticated using (true);
    `);
    await db.query('insert into organizations values ($1),($2)',[stark,otherOrg]);
    await db.query('insert into auth.users values ($1),($2),($3),($4)',[asker,expert,other,outsider]);
    await db.query(`insert into organization_members values ($1,$2,true,'Staff'),($1,$3,true,'Akshay'),($1,$4,true,'Colleague'),($5,$6,true,'Other tenant')`,[stark,asker,expert,other,otherOrg,outsider]);
    await db.query(`insert into chat_conversations (id,organization_id,conversation_type) values ($1,$3,'dm'),($2,$3,'channel')`,[ordinary,channel,stark]);
    await db.query(`insert into chat_messages (conversation_id,organization_id,sender_id,sender_name,content,message_type,attachments)
      values ($1,$3,$4,'Staff','Ordinary direct message','user','[{"name":"existing.pdf"}]'),($2,$3,$4,'Staff','Existing channel message','user','[]')`,[ordinary,channel,stark,asker]);
    await db.exec(readFileSync('supabase/migrations/20261208141541_s52_guru_learning_pilot.sql','utf8'));
    await db.query('insert into setu_guru_learning_private.pilot_config(organization_id,expert_user_id,enabled) values($1,$2,true)',[stark,expert]);
    const migration = readFileSync('supabase/migrations/20261208142510_s52_guru_expert_dm.sql','utf8');
    const rollback = readFileSync('supabase/rollbacks/20261208142510_s52_guru_expert_dm.sql','utf8');
    await db.exec(migration);
    await db.exec(rollback);
    await db.exec(migration);

    const open = (question='Can we quote a sample in roll form?', id=requestId) => db.query(
      'select * from app_s52_open_guru_expert_case($1,$2,$3,$4,$5,$6)',
      [stark,asker,expert,id,question,'/quotes']);
    await db.exec('set role service_role');
    const first=(await open()).rows[0];
    assert.ok(first.case_id && first.conversation_id && first.message_id);
    const chat = (await db.query('select conversation_type,entity_type,entity_id from chat_conversations where id=$1',[first.conversation_id])).rows[0];
    assert.deepEqual(chat,{conversation_type:'entity_thread',entity_type:'guru_expert',entity_id:null});
    assert.deepEqual((await open()).rows[0],first);
    await assert.rejects(open('A different question'), {code:'23505'});
    await assert.rejects(db.query('select * from app_s52_open_guru_expert_case($1,$2,$3,$4,$5,null)',
      [stark,asker,other,ids(20),'No expert authorization']), {code:'42501'});
    await assert.rejects(db.query('select * from app_s52_open_guru_expert_case($1,$2,$3,$4,$5,null)',
      [otherOrg,outsider,expert,requestId,'Other tenant']), {code:'42501'});
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int n from chat_notifications')).rows[0].n,1);
    assert.equal((await db.query('select content from chat_notifications')).rows[0].content,'Open Setu Chat to read the question.');
    assert.equal((await db.query('select type from chat_notifications')).rows[0].type,'escalation');
    const conv=first.conversation_id;
    const message=first.message_id;
    const list = (user) => db.query('select * from app_s52_list_guru_expert_cases($1,$2)',[stark,user]);
    assert.equal((await list(asker)).rows[0].context_path,'/quotes');
    assert.equal((await list(other)).rows.length,0);
    const source = async (user) => (await db.query('select app_s52_guru_pilot_expert_source($1,$2) allowed',[user,first.case_id])).rows[0].allowed;
    assert.equal(await source(expert),false);
    const knowledgeQuestion='How do we quote centre seal packaging film in roll form?';
    const publish=(actor, text, replaces=null, caseKey=first.case_id)=>db.query(
      "select * from app_s52_guru_pilot_publish($1,$2,$3,'expert',$4,$5)",
      [actor,knowledgeQuestion,text,replaces,caseKey]);
    const lookup=(actor)=>db.query("select * from app_s52_guru_pilot_answer($1,$2,'packaging')",
      [actor,'How do we quote center seal packaging film as a reel?']);
    await assert.rejects(publish(expert,'Check the approved roll-form specification.'),{code:'22023'});
    await assert.rejects(publish(asker,'Check the approved roll-form specification.'),{code:'42501'});
    assert.equal((await lookup(other)).rows.length,0);


    const as = async (user) => {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
      await db.exec('set role authenticated');
    };
    await as(asker);
    assert.match((await db.query('select content from chat_messages where id=$1',[message])).rows[0].content,/roll form/);
    await assert.rejects(list(asker), {code:'42501'});
    await db.exec('reset role');
    await as(other);
    assert.equal((await db.query('select id from chat_conversations where id=$1',[conv])).rows.length,0);
    assert.equal((await db.query('select id from chat_messages where id=$1',[message])).rows.length,0);
    assert.equal((await db.query('select user_id from chat_participants where conversation_id=$1',[conv])).rows.length,0);
    const existing = (await db.query('select content from chat_messages order by content')).rows.map(r=>r.content);
    assert.deepEqual(existing,['Existing channel message','Ordinary direct message']);
    await db.exec('reset role');

    const send = (sender,text,attachments='[]') => db.query(
      `insert into chat_messages (conversation_id,organization_id,sender_id,sender_name,content,message_type,attachments,parent_message_id)
       values ($1,$2,$3,'Staff',$4,'user',$5,$6)`,[conv,stark,sender,text,attachments,message]);
    await assert.rejects(send(expert,'Not a private upload','[{"name":"voice.mp3"}]'),{code:'42501'});
    await send(expert,'Use the approved roll form calculator.');
    assert.equal((await list(asker)).rows[0].answer,'Use the approved roll form calculator.');
    assert.equal((await list(expert)).rows[0].answer,'Use the approved roll form calculator.');
    assert.equal(await source(expert),true);
    assert.equal(await source(asker),false);
    assert.equal(await source(other),false);
    const reply = (user) => db.query('select * from app_s52_reply_guru_expert_case($1,$2,$3,$4,$5)',
      [stark,user,first.case_id,ids(12),'Reviewed voice transcription.']);
    await assert.rejects(reply(asker),{code:'42501'});
    const voiceReply = (await reply(expert)).rows[0];
    assert.deepEqual((await reply(expert)).rows[0], voiceReply);
    assert.equal((await db.query('select count(*)::int n from chat_notifications where message_id=$1',[voiceReply.message_id])).rows[0].n,1);
    assert.equal((await list(asker)).rows[0].answer,'Reviewed voice transcription.');
    assert.equal((await db.query('select attachments from chat_messages where id=$1',[voiceReply.message_id])).rows[0].attachments.length,0);
    assert.equal((await lookup(other)).rows.length,0,'Private DM text must not become public knowledge automatically');
    const published = (await publish(expert,'Check the approved roll-form specification.')).rows[0];
    const answer = (await lookup(other)).rows[0];
    assert.equal(answer.knowledge_id,published.id);
    assert.equal(answer.answer,'Check the approved roll-form specification.');
    assert.deepEqual(Object.keys(answer).sort(),['answer','knowledge_id','title','version']);
    assert.equal((await lookup(outsider)).rows.length,0);
    const revision = (await publish(expert,'Use the approved roll-form specification, then confirm the construction.',published.id,null)).rows[0];
    assert.equal(revision.version,2);
    assert.equal((await lookup(other)).rows[0].knowledge_id,revision.id);
    assert.equal((await db.query('select source_case_id from setu_guru_learning_private.knowledge where id=$1',[revision.id])).rows[0].source_case_id,first.case_id);
    for(let i=100; i<109; i++) await open('Additional question '+i,ids(i));
    await assert.rejects(open('Daily limit reached',ids(110)),{code:'54000'});
    assert.deepEqual((await open()).rows[0],first,'Retries do not spend the new-question limit');
    await db.query('update organization_members set is_active=false where user_id=$1',[asker]);
    await as(asker);
    assert.equal((await db.query('select id from chat_messages where id=$1',[message])).rows.length,0);
    await db.exec('reset role');
    assert.equal((await list(asker)).rows.length,0);
    await assert.rejects(db.exec(rollback), /Private Guru conversations still exist/);
    await db.exec('rollback');
  } finally { await db.close(); }
});
