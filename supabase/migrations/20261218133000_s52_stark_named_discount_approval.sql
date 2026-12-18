-- Named Stark discount approval is bound to the exact frozen quote the existing PDF issuer uses.
begin;

create table if not exists public.stark_quote_discount_approvers (
  organization_id uuid primary key references public.organizations(id),
  user_id uuid not null references auth.users(id),
  constraint stark_discount_approver_single_tenant check (organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a')
);
create table if not exists public.stark_quote_discount_decisions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  quote_id uuid not null references public.quotes(id),
  quote_version_id uuid not null references public.quote_versions(id),
  source_fingerprint text not null check (source_fingerprint ~ '^[0-9a-f]{64}$'),
  approval_cap numeric not null check (approval_cap between 0 and 5),
  requested_by uuid not null references auth.users(id),
  requested_at timestamptz not null default now(),
  status text not null default 'pending' check(status in ('pending','approved','rejected')),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  check ((status='pending' and decided_by is null and decided_at is null)
       or (status in ('approved','rejected') and decided_by is not null and decided_at is not null)),
  constraint stark_discount_decision_single_tenant check (organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a'),
  unique(organization_id,quote_id,quote_version_id,source_fingerprint,approval_cap)
);
alter table public.stark_quote_discount_approvers enable row level security;
alter table public.stark_quote_discount_decisions enable row level security;
revoke all on public.stark_quote_discount_approvers, public.stark_quote_discount_decisions from public, anon, authenticated, service_role;
grant select on public.stark_quote_discount_approvers, public.stark_quote_discount_decisions to service_role;

-- Read the current cap without trusting client or mutable line hints.
create function public.app_stark_discount_cap(p_org uuid) returns numeric
language sql stable security definer set search_path = pg_catalog, public
as $$
select case when p_org='b97913cb-3b95-4247-8ced-ffdc0d392d2a' then
  least(5, greatest(0, coalesce((select approval_threshold_percent
  from public.stark_pricing_discount_policy where organization_id=p_org),5))) else 0 end;
$$;

create function public.app_stark_discount_line_needs_review(p_org uuid,p_line public.quote_line_items) returns boolean
language sql stable security definer set search_path = pg_catalog, public
as $$
select coalesce((p_line).line_type='packaging' and (p_line).quantity>0 and (p_line).catalog_price_amount>0
  and (p_line).unit_price>0 and (
    ((p_line).catalog_price_amount-(p_line).unit_price)*100>(p_line).catalog_price_amount*public.app_stark_discount_cap(p_org)
    or ((p_line).pricing_breakdown_json->'price_adjustment' @> '{"approval_required":true}'::jsonb)
  ),false);
$$;

create function public.app_stark_discount_quote_candidate(
  p_organization_id uuid, p_quote_id uuid, p_lead_id uuid
)
returns table(quote_version_id uuid, valid_until date, source_fingerprint text, source_snapshot jsonb)
language sql stable security definer set search_path = pg_catalog, public
as $$
  with candidate as (
    select q, v, coalesce(v.valid_until, q.valid_until)::date as expires
    from public.quotes q
    join public.quote_versions v on v.id=q.current_version_id and v.quote_id=q.id
    where p_organization_id = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
      and q.organization_id=p_organization_id and q.id=p_quote_id and q.lead_id=p_lead_id
      and lower(q.status) in ('draft','compiled','in_review','sent','revised','approved')
      and lower(v.status) in ('draft','compiled','sent','approved','viewed','customer_countered')
      and q.archived_at is null and not coalesce(q.approval_required,false)
      -- Keep historically shared links untouched. A legacy quotation must be
      -- explicitly revised before publishing it using the new package.
      and nullif(btrim(q.industry_metadata->>'customer_review_token'),'') is null
      and (
        (lower(q.status) <> 'sent' and q.sent_version_id is null)
        or exists (
          select 1 from public.stark_quote_issuances past
          where past.organization_id=p_organization_id and past.quote_id=q.id and past.quote_version_id=v.id
        )
      )
      and not exists (
        select 1 from public.approval_requests ar where ar.quote_version_id=v.id
          and ar.organization_id=p_organization_id and lower(ar.status) in ('pending','rejected')
      )
      and exists (
        select 1 from public.quote_version_line_items vl where vl.quote_version_id=v.id
          and vl.final_unit_price > 0 and vl.moq > 0
      )
      and not exists (
        select 1 from public.quote_version_line_items vl where vl.quote_version_id=v.id
          and vl.calculation_meta @> '{"approval_required":true}'::jsonb
          -- Only the precisely mirrored and independently verified packaging
          -- discount is eligible for the named exception. Keep every other gate.
          and not exists (
            select 1 from public.quote_line_items ln where ln.quote_id=q.id
              and vl.calculation_meta->>'source_quote_line_id'=ln.id::text
              and vl.moq=ln.quantity and vl.final_unit_price=ln.unit_price
              and upper(vl.display_currency)=upper(ln.currency)
              and public.app_stark_discount_line_needs_review(p_organization_id,ln)
          )
      )
  ), snapshot as (
    select (c.v).id as version_id, c.expires, jsonb_build_object(
      'quote', jsonb_build_object(
        'id', (c.q).id, 'organization_id', (c.q).organization_id, 'quote_number', (c.q).quote_number,
        'lead_id', (c.q).lead_id, 'created_by', (c.q).created_by, 'created_at', (c.q).created_at,
        'current_version_id', (c.q).current_version_id, 'currency', (c.q).currency,
        'display_currency', coalesce((c.v).display_currency, (c.q).display_currency, (c.q).currency), 'valid_until', c.expires,
        'pricing_basis', coalesce((c.v).pricing_basis,(c.q).pricing_basis), 'destination_port', (c.q).destination_port,
        'market_id', (c.q).market_id, 'country_id', (c.q).country_id, 'freight_profile_id', (c.q).freight_profile_id,
        'notes_customer', (c.q).notes_customer,
        'industry_metadata', jsonb_strip_nulls(jsonb_build_object(
          'billing_address', (c.q).industry_metadata->'billing_address',
          'shipping_address', (c.q).industry_metadata->'shipping_address'
        ))
      ),
      'version', jsonb_build_object(
        'id', (c.v).id, 'version_no', (c.v).version_no, 'created_by', (c.v).created_by, 'created_at', (c.v).created_at,
        'display_currency', (c.v).display_currency, 'valid_until', (c.v).valid_until,
        'pricing_basis', (c.v).pricing_basis, 'customer_message', (c.v).customer_message
      ),
      'lines', live.commercial,
      'versionLines', (
        select coalesce(jsonb_agg(to_jsonb(vl) order by vl.sort_order, vl.id), '[]'::jsonb)
        from public.quote_version_line_items vl where vl.quote_version_id=(c.v).id
      ),
      'charges', (
        select coalesce(jsonb_agg(to_jsonb(ch) order by ch.id), '[]'::jsonb)
        from public.quote_optional_charges ch
        where ch.organization_id=p_organization_id and ch.quote_id=p_quote_id
      )
    ) as payload
    from candidate c
    cross join lateral (
      select jsonb_agg(to_jsonb(ln) order by ln.created_at, ln.id) as commercial,
        bool_and(
          coalesce(ln.unit_price,0) > 0 and coalesce(ln.quantity,0) > 0
          and (ln.input_snapshot_json->>'source') is distinct from 'quick_quote_pending_reprice'
        ) as ready
      from public.quote_line_items ln
      where ln.quote_id=p_quote_id
        and not (coalesce(ln.input_snapshot_json->>'source','') = 'lead_requirement' and coalesce(ln.unit_price,0) <= 0)
    ) live
    where c.expires >= (statement_timestamp() at time zone 'Asia/Kolkata')::date and live.ready is true
      and not exists (
        select 1 from public.quote_line_items ln
        where ln.quote_id=p_quote_id and ln.line_type='packaging' and ln.calculation_version=5
          and not (coalesce(ln.input_snapshot_json->>'source','')='lead_requirement' and coalesce(ln.unit_price,0)<=0)
          and (
            select count(*) from public.quote_version_line_items vl
            where vl.quote_version_id=(c.v).id
              and vl.calculation_meta->>'source_quote_line_id'=ln.id::text
              and vl.moq=ln.quantity and vl.final_unit_price=ln.unit_price
              and upper(vl.display_currency)=upper(ln.currency)
          ) <> 1
      )
  )
  select s.version_id, s.expires, encode(sha256(convert_to(s.payload::text, 'UTF8')), 'hex'), s.payload
  from snapshot s;
$$;


-- Same original PDF/acceptance entrypoint. Exact persisted approval, or the
-- exact commercial snapshot of an already issued quote, is required.
create or replace function public.app_s52_stark_quote_issue_context(
  p_organization_id uuid, p_quote_id uuid, p_lead_id uuid
)
returns table(quote_version_id uuid, valid_until date, source_fingerprint text, source_snapshot jsonb)
language sql stable security definer set search_path = pg_catalog, public
as $$
  select c.* from public.app_stark_discount_quote_candidate(p_organization_id,p_quote_id,p_lead_id) c
  where not exists (
    select 1 from public.quote_line_items ln where ln.quote_id=p_quote_id
      and public.app_stark_discount_line_needs_review(p_organization_id,ln)
  ) or exists (
    select 1 from public.stark_quote_discount_decisions d
      where d.organization_id=p_organization_id and d.quote_id=p_quote_id
      and d.quote_version_id=c.quote_version_id and d.source_fingerprint=c.source_fingerprint
      and d.approval_cap=public.app_stark_discount_cap(p_organization_id) and d.status='approved'
  ) or exists (
    select 1 from public.stark_quote_issuances prior
      where prior.organization_id=p_organization_id and prior.quote_id=p_quote_id
      and prior.quote_version_id=c.quote_version_id and prior.source_fingerprint=c.source_fingerprint
  );
$$;

-- A single transaction records request/decision against the current snapshot.
-- p_actor always comes from the authenticated app session (not the form).
create function public.app_stark_quote_discount_review(
  p_org uuid, p_quote uuid,p_lead uuid,p_actor uuid,p_command text,p_expected_fingerprint text
) returns table(review_status text, fingerprint text, is_approver boolean, is_configured boolean, commercial_terms text)
language plpgsql security definer set search_path=pg_catalog,public
as $$
declare c record; selected_approver uuid; is_reviewer boolean:=false; cap numeric; decision text; required boolean;
begin
  if p_org is distinct from 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
    or not exists(select 1 from public.organization_members m where m.organization_id=p_org and m.user_id=p_actor
      and m.is_active is true and m.is_internal_support is false)
    or coalesce(p_command,'') not in ('status','request','approve','reject') then
    raise exception 'Quote discount review is unavailable.' using errcode='42501';
  end if;
  select a.user_id into selected_approver
    from public.stark_quote_discount_approvers a
    join public.organization_members m on m.organization_id=a.organization_id and m.user_id=a.user_id
      and m.is_active is true and m.is_internal_support is false
    where a.organization_id=p_org;
  is_reviewer:=coalesce(selected_approver=p_actor,false);
  if p_command in ('approve','reject') and not is_reviewer then
    raise exception 'Only the designated Stark approver can decide this request.' using errcode='42501';
  end if;
  if p_command<>'status' then
    perform 1 from public.quotes q where q.organization_id=p_org and q.id=p_quote and q.lead_id=p_lead
      and lower(q.status) in ('draft','compiled','in_review','revised','approved') and q.sent_version_id is null
      for update;
    if not found then raise exception 'This quote is not a reviewable draft.'; end if;
    perform 1 from public.quote_versions v join public.quotes q on q.current_version_id=v.id
      where q.id=p_quote and v.quote_id=q.id for update of v;
  end if;
  select exists(select 1 from public.quote_line_items ln join public.quotes q on q.id=ln.quote_id
    where q.id=p_quote and q.organization_id=p_org and q.lead_id=p_lead
    and public.app_stark_discount_line_needs_review(p_org,ln)) into required;
  if not required then
    if p_command<>'status' then raise exception 'No named discount approval is required.'; end if;
    return query select 'not_required'::text,null::text,is_reviewer,selected_approver is not null,null::text;
    return;
  end if;
  select * into c from public.app_stark_discount_quote_candidate(p_org,p_quote,p_lead);
  if not found then
    if p_command<>'status' then raise exception 'Finish saving eligible pricing and terms before requesting approval.'; end if;
    return query select 'blocked'::text,null::text,is_reviewer,selected_approver is not null,null::text;
    return;
  end if;
  cap:=public.app_stark_discount_cap(p_org);
  if p_command<>'status' and (selected_approver is null or c.source_fingerprint is distinct from p_expected_fingerprint) then
    raise exception 'Approver not configured, or quote changed. Refresh the quote before continuing.' using errcode='40001';
  end if;
  if p_command='request' then
    insert into public.stark_quote_discount_decisions
      (organization_id,quote_id,quote_version_id,source_fingerprint,approval_cap,requested_by)
      values(p_org,p_quote,c.quote_version_id,c.source_fingerprint,cap,p_actor)
      on conflict(organization_id,quote_id,quote_version_id,source_fingerprint,approval_cap) do nothing;
  elsif p_command in ('approve','reject') then
    update public.stark_quote_discount_decisions d
      set status=case when p_command='approve' then 'approved' else 'rejected' end,
          decided_by=p_actor,decided_at=now()
      where d.organization_id=p_org and d.quote_id=p_quote and d.quote_version_id=c.quote_version_id
      and d.source_fingerprint=c.source_fingerprint and d.approval_cap=cap and d.status='pending';
    if not found then raise exception 'No pending request matches this exact quotation.'; end if;
  end if;
  select d.status into decision from public.stark_quote_discount_decisions d
    where d.organization_id=p_org and d.quote_id=p_quote and d.quote_version_id=c.quote_version_id
      and d.source_fingerprint=c.source_fingerprint and d.approval_cap=cap;
  if p_command='status' and decision is null
    and exists(select 1 from public.stark_quote_issuances i where i.organization_id=p_org and i.quote_id=p_quote
      and i.quote_version_id=c.quote_version_id and i.source_fingerprint=c.source_fingerprint) then
    decision:='approved';
  end if;
  return query select coalesce(decision,'required'),c.source_fingerprint,is_reviewer,selected_approver is not null,
    case when is_reviewer then c.source_snapshot->'version'->>'customer_message' else null end;
end;
$$;

revoke all on function public.app_stark_discount_cap(uuid) from public,anon,authenticated,service_role;
revoke all on function public.app_stark_discount_line_needs_review(uuid,public.quote_line_items) from public,anon,authenticated,service_role;
revoke all on function public.app_stark_discount_quote_candidate(uuid,uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.app_stark_quote_discount_review(uuid,uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.app_stark_quote_discount_review(uuid,uuid,uuid,uuid,text,text) to service_role;
commit;
