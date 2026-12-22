-- Additive; apply after the Guru learning/expert and Sprint 52 Chat Pricing Help migrations.
begin;

-- Only the service route can ask. Reuse the existing private case and member
-- checks. Never return a private quote, message, customer rate or contact.
create function public.app_s54_submit_chat_pricing_help(
  p_organization_id uuid, p_requester_id uuid, p_expert_id uuid,
  p_request_id uuid, p_question text
)
returns table(case_id uuid, conversation_id uuid, message_id uuid, approved_unit text)
language plpgsql security definer set search_path=pg_catalog as $$
declare
  v_expert uuid;
  v_unit text;
begin
  if p_organization_id is distinct from 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
     or p_request_id is null then
    raise exception 'Unauthorized Pricing Help request' using errcode='42501';
  end if;
  select a.expert_user_id into v_expert from public.app_s52_guru_pilot_access(p_requester_id) a;
  if v_expert is null or p_expert_id is distinct from v_expert or p_requester_id=v_expert then
    raise exception 'Unauthorized Pricing Help request' using errcode='42501';
  end if;
  if p_question is null or length(btrim(p_question)) not between 2 and 3000 then
    raise exception 'Invalid pricing question' using errcode='22023';
  end if;

  -- Serialize with the existing ask transaction. A retry for a committed
  -- private case must remain a case even if a general rule is published later.
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text || ':' || p_requester_id::text, 52));
  if not exists (
    select 1 from public.guru_expert_cases c
    where c.organization_id=p_organization_id and c.requester_id=p_requester_id
      and c.request_id=p_request_id
  ) then
    -- Rule extraction is NOT approval. Require a current, versioned lesson
    -- published by the current named expert from a matching Pricing Help case,
    -- with still-valid evidence and an unedited expert reply.
    select ev.key into v_unit
    from setu_guru_learning_private.knowledge k
    join setu_chat_pricing_private.unit_evidence ev
      on ev.organization_id=k.organization_id and ev.case_id=k.source_case_id
    join public.chat_messages r on r.id=ev.reply_id and r.edited_at is null
    where k.organization_id=p_organization_id and k.source='expert'
      and k.published_by=v_expert and k.retired_at is null and k.published_at>=ev.observed_at
      and ev.key in ('roll_form_per_kg','pouches_per_piece')
      and setu_chat_pricing_private.unit_rule(k.question,k.answer)=ev.key
      and setu_chat_pricing_private.unit_rule(p_question,k.answer)=ev.key
    order by k.published_at desc, k.id desc limit 1;
  end if;

  if v_unit is not null then
    return query select null::uuid,null::uuid,null::uuid,v_unit;
  else
    return query select routed.case_id,routed.conversation_id,routed.message_id,null::text
      from public.app_s52_open_chat_pricing_help(p_organization_id,p_requester_id,p_expert_id,p_request_id,p_question) routed;
  end if;
end;
$$;

revoke all on function public.app_s54_submit_chat_pricing_help(uuid,uuid,uuid,uuid,text)
  from public, anon, authenticated, service_role;
grant execute on function public.app_s54_submit_chat_pricing_help(uuid,uuid,uuid,uuid,text) to service_role;

commit;
