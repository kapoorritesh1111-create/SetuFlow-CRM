begin;

create schema if not exists guru_expert_private;
revoke all on schema guru_expert_private from public, anon, authenticated;
grant usage on schema guru_expert_private to authenticated;

create table public.guru_expert_cases (
  id uuid primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade
    check (organization_id = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid),
  requester_id uuid not null references auth.users(id),
  expert_id uuid not null references auth.users(id),
  request_id uuid not null,
  request_fingerprint text not null,
  context_path text,
  conversation_id uuid not null unique references public.chat_conversations(id) on delete cascade,
  question_message_id uuid not null references public.chat_messages(id) deferrable initially deferred,
  created_at timestamptz not null default now(),
  check (requester_id <> expert_id),
  unique (organization_id, requester_id, request_id)
);
create index guru_expert_cases_expert_latest_idx
  on public.guru_expert_cases (organization_id, expert_id, created_at desc);
create index guru_expert_cases_requester_latest_idx
  on public.guru_expert_cases (organization_id, requester_id, created_at desc);
alter table public.guru_expert_cases enable row level security;
alter table public.guru_expert_cases force row level security;
revoke all on public.guru_expert_cases from public, anon, authenticated;

-- These helpers are private to the database and avoid recursive Chat RLS policies.
create function guru_expert_private.chat_conversation_visible(p_conversation_id uuid, p_user_id uuid)
returns boolean language sql stable security definer
set search_path = pg_catalog, public
as $$
  select not exists (
    select 1 from public.chat_conversations c
    where c.id = p_conversation_id and c.entity_type = 'guru_expert'
      and not exists (
        select 1 from public.guru_expert_cases e
          join public.organization_members m
            on m.organization_id = e.organization_id and m.user_id = p_user_id and m.is_active
        where e.conversation_id = c.id and e.organization_id = c.organization_id
          and p_user_id in (e.requester_id, e.expert_id)
      )
  );
$$;

create function guru_expert_private.chat_conversation_is_ordinary(p_conversation_id uuid)
returns boolean language sql stable security definer
set search_path = pg_catalog, public
as $$
  select not exists (
    select 1 from public.chat_conversations c
    where c.id = p_conversation_id and c.entity_type = 'guru_expert'
  );
$$;

create function guru_expert_private.chat_reaction_conversation_visible(p_message_id uuid, p_user_id uuid)
returns boolean language sql stable security definer
set search_path = pg_catalog, public
as $$
  select not exists (
    select 1 from public.chat_messages m where m.id = p_message_id
      and not guru_expert_private.chat_conversation_visible(m.conversation_id, p_user_id)
  );
$$;

revoke all on all functions in schema guru_expert_private from public, anon, authenticated;
grant execute on function guru_expert_private.chat_conversation_visible(uuid, uuid) to authenticated;
grant execute on function guru_expert_private.chat_conversation_is_ordinary(uuid) to authenticated;
grant execute on function guru_expert_private.chat_reaction_conversation_visible(uuid, uuid) to authenticated;

-- Add restrictive gates without granting access or replacing ordinary Chat policies.
create policy guru_expert_conversations_participant_select on public.chat_conversations
  as restrictive for select to authenticated
  using (entity_type is distinct from 'guru_expert' or
         guru_expert_private.chat_conversation_visible(id, (select auth.uid())));
create policy guru_expert_conversations_reserved_insert on public.chat_conversations
  as restrictive for insert to authenticated with check (entity_type is distinct from 'guru_expert');
create policy guru_expert_conversations_reserved_update on public.chat_conversations
  as restrictive for update to authenticated
  using (entity_type is distinct from 'guru_expert') with check (entity_type is distinct from 'guru_expert');
create policy guru_expert_conversations_reserved_delete on public.chat_conversations
  as restrictive for delete to authenticated using (entity_type is distinct from 'guru_expert');

create policy guru_expert_messages_participant_select on public.chat_messages
  as restrictive for select to authenticated
  using (guru_expert_private.chat_conversation_visible(conversation_id, (select auth.uid())));
create policy guru_expert_messages_api_insert on public.chat_messages
  as restrictive for insert to authenticated
  with check (guru_expert_private.chat_conversation_is_ordinary(conversation_id));
create policy guru_expert_messages_api_update on public.chat_messages
  as restrictive for update to authenticated
  using (guru_expert_private.chat_conversation_is_ordinary(conversation_id))
  with check (guru_expert_private.chat_conversation_is_ordinary(conversation_id));
create policy guru_expert_messages_api_delete on public.chat_messages
  as restrictive for delete to authenticated using (guru_expert_private.chat_conversation_is_ordinary(conversation_id));

create policy guru_expert_participants_participant_select on public.chat_participants
  as restrictive for select to authenticated
  using (guru_expert_private.chat_conversation_visible(conversation_id, (select auth.uid())));
create policy guru_expert_participants_api_insert on public.chat_participants
  as restrictive for insert to authenticated
  with check (guru_expert_private.chat_conversation_is_ordinary(conversation_id));
create policy guru_expert_participants_api_update on public.chat_participants
  as restrictive for update to authenticated
  using (guru_expert_private.chat_conversation_is_ordinary(conversation_id))
  with check (guru_expert_private.chat_conversation_is_ordinary(conversation_id));
create policy guru_expert_participants_api_delete on public.chat_participants
  as restrictive for delete to authenticated using (guru_expert_private.chat_conversation_is_ordinary(conversation_id));

create policy guru_expert_reactions_participant_gate on public.chat_reactions
  as restrictive for all to authenticated
  using (guru_expert_private.chat_reaction_conversation_visible(message_id, (select auth.uid())))
  with check (guru_expert_private.chat_reaction_conversation_visible(message_id, (select auth.uid())));

create policy guru_expert_notification_participant_gate on public.chat_notifications
  as restrictive for all to authenticated
  using (guru_expert_private.chat_conversation_visible(conversation_id, (select auth.uid())))
  with check (guru_expert_private.chat_conversation_visible(conversation_id, (select auth.uid())));

-- The service routes also protect access. Independently keep pilot participants fixed
-- and disallow public attachments even from a service-role write.
create function guru_expert_private.guard_chat_participant()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'UPDATE' and (
    old.conversation_id, old.organization_id, old.user_id
  ) is distinct from (
    new.conversation_id, new.organization_id, new.user_id
  ) and not guru_expert_private.chat_conversation_is_ordinary(old.conversation_id) then
    raise exception 'Guru conversation participants cannot change' using errcode='42501';
  end if;
  if not guru_expert_private.chat_conversation_visible(new.conversation_id, new.user_id) then
    raise exception 'Guru conversation participant is not authorized' using errcode='42501';
  end if;
  if not guru_expert_private.chat_conversation_is_ordinary(new.conversation_id)
     and not exists (select 1 from public.guru_expert_cases e
       where e.conversation_id=new.conversation_id and e.organization_id=new.organization_id) then
    raise exception 'Guru conversation organization is not authorized' using errcode='42501';
  end if;
  return new;
end;
$$;
create trigger guru_expert_participant_guard
  before insert or update on public.chat_participants
  for each row execute function guru_expert_private.guard_chat_participant();

create function guru_expert_private.guard_chat_message()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'UPDATE' and (
    old.conversation_id, old.organization_id, old.sender_id
  ) is distinct from (
    new.conversation_id, new.organization_id, new.sender_id
  ) and not guru_expert_private.chat_conversation_is_ordinary(old.conversation_id) then
    raise exception 'Guru message identity cannot change' using errcode='42501';
  end if;
  if not guru_expert_private.chat_conversation_is_ordinary(new.conversation_id) then
    if not guru_expert_private.chat_conversation_visible(new.conversation_id, new.sender_id)
       or not exists (
         select 1 from public.guru_expert_cases e
         where e.conversation_id=new.conversation_id and e.organization_id=new.organization_id
           and coalesce(cardinality(new.mentions),0)=0
       ) or coalesce(new.attachments, '[]'::jsonb) <> '[]'::jsonb then
      raise exception 'Guru messages must be private to the case and cannot include public attachments' using errcode='42501';
    end if;
  end if;
  return new;
end;
$$;
create trigger guru_expert_message_guard
  before insert or update on public.chat_messages
  for each row execute function guru_expert_private.guard_chat_message();

revoke all on function guru_expert_private.guard_chat_participant() from public, anon, authenticated;
revoke all on function guru_expert_private.guard_chat_message() from public, anon, authenticated;

-- Service-only transaction. A request ID retries atomically, with no duplicate
-- conversation, message, or notification. The same ID cannot be reused with
-- altered text or to target another recipient.
create function public.app_s52_open_guru_expert_case(
  p_organization_id uuid, p_requester_id uuid, p_expert_id uuid, p_request_id uuid,
  p_question text, p_context_path text
)
returns table(case_id uuid, conversation_id uuid, message_id uuid)
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_case_id uuid := gen_random_uuid();
  v_conversation_id uuid := gen_random_uuid();
  v_message_id uuid := gen_random_uuid();
  v_case public.guru_expert_cases%rowtype;
  v_fingerprint text;
  v_sender text;
  v_href text;
begin
  if p_organization_id is distinct from 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
     or p_requester_id is null or p_expert_id is null or p_request_id is null
     or p_requester_id = p_expert_id
     or not exists (select 1 from public.app_s52_guru_pilot_access(p_requester_id) a where a.expert_user_id=p_expert_id)
     or not exists (select 1 from public.organization_members m where m.organization_id=p_organization_id and m.user_id=p_requester_id and m.is_active)
     or not exists (select 1 from public.organization_members m where m.organization_id=p_organization_id and m.user_id=p_expert_id and m.is_active) then
    raise exception 'Active Stark expert and requester required' using errcode='42501';
  end if;
  if p_question is null or length(btrim(p_question)) not between 2 and 3000
     or p_context_path is not null and not (p_context_path = any(array['/setu-guru','/mobile/guru','/dashboard','/leads','/leads/inbound','/quotes','/orders','/reports','/analytics'])) then
    raise exception 'Invalid Guru expert question' using errcode='22023';
  end if;
  v_fingerprint := encode(sha256(convert_to(jsonb_build_array(p_expert_id,btrim(p_question),p_context_path)::text,'UTF8')),'hex');
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text || ':' || p_requester_id::text, 52));
  select * into v_case from public.guru_expert_cases e
    where e.organization_id=p_organization_id and e.requester_id=p_requester_id and e.request_id=p_request_id;
  if found then
    if v_case.request_fingerprint <> v_fingerprint then
      raise exception 'This question request ID has already been used' using errcode='23505';
    end if;
    return query select v_case.id, v_case.conversation_id, v_case.question_message_id;
    return;
  end if;
  -- The lock above serializes an asker's unique requests and preserves retries.
  if exists (
    select 1 from public.guru_expert_cases e
    where e.organization_id=p_organization_id and e.requester_id=p_requester_id
      and e.created_at >= statement_timestamp()-interval '24 hours'
    order by e.created_at desc offset 9 limit 1
  ) then
    raise exception 'Guru expert question limit reached' using errcode='54000';
  end if;
  select coalesce(nullif(btrim(m.display_name),''),nullif(btrim(p.full_name),''),'Team member')
  into v_sender from public.organization_members m left join public.profiles p on p.id=m.user_id
  where m.organization_id=p_organization_id and m.user_id=p_requester_id and m.is_active;

  insert into public.chat_conversations (id,organization_id,conversation_type,title,entity_type,entity_id,created_by)
  -- Keep this reserved conversation out of legacy production's ordinary DM
  -- picker and entity auto-enrollment on the shared database. The private case
  -- mapping, not a generic Chat entity ID, is the only case-to-thread link.
  values (v_conversation_id,p_organization_id,'entity_thread','Guru question · Akshay','guru_expert',null,p_requester_id);

  -- The message ID is reserved before posting so inserts can verify case participants.
  insert into public.guru_expert_cases (id,organization_id,requester_id,expert_id,request_id,request_fingerprint,context_path,conversation_id,question_message_id)
  values (v_case_id,p_organization_id,p_requester_id,p_expert_id,p_request_id,v_fingerprint,p_context_path,v_conversation_id,v_message_id);

  insert into public.chat_participants (conversation_id,organization_id,user_id,last_read_at)
  values (v_conversation_id,p_organization_id,p_requester_id,now()),
         (v_conversation_id,p_organization_id,p_expert_id,'1970-01-01'::timestamptz);

  insert into public.chat_messages (id,conversation_id,organization_id,sender_id,sender_name,content,message_type)
  values (v_message_id,v_conversation_id,p_organization_id,p_requester_id,left(v_sender,180),btrim(p_question),'user');

  v_href := '/setu-guru?chat=open&conversation_id=' || v_conversation_id::text;
  insert into public.chat_notifications (organization_id,user_id,conversation_id,message_id,type,title,content,link)
  values (p_organization_id,p_expert_id,v_conversation_id,v_message_id,'escalation','New private question for Akshay',
          'Open Setu Chat to read the question.',v_href);
  return query select v_case_id,v_conversation_id,v_message_id;
end;
$$;

-- The expert can explicitly send their reviewed transcript as a normal text
-- reply in the existing private DM. No audio and no external delivery.
create function public.app_s52_reply_guru_expert_case(
  p_organization_id uuid, p_actor uuid, p_case uuid, p_reply_id uuid, p_answer text
)
returns table(conversation_id uuid, message_id uuid)
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_case public.guru_expert_cases%rowtype;
  v_message public.chat_messages%rowtype;
  v_sender text;
begin
  if p_organization_id is distinct from 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid or p_actor is null
     or not exists (select 1 from public.app_s52_guru_pilot_access(p_actor) a where a.can_publish) then
    raise exception 'Active Stark case expert required' using errcode='42501';
  end if;
  if p_reply_id is null or p_answer is null or length(btrim(p_answer)) not between 2 and 5000 then
    raise exception 'Invalid Guru expert reply' using errcode='22023';
  end if;

  select e.* into v_case from public.guru_expert_cases e
    where e.id=p_case and e.organization_id=p_organization_id and e.expert_id=p_actor
      and exists (select 1 from public.organization_members m where m.organization_id=p_organization_id and m.user_id=p_actor and m.is_active)
      and exists (select 1 from public.organization_members m where m.organization_id=p_organization_id and m.user_id=e.requester_id and m.is_active)
    for update;
  if not found then
    raise exception 'Active Stark case expert required' using errcode='42501';
  end if;

  select m.* into v_message from public.chat_messages m where m.id=p_reply_id;
  if found then
    if v_message.organization_id is distinct from p_organization_id
       or v_message.conversation_id is distinct from v_case.conversation_id
       or v_message.parent_message_id is distinct from v_case.question_message_id
       or v_message.sender_id is distinct from p_actor
       or v_message.content is distinct from btrim(p_answer) then
      raise exception 'This reply request ID was already used' using errcode='23505';
    end if;
    return query select v_case.conversation_id,v_message.id;
    return;
  end if;

  select coalesce(nullif(btrim(m.display_name),''),nullif(btrim(p.full_name),''),'Packaging expert')
  into v_sender from public.organization_members m left join public.profiles p on p.id=m.user_id
  where m.organization_id=p_organization_id and m.user_id=p_actor and m.is_active;

  insert into public.chat_messages (id,conversation_id,organization_id,sender_id,sender_name,content,message_type,parent_message_id)
  values (p_reply_id,v_case.conversation_id,p_organization_id,p_actor,left(v_sender,180),btrim(p_answer),'user',v_case.question_message_id);
  update public.chat_conversations c set updated_at=now()
    where c.id=v_case.conversation_id and c.organization_id=p_organization_id;
  update public.chat_participants p set last_read_at=now()
    where p.conversation_id=v_case.conversation_id and p.organization_id=p_organization_id and p.user_id=p_actor;
  insert into public.chat_notifications (organization_id,user_id,conversation_id,message_id,type,title,content,link)
  values (p_organization_id,v_case.requester_id,v_case.conversation_id,p_reply_id,'reply','Private Guru reply',
          'Open Setu Chat to read the reply.','/setu-guru?chat=open&conversation_id=' || v_case.conversation_id::text);
  return query select v_case.conversation_id,p_reply_id;
end;
$$;

revoke all on function public.app_s52_reply_guru_expert_case(uuid,uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.app_s52_reply_guru_expert_case(uuid,uuid,uuid,uuid,text) to service_role;

create function public.app_s52_list_guru_expert_cases(p_organization_id uuid, p_user_id uuid)
returns table(case_id uuid, conversation_id uuid, question text, answer text, context_path text)
language sql stable security definer
set search_path = pg_catalog, public
as $$
  select e.id, e.conversation_id, q.content, a.content, e.context_path
  from public.guru_expert_cases e
  join public.chat_messages q on q.id=e.question_message_id and q.conversation_id=e.conversation_id and q.organization_id=e.organization_id
  left join lateral (
    select m.content from public.chat_messages m
    where m.conversation_id=e.conversation_id and m.organization_id=e.organization_id
      and m.sender_id=e.expert_id and m.message_type='user'
      and (m.parent_message_id=e.question_message_id or m.parent_message_id is null)
      and m.created_at >= q.created_at
    order by m.created_at desc, m.id desc limit 1
  ) a on true
  where p_organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
    and e.organization_id=p_organization_id and p_user_id in (e.requester_id,e.expert_id)
    and exists (select 1 from public.app_s52_guru_pilot_access(p_user_id))
    and exists (select 1 from public.organization_members m
                where m.organization_id=p_organization_id and m.user_id=p_user_id and m.is_active)
  order by e.created_at desc, e.id desc limit 20;
$$;

create function public.app_s52_guru_pilot_expert_source(p_actor uuid, p_case uuid)
returns boolean
language sql stable security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1 from public.guru_expert_cases e
    join public.chat_messages q on q.id=e.question_message_id and q.conversation_id=e.conversation_id and q.organization_id=e.organization_id
    join public.organization_members a on a.organization_id=e.organization_id and a.user_id=p_actor and a.is_active
    where e.id=p_case and e.expert_id=p_actor and e.organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
      and exists (
        select 1 from public.chat_messages r
        where r.conversation_id=e.conversation_id and r.organization_id=e.organization_id
          and r.sender_id=p_actor and r.message_type='user'
          and (r.parent_message_id=q.id or r.parent_message_id is null)
          and r.created_at >= q.created_at and length(btrim(r.content)) > 0
      )
  );
$$;

revoke all on function public.app_s52_guru_pilot_expert_source(uuid,uuid) from public, anon, authenticated;
grant execute on function public.app_s52_guru_pilot_expert_source(uuid,uuid) to service_role;

revoke all on function public.app_s52_open_guru_expert_case(uuid,uuid,uuid,uuid,text,text) from public, anon, authenticated;
revoke all on function public.app_s52_list_guru_expert_cases(uuid,uuid) from public, anon, authenticated;
grant execute on function public.app_s52_open_guru_expert_case(uuid,uuid,uuid,uuid,text,text) to service_role;
grant execute on function public.app_s52_list_guru_expert_cases(uuid,uuid) to service_role;

commit;
