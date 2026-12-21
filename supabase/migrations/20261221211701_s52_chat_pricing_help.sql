-- Protected Sprint 52 candidate. Apply only after isolated SQL fixture passes.
begin;

create schema setu_chat_pricing_private;
revoke all on schema setu_chat_pricing_private from public, anon, authenticated, service_role;

-- This marks only a case opened by the new Pricing Help transaction. No new
-- copy of private questions, replies, customer data, or amounts is persisted.
create table setu_chat_pricing_private.cases (
  case_id uuid primary key references public.guru_expert_cases(id) on delete cascade
);
alter table setu_chat_pricing_private.cases enable row level security;
revoke all on table setu_chat_pricing_private.cases from public, anon, authenticated, service_role;

create function public.app_s52_open_chat_pricing_help(
  p_organization_id uuid, p_requester_id uuid, p_expert_id uuid, p_request_id uuid, p_question text
)
returns table(case_id uuid, conversation_id uuid, message_id uuid)
language plpgsql security definer
set search_path = pg_catalog
as $$
declare
  v_case record;
  v_preexisting boolean;
begin
  -- The existing transaction checks real active Stark membership, named expert,
  -- question length, daily limit, and the idempotency key + exact payload.
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text || ':' || p_requester_id::text, 52));
  select exists (select 1 from public.guru_expert_cases e
    where e.organization_id=p_organization_id and e.requester_id=p_requester_id
      and e.request_id=p_request_id) into v_preexisting;
  select * into strict v_case
    from public.app_s52_open_guru_expert_case(p_organization_id,p_requester_id,p_expert_id,p_request_id,p_question,null);
  if v_preexisting and not exists (select 1 from setu_chat_pricing_private.cases mark where mark.case_id=v_case.case_id) then
    raise exception 'A CRM request cannot be enrolled in Pricing Help by replay' using errcode='23505';
  end if;
  insert into setu_chat_pricing_private.cases (case_id)
    values (v_case.case_id) on conflict on constraint cases_pkey do nothing;
  return query select v_case.case_id, v_case.conversation_id,v_case.message_id;
end;
$$;

create function public.app_s52_list_chat_pricing_help(p_organization_id uuid, p_actor uuid)
returns table(case_id uuid, conversation_id uuid, question text, answer text)
language sql stable security definer
set search_path = pg_catalog
as $$
  select e.id, e.conversation_id, q.content, a.content
  from public.app_s52_guru_pilot_access(p_actor) access
  join public.guru_expert_cases e on e.expert_id=access.expert_user_id
  join setu_chat_pricing_private.cases mark on mark.case_id=e.id
  join public.chat_messages q on q.id=e.question_message_id
    and q.conversation_id=e.conversation_id and q.organization_id=e.organization_id
    and q.sender_id=e.requester_id and q.message_type='user'
  left join lateral (
    select m.content from public.chat_messages m
    where m.conversation_id=e.conversation_id and m.organization_id=e.organization_id
      and m.sender_id=e.expert_id and m.message_type='user'
      and (m.parent_message_id=e.question_message_id or m.parent_message_id is null)
      and m.created_at >= q.created_at
    order by coalesce(m.edited_at,m.created_at) desc, m.id desc limit 1
  ) a on true
  where e.organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
    and e.organization_id=p_organization_id and p_actor in (e.requester_id,e.expert_id)
    and exists (select 1 from public.organization_members m
      where m.organization_id=e.organization_id and m.user_id=e.requester_id and m.is_active)
  order by e.created_at desc, e.id desc limit 30;
$$;

-- Conservative automatic extraction. Match entire, unambiguous messages,
-- not token overlap or an LLM guess. Amounts, custom jobs, exemptions,
-- discounts, blanket promises and unrelated text never produce a rule key.
-- If a reply was edited, deleted or superseded the affected case is read
-- fresh below. The view is private, with no authenticated or service grant.
create function setu_chat_pricing_private.unit_rule(p_question text,p_answer text) returns text
language sql immutable strict set search_path=pg_catalog
as $$
  with phrase(q,a) as (
    select lower(regexp_replace(btrim(p_question),'[[:space:]]+',' ','g')),
           lower(regexp_replace(btrim(p_answer),'[[:space:]]+',' ','g'))
  )
  select case
    when q ~ '^(how (do|should) we quote roll form|what unit (do|should) we use for roll form|is roll form quoted per kg)[?]?$'
       and a ~ '^(quote roll form per kg|roll form is quoted per kg|roll form is priced per kg)[.]?$' then 'roll_form_per_kg'
    when q ~ '^(how (do|should) we quote pouches|what unit (do|should) we use for pouches|are pouches quoted per piece)[?]?$'
       and a ~ '^(quote pouches per piece|pouches are quoted per piece|pouches are priced per piece)[.]?$' then 'pouches_per_piece'
    else null
  end from phrase
$$;
revoke all on function setu_chat_pricing_private.unit_rule(text,text) from public, anon, authenticated, service_role;

create view setu_chat_pricing_private.unit_evidence as
select e.organization_id, e.id as case_id, r.id as reply_id, r.observed_at, rule.key
from setu_chat_pricing_private.cases mark
join public.guru_expert_cases e on e.id=mark.case_id
join lateral public.app_s52_guru_pilot_access(e.expert_id) access
  on access.expert_user_id=e.expert_id and access.can_publish
join public.organization_members requester on requester.user_id=e.requester_id
  and requester.organization_id=e.organization_id and requester.is_active
join public.chat_messages q on q.id=e.question_message_id
  and q.conversation_id=e.conversation_id and q.organization_id=e.organization_id
  and q.sender_id=e.requester_id and q.message_type='user' and q.edited_at is null
join lateral (
  select m.id, m.content, m.parent_message_id, coalesce(m.edited_at,m.created_at) observed_at
  from public.chat_messages m
  where m.conversation_id=e.conversation_id and m.organization_id=e.organization_id
    and m.sender_id=e.expert_id and m.message_type='user' and m.created_at >= q.created_at
  order by coalesce(m.edited_at,m.created_at) desc, m.id desc limit 1
) r on r.parent_message_id is null or r.parent_message_id=q.id
cross join lateral (select setu_chat_pricing_private.unit_rule(q.content,r.content) as key) rule
where rule.key is not null
  -- Do not use old answers after a private case gets a follow-up from requester.
  and not exists (
    select 1 from public.chat_messages followup
    where followup.conversation_id=e.conversation_id and followup.organization_id=e.organization_id
      and followup.sender_id=e.requester_id and followup.message_type='user'
      and followup.id<>q.id and followup.created_at >= q.created_at
  );
revoke all on setu_chat_pricing_private.unit_evidence from public, anon, authenticated, service_role;

-- Intentionally no org-facing lookup, automatic reply, or mutation of
-- curated Guru lessons. Future answers require a hardened, versioned rule
-- verification and evidence policy; the pilot always uses Akshay.
revoke all on function public.app_s52_open_chat_pricing_help(uuid,uuid,uuid,uuid,text), public.app_s52_list_chat_pricing_help(uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.app_s52_open_chat_pricing_help(uuid,uuid,uuid,uuid,text), public.app_s52_list_chat_pricing_help(uuid,uuid)
  to service_role;

commit;
