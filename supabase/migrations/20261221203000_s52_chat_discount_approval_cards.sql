-- Additive private presentation for existing named-discount decisions. No approval policy changes.
begin;

create table public.stark_chat_discount_cards (
  id uuid primary key references public.stark_quote_discount_decisions(id) on delete restrict,
  organization_id uuid not null references public.organizations(id)
    check (organization_id = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'),
  requester_id uuid not null references auth.users(id),
  reviewer_id uuid not null references auth.users(id),
  quote_id uuid not null references public.quotes(id),
  lead_id uuid not null references public.leads(id),
  snapshot jsonb not null,
  posted_at timestamptz not null default now(),
  read_at timestamptz
);

alter table public.stark_chat_discount_cards enable row level security;
revoke all on public.stark_chat_discount_cards from public, anon, authenticated, service_role;
grant select on public.stark_chat_discount_cards to service_role;
create index stark_chat_discount_cards_requester_idx on public.stark_chat_discount_cards (organization_id, requester_id, posted_at desc);
create index stark_chat_discount_cards_reviewer_idx on public.stark_chat_discount_cards (organization_id, reviewer_id, posted_at desc);

-- Reuse the canonical service transaction, eligibility and lock. Store only fields
-- authorized for these two people, never raw pricing internals or a reusable customer URL.
create function public.app_s52_post_stark_chat_discount_card(
  p_org uuid, p_quote uuid, p_lead uuid, p_actor uuid, p_fingerprint text
) returns table(card_id uuid, reviewer_user_id uuid, first_post boolean)
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_status text; v_request record; v_candidate record; v_reviewer uuid; v_card_id uuid; v_lines jsonb; v_first boolean;
begin
  if p_org is distinct from 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
    or not coalesce(p_fingerprint ~ '^[a-f0-9]{64}$', false) then
    raise exception 'Discount request unavailable' using errcode = '42501';
  end if;
  select r.review_status into v_status
  from public.app_stark_quote_discount_review(p_org,p_quote,p_lead,p_actor,'request',p_fingerprint) r;
  if v_status is distinct from 'pending' then
    raise exception 'No pending request for this quote' using errcode = '40001';
  end if;
  select * into strict v_candidate from public.app_stark_discount_quote_candidate(p_org,p_quote,p_lead);
  if v_candidate.source_fingerprint is distinct from p_fingerprint then
    raise exception 'The saved quote changed' using errcode = '40001';
  end if;

  select d.id,d.requested_by into strict v_request from public.stark_quote_discount_decisions d
  where d.organization_id=p_org and d.quote_id=p_quote and d.quote_version_id=v_candidate.quote_version_id
    and d.source_fingerprint=p_fingerprint and d.approval_cap=public.app_stark_discount_cap(p_org) and d.status='pending';
  if v_request.requested_by is distinct from p_actor then
    raise exception 'Only the requester can post this approval card' using errcode = '42501';
  end if;
  select a.user_id into strict v_reviewer from public.stark_quote_discount_approvers a
  join public.organization_members m on m.organization_id=a.organization_id and m.user_id=a.user_id
    and m.is_active is true and m.is_internal_support is false
  where a.organization_id=p_org;
  if v_reviewer = p_actor then
    raise exception 'A different team member must request review' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'product', left(coalesce(vf.value->>'product_name','Quote item'),200),
    'quantity', vf.value->'moq',
    'currency', vf.value->>'display_currency',
    'unit_price', vf.value->'final_unit_price',
    'discount_percent', case when live.value->>'catalog_price_amount' is not null
      and (live.value->>'catalog_price_amount')::numeric>0
      and coalesce(live.value->>'catalog_price_currency',live.value->>'currency')=live.value->>'currency'
      then round(greatest(0, (1-(live.value->>'unit_price')::numeric/nullif((live.value->>'catalog_price_amount')::numeric,0))*100),2)
      else null end
  ) order by vf.ord), '[]'::jsonb) into v_lines
  from jsonb_array_elements(v_candidate.source_snapshot->'versionLines') with ordinality as vf(value,ord)
  left join lateral (
    select l.value from jsonb_array_elements(v_candidate.source_snapshot->'lines') as l(value)
    where l.value->>'id'=vf.value->'calculation_meta'->>'source_quote_line_id' limit 1
  ) live on true;

  insert into public.stark_chat_discount_cards
  (id,organization_id,requester_id,reviewer_id,quote_id,lead_id,snapshot)
  values (v_request.id,p_org,p_actor,v_reviewer,p_quote,p_lead,jsonb_build_object(
    'quote_number', left(coalesce(v_candidate.source_snapshot->'quote'->>'quote_number','Quote'),100),
    'version', v_candidate.source_snapshot->'version'->'version_no',
    'valid_until', v_candidate.valid_until,
    'terms', v_candidate.source_snapshot->'version'->>'customer_message',
    'lines', v_lines
  ))
  on conflict (id) do nothing;
  v_first:=found;

  select c.id into v_card_id from public.stark_chat_discount_cards c
  where c.id=v_request.id and c.organization_id=p_org and c.requester_id=p_actor and c.reviewer_id=v_reviewer;
  if v_card_id is null then raise exception 'Approval card unavailable' using errcode = '42501'; end if;
  return query select v_card_id,v_reviewer,v_first;
end;
$$;

-- Same canonical decision function and audit fields; stale or already-decided cards
-- cannot change a decision. An exact duplicate tap returns the committed result.
create function public.app_s52_decide_stark_chat_discount_card(
  p_org uuid, p_card uuid, p_actor uuid, p_command text
) returns text
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_card record; v_decision record; v_status text; v_target text;
begin
  if p_org is distinct from 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
    or coalesce(p_command,'') not in ('approve','reject') then
    raise exception 'Approval action unavailable' using errcode = '42501';
  end if;
  select c.* into v_card from public.stark_chat_discount_cards c
  join public.stark_quote_discount_approvers a on a.organization_id=c.organization_id and a.user_id=c.reviewer_id
  join public.organization_members m on m.organization_id=c.organization_id and m.user_id=c.reviewer_id
    and m.is_active is true and m.is_internal_support is false
  where c.id=p_card and c.organization_id=p_org and c.reviewer_id=p_actor
    and c.requester_id<>p_actor;
  if not found then raise exception 'Approval action unavailable' using errcode = '42501'; end if;
  -- Use quote -> card lock order (same as the request transaction).
  perform 1 from public.quotes q where q.id=v_card.quote_id and q.organization_id=p_org for update;
  if not found then raise exception 'Approval action unavailable' using errcode = '42501'; end if;
  perform 1 from public.stark_chat_discount_cards c where c.id=p_card for update;
  select d.status,d.source_fingerprint,d.decided_by,d.approval_cap into strict v_decision
  from public.stark_quote_discount_decisions d
  where d.id=p_card and d.organization_id=p_org and d.quote_id=v_card.quote_id;
  v_target := case when p_command='approve' then 'approved' else 'rejected' end;
  if v_decision.status=v_target and v_decision.decided_by=p_actor then return v_decision.status; end if;
  if v_decision.status<>'pending' then raise exception 'Already decided' using errcode='40001'; end if;
  if v_decision.approval_cap is distinct from public.app_stark_discount_cap(p_org) then
    raise exception 'The approval policy changed' using errcode='40001';
  end if;

  begin
    select r.review_status into v_status
    from public.app_stark_quote_discount_review(p_org,v_card.quote_id,v_card.lead_id,p_actor,p_command,v_decision.source_fingerprint) r;
  exception when raise_exception then
    -- A CRM decision may have won concurrently. Only an exact match is idempotent.
    select d.status,d.decided_by into strict v_decision from public.stark_quote_discount_decisions d
    where d.id=p_card and d.organization_id=p_org and d.quote_id=v_card.quote_id;
    if v_decision.status<>v_target or v_decision.decided_by is distinct from p_actor then raise; end if;
    v_status := v_decision.status;
  end;
  -- The underlying function resolves the currently configured cap. Ensure it
  -- updated this exact immutable decision, not another pending cap's request.
  if v_status is distinct from v_target or not exists (
    select 1 from public.stark_quote_discount_decisions d
    where d.id=p_card and d.organization_id=p_org and d.quote_id=v_card.quote_id
      and d.status=v_target and d.decided_by=p_actor
  ) then raise exception 'Approval decision unavailable' using errcode='40001'; end if;
  update public.stark_chat_discount_cards set read_at=coalesce(read_at,now()) where id=p_card;
  return v_status;
end;
$$;

create function public.app_s52_mark_stark_chat_discount_card_read(p_org uuid, p_card uuid, p_actor uuid)
returns void
language sql security definer set search_path=pg_catalog,public
as $$
update public.stark_chat_discount_cards c set read_at=coalesce(c.read_at,now())
where c.id=p_card and c.organization_id=p_org and c.reviewer_id=p_actor
  and exists (select 1 from public.stark_quote_discount_approvers a where a.organization_id=p_org and a.user_id=p_actor)
  and exists (select 1 from public.organization_members m where m.organization_id=p_org and m.user_id=p_actor
              and m.is_active is true and m.is_internal_support is false);
$$;

revoke all on function public.app_s52_post_stark_chat_discount_card(uuid,uuid,uuid,uuid,text) from public, anon, authenticated;
revoke all on function public.app_s52_decide_stark_chat_discount_card(uuid,uuid,uuid,text) from public, anon, authenticated;
revoke all on function public.app_s52_mark_stark_chat_discount_card_read(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.app_s52_post_stark_chat_discount_card(uuid,uuid,uuid,uuid,text) to service_role;
grant execute on function public.app_s52_decide_stark_chat_discount_card(uuid,uuid,uuid,text) to service_role;
grant execute on function public.app_s52_mark_stark_chat_discount_card_read(uuid,uuid,uuid) to service_role;
commit;
