-- Additive only: publishing immutable package bytes does not mark a draft sent,
-- lock a version, issue a customer decision, or create an order.
begin;

create table public.stark_quote_issuances (
  id uuid primary key default gen_random_uuid(),
  publication_no bigint generated always as identity,
  organization_id uuid not null references public.organizations(id),
  quote_id uuid not null references public.quotes(id),
  quote_version_id uuid not null references public.quote_versions(id),
  issued_by uuid not null,
  issued_at timestamptz not null default clock_timestamp(),
  valid_until date not null,
  policy_revision text not null check (length(policy_revision) between 1 and 100),
  source_fingerprint text not null check (source_fingerprint ~ '^[a-f0-9]{64}$'),
  source_snapshot jsonb not null check (jsonb_typeof(source_snapshot) = 'object'),
  review_token text not null unique check (review_token ~ '^starkq1_[A-Za-z0-9_-]{43}$'),
  pdf_bytes bytea not null check (
    octet_length(pdf_bytes) between 10 and 4194304
    and substring(pdf_bytes from 1 for 5) = decode('255044462d','hex')
  ),
  pdf_sha256 text generated always as (encode(sha256(pdf_bytes), 'hex')) stored,
  constraint stark_quote_issuances_org_only check (organization_id = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid),
  constraint stark_quote_issuances_source_unique unique (quote_id, quote_version_id, source_fingerprint, policy_revision)
);

alter table public.stark_quote_issuances enable row level security;
revoke all on public.stark_quote_issuances from public, anon, authenticated, service_role;

-- All models are captured in one statement so version, editable quote lines and
-- charge data cannot be assembled from mismatched reads.
create function public.app_s52_stark_quote_issue_context(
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

-- Lock quote and current version before validating the matching frozen context.
-- This records a publication artifact only, with no contact/provider side effect.
create function public.app_s52_stark_quote_issue_pdf(
  p_organization_id uuid, p_quote_id uuid, p_lead_id uuid, p_actor_id uuid,
  p_quote_version_id uuid, p_source_fingerprint text, p_policy_revision text,
  p_review_token text, p_pdf_bytes bytea
)
returns table(issuance_id uuid, quote_version_id uuid, review_token text, pdf_sha256 text, valid_until date)
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  ctx record;
begin
  if p_organization_id is distinct from 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid or not exists (
    select 1 from public.organization_members m where m.organization_id=p_organization_id
      and m.user_id=p_actor_id and m.is_active is true
  ) then
    raise exception 'Quote issuance unavailable for this workspace.' using errcode='42501';
  end if;

  perform 1 from public.quotes q
    where q.organization_id=p_organization_id and q.id=p_quote_id and q.lead_id=p_lead_id
      and q.current_version_id=p_quote_version_id for update;
  if not found then raise exception 'The active quote version changed. Regenerate the package.' using errcode='40001'; end if;
  perform 1 from public.quote_versions v where v.id=p_quote_version_id and v.quote_id=p_quote_id for update;

  select * into ctx from public.app_s52_stark_quote_issue_context(p_organization_id,p_quote_id,p_lead_id);
  if not found or ctx.quote_version_id is distinct from p_quote_version_id
    or ctx.source_fingerprint is distinct from p_source_fingerprint then
    raise exception 'This quote changed or is not ready to issue. Review and regenerate it.' using errcode='40001';
  end if;

  insert into public.stark_quote_issuances (
    organization_id, quote_id, quote_version_id, issued_by, valid_until,
    policy_revision, source_fingerprint, source_snapshot, review_token, pdf_bytes
  ) values (
    p_organization_id, p_quote_id, p_quote_version_id, p_actor_id, ctx.valid_until,
    p_policy_revision, ctx.source_fingerprint, ctx.source_snapshot, p_review_token, p_pdf_bytes
  ) on conflict on constraint stark_quote_issuances_source_unique do nothing;

  return query select i.id, i.quote_version_id, i.review_token, i.pdf_sha256, i.valid_until
    from public.stark_quote_issuances i where i.organization_id=p_organization_id and i.quote_id=p_quote_id
      and i.quote_version_id=p_quote_version_id and i.source_fingerprint=ctx.source_fingerprint
      and i.policy_revision=p_policy_revision;
end;
$$;

-- Restore old issued files verbatim without consulting the mutable editor.
-- Version-bound acceptance is deliberately not exposed by this read function.
create function public.app_s52_stark_quote_read_issued_pdf(
  p_quote_id uuid, p_review_token text default null, p_organization_id uuid default null, p_issuance_id uuid default null
)
returns table(issuance_id uuid, quote_version_id uuid, valid_until date, policy_revision text, pdf_sha256 text, pdf_hex text)
language sql stable security definer set search_path = pg_catalog, public
as $$
  select i.id, i.quote_version_id, i.valid_until, i.policy_revision, i.pdf_sha256, encode(i.pdf_bytes,'hex')
  from public.stark_quote_issuances i where i.quote_id=p_quote_id and (
    (p_issuance_id is null and p_review_token ~ '^starkq1_[A-Za-z0-9_-]{43}$' and i.review_token=p_review_token)
    or (p_review_token is null and i.organization_id=p_organization_id and i.id=p_issuance_id)
  );
$$;

revoke all on function public.app_s52_stark_quote_issue_context(uuid,uuid,uuid) from public, anon, authenticated;
revoke all on function public.app_s52_stark_quote_issue_pdf(uuid,uuid,uuid,uuid,uuid,text,text,text,bytea) from public, anon, authenticated;
revoke all on function public.app_s52_stark_quote_read_issued_pdf(uuid,text,uuid,uuid) from public, anon, authenticated;
grant execute on function public.app_s52_stark_quote_issue_context(uuid,uuid,uuid) to service_role;
grant execute on function public.app_s52_stark_quote_issue_pdf(uuid,uuid,uuid,uuid,uuid,text,text,text,bytea) to service_role;
grant execute on function public.app_s52_stark_quote_read_issued_pdf(uuid,text,uuid,uuid) to service_role;

create table public.stark_quote_issued_decisions (
  issuance_id uuid primary key references public.stark_quote_issuances(id),
  decision text not null check (decision in ('approved','rejected','revision_requested')),
  reviewed_at timestamptz not null default clock_timestamp(),
  signer_name text,
  comment text,
  order_id uuid references public.orders(id),
  contract_id uuid references public.contracts(id),
  check (
    (decision='approved' and signer_name is not null and order_id is not null and contract_id is not null)
    or (decision<>'approved' and signer_name is null and order_id is null and contract_id is null)
  )
);
alter table public.stark_quote_issued_decisions enable row level security;
revoke all on public.stark_quote_issued_decisions from public, anon, authenticated, service_role;

create table public.stark_quote_issued_deliveries (
  provider_id text primary key check (length(provider_id) between 1 and 200),
  issuance_id uuid not null references public.stark_quote_issuances(id),
  actor_id uuid not null,
  recipient text not null check (length(recipient) between 3 and 254),
  delivered_at timestamptz not null default clock_timestamp()
);
alter table public.stark_quote_issued_deliveries enable row level security;
revoke all on public.stark_quote_issued_deliveries from public, anon, authenticated, service_role;

-- Public view returns only safe, pinned metadata. Never expose the underlying
-- private quote snapshot/line calculation internals or service credentials.
create function public.app_s52_stark_quote_issued_review(p_review_token text)
returns table(
  quote_id uuid, quote_number text, quote_version_id uuid, version_no integer,
  valid_until date, state text, decision_at timestamptz, signer_name text, policy_revision text
)
language sql stable security definer set search_path = pg_catalog, public
as $$
  select i.quote_id, i.source_snapshot->'quote'->>'quote_number', i.quote_version_id,
    (i.source_snapshot->'version'->>'version_no')::integer, i.valid_until,
    case
      when d.decision is not null then d.decision
      when i.valid_until < (statement_timestamp() at time zone 'Asia/Kolkata')::date then 'expired'
      when exists (
        select 1 from public.stark_quote_issuances newer
        where newer.quote_id=i.quote_id and newer.organization_id=i.organization_id and newer.publication_no>i.publication_no
      ) then 'superseded'
      when exists (
        select 1 from public.app_s52_stark_quote_issue_context(
          i.organization_id, i.quote_id, (i.source_snapshot->'quote'->>'lead_id')::uuid
        ) ctx where ctx.quote_version_id=i.quote_version_id and ctx.source_fingerprint=i.source_fingerprint
      ) then 'open'
      else 'superseded'
    end,
    d.reviewed_at, d.signer_name, i.policy_revision
  from public.stark_quote_issuances i left join public.stark_quote_issued_decisions d on d.issuance_id=i.id
  where p_review_token ~ '^starkq1_[A-Za-z0-9_-]{43}$' and i.review_token=p_review_token;
$$;

-- Internal callers first authorize the quote using normal workspace RLS;
-- this function only finds the exact accepted/sent version already identified
-- by that caller. Never let an older artifact stand in for a different version.
create function public.app_s52_stark_quote_latest_issued_id(
  p_quote_id uuid,p_organization_id uuid,p_quote_version_id uuid
)
returns table(issuance_id uuid)
language sql stable security definer set search_path = pg_catalog, public
as $$
  select i.id from public.stark_quote_issuances i
  join public.quotes q on q.id=i.quote_id and q.organization_id=i.organization_id
  left join public.stark_quote_issued_decisions d on d.issuance_id=i.id and d.decision='approved'
  where i.quote_id=p_quote_id and i.organization_id=p_organization_id and i.quote_version_id=p_quote_version_id
    and (
      (q.accepted_version_id=p_quote_version_id and d.issuance_id is not null)
      or (q.accepted_version_id is null and lower(q.status)='sent'
        and coalesce(q.sent_version_id,q.current_version_id)=p_quote_version_id
        and exists (
          select 1 from public.app_s52_stark_quote_issue_context(i.organization_id,q.id,q.lead_id) c
          where c.quote_version_id=i.quote_version_id and c.source_fingerprint=i.source_fingerprint
        )
      )
    )
  order by (d.issuance_id is not null) desc,i.publication_no desc limit 1;
$$;

-- The service calls this only after an email provider accepts the delivery.
-- The evidence binds to the original artifact even if a later issue was made.
create function public.app_s52_stark_quote_record_email(
  p_quote_id uuid, p_issuance_id uuid, p_actor_id uuid, p_recipient text, p_provider_id text
)
returns table(issuance_id uuid)
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  i public.stark_quote_issuances%rowtype;
  d public.stark_quote_issued_deliveries%rowtype;
begin
  select * into i from public.stark_quote_issuances x where x.id=p_issuance_id and x.quote_id=p_quote_id;
  if not found or not exists (
    select 1 from public.organization_members m
    where m.organization_id=i.organization_id and m.user_id=p_actor_id and m.is_active is true
  ) then raise exception 'Issued quote not available.' using errcode='42501'; end if;

  perform 1 from public.quotes q where q.id=i.quote_id and q.organization_id=i.organization_id for update;
  if not found then raise exception 'Issued quote not available.' using errcode='42501'; end if;

  insert into public.stark_quote_issued_deliveries (provider_id, issuance_id, actor_id, recipient)
  values (p_provider_id, i.id, p_actor_id, p_recipient)
  on conflict (provider_id) do nothing;

  select * into d from public.stark_quote_issued_deliveries x where x.provider_id=p_provider_id;
  if d.issuance_id is distinct from i.id or d.recipient is distinct from p_recipient or d.actor_id is distinct from p_actor_id then
    raise exception 'Delivery evidence did not match this issue.' using errcode='40001';
  end if;

  update public.quotes q set industry_metadata=coalesce(q.industry_metadata,'{}'::jsonb)||jsonb_build_object(
    'customer_review_sent_at',d.delivered_at,'customer_review_sent_to',p_recipient,
    'customer_review_sent_by',p_actor_id,'customer_review_provider_id',p_provider_id,
    'customer_review_sent_issuance_id',i.id,'customer_review_sent_version_id',i.quote_version_id
  ) where q.organization_id=i.organization_id and q.id=i.quote_id
    and not exists (
      select 1 from public.stark_quote_issuances newer
      where newer.quote_id=i.quote_id and newer.organization_id=i.organization_id and newer.publication_no>i.publication_no
    )
    and not exists (
      select 1 from public.stark_quote_issued_deliveries newer
      where newer.issuance_id=i.id and newer.delivered_at>d.delivered_at
    );
  return query select i.id;
end;
$$;

-- The existing global version lock blocks approved -> sent and the canonical
-- acceptance's first approved-at/by values. Add a transaction-bound exception
-- only for approved package acceptance, after preserving all commercial fields.
create table public.stark_quote_issued_transitions (
  transaction_id bigint primary key,
  issuance_id uuid not null references public.stark_quote_issuances(id),
  actor_id uuid not null
);
alter table public.stark_quote_issued_transitions enable row level security;
revoke all on public.stark_quote_issued_transitions from public, anon, authenticated, service_role;

create or replace function public.app_prevent_locked_quote_version_mutation()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if tg_op = 'DELETE' then
    if public.app_quote_version_is_immutable(old.status) then
      raise exception 'Locked quote version cannot be deleted; create a revised quote version instead';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    -- Only the guarded, same-transaction customer decision can authorize these
    -- metadata-only transitions. Never allow editing version commercial facts.
    if ((lower(old.status)='approved' and lower(new.status)='sent')
         or (lower(old.status)='sent' and lower(new.status)='accepted'))
       and to_jsonb(new) - array['status','approved_at','approved_by','sent_at','sent_by','updated_at']
         = to_jsonb(old) - array['status','approved_at','approved_by','sent_at','sent_by','updated_at']
       and exists (
         select 1 from public.stark_quote_issued_transitions t
         join public.stark_quote_issuances i on i.id=t.issuance_id
         where t.transaction_id=txid_current()
           and i.quote_version_id=old.id and i.quote_id=old.quote_id
           and i.organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
           and (
             (lower(old.status)='approved' and lower(new.status)='sent'
              and old.sent_at is null and old.sent_by is null
              and new.sent_at=transaction_timestamp() and new.sent_by=t.actor_id
              and new.approved_at is not distinct from old.approved_at
              and new.approved_by is not distinct from old.approved_by)
             or
             (lower(old.status)='sent' and lower(new.status)='accepted'
              and new.sent_at is not distinct from old.sent_at
              and new.sent_by is not distinct from old.sent_by
              and new.approved_at is not distinct from coalesce(old.approved_at,transaction_timestamp())
              and new.approved_by is not distinct from coalesce(old.approved_by,t.actor_id))
           )
       ) then
      return new;
    end if;

    if public.app_quote_version_is_immutable(old.status) then
      if new.quote_id is distinct from old.quote_id
         or new.version_no is distinct from old.version_no
         or new.pricing_basis is distinct from old.pricing_basis
         or new.display_currency is distinct from old.display_currency
         or new.valid_until is distinct from old.valid_until
         or new.customer_message is distinct from old.customer_message
         or new.internal_notes is distinct from old.internal_notes
         or new.total_line_count is distinct from old.total_line_count
         or new.created_by is distinct from old.created_by
         or new.approved_by is distinct from old.approved_by
         or new.approved_at is distinct from old.approved_at
         or new.sent_by is distinct from old.sent_by
         or new.sent_at is distinct from old.sent_at then
        raise exception 'Locked quote version cannot be commercially edited; create a revised quote version instead';
      end if;

      if new.status is distinct from old.status
         and not (
           lower(coalesce(old.status, '')) = 'sent'
           and lower(coalesce(new.status, '')) in ('accepted','rejected','superseded')
         )
         and not (
           lower(coalesce(old.status, '')) = 'approved'
           and lower(coalesce(new.status, '')) = 'superseded'
         ) then
        raise exception 'Locked quote version status cannot be changed except sent to accepted/rejected/superseded or approved to superseded';
      end if;
    end if;
    return new;
  end if;
  return new;
end;
$function$;

-- Existing order seed trigger uses a distinct Stark issuance branch only
-- inside the validated acceptance transaction. All other orders use its
-- unchanged historical execution path.
CREATE OR REPLACE FUNCTION public.app_seed_order_lines_from_contract_lines()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare issued public.stark_quote_issuances%rowtype;
begin
  if new.legacy_contract_id is null then
    return new;
  end if;

  -- The legacy join by nullable product/variant keys can multiply each
  -- packaging size on the same order. During issued-package acceptance use
  -- only the package's commercial lines and captured version line identity.
  select i.* into issued from public.stark_quote_issued_transitions t
    join public.stark_quote_issuances i on i.id=t.issuance_id
    where i.organization_id=new.organization_id and i.quote_id=new.source_quote_id
      and i.quote_version_id=new.source_quote_version_id and t.transaction_id=txid_current();
  if found then
    insert into public.order_lines (
      organization_id,order_id,source_contract_line_item_id,source_quote_version_line_item_id,
      product_id,product_variant_id,product_category_id,product_name_snapshot,variant_name_snapshot,
      category_snapshot,sku_code,hs_code,hsn_code,quoted_quantity,ordered_quantity,unit_of_measure,
      unit_price,currency,line_total,line_status,change_type,change_reason,pricing_snapshot,product_snapshot
    )
    select new.organization_id,new.id,cli.id,v.version_line_id,
      cli.product_id,cli.product_variant_id,p.category_id,coalesce(v.product_name,p.name,'Product'),
      pv.name,pc.name,coalesce(pv.sku_code,v.sku_code,p.sku_code,p.sku,''),
      coalesce(pv.hsn_code,v.hsn_code,p.hsn_code),coalesce(pv.hsn_code,v.hsn_code,p.hsn_code),
      x.quantity,x.quantity,'units',x.unit_price,x.currency,x.quantity*x.unit_price,
      'draft','from_quote','Seeded from issued Stark quotation',
      jsonb_build_object('source','contract_line_items','contract_line_item_id',cli.id,
        'quote_id',new.source_quote_id,'quote_version_line_item_id',v.version_line_id,'quote_issuance_id',issued.id,
        'quote_pdf_sha256',issued.pdf_sha256),
      jsonb_build_object('product_id',cli.product_id,'product_variant_id',cli.product_variant_id)
    from jsonb_to_recordset(issued.source_snapshot->'lines')
      x(id uuid,product_id uuid,product_variant_id uuid,quantity numeric,unit_price numeric,currency text)
    join public.contract_line_items cli on cli.organization_id=new.organization_id
      and cli.contract_id=new.legacy_contract_id and cli.source_quote_line_item_id=x.id
    left join public.products p on p.id=cli.product_id and p.organization_id=new.organization_id
    left join public.product_variants pv on pv.id=cli.product_variant_id and pv.product_id=cli.product_id
    left join public.product_categories pc on pc.id=p.category_id and pc.organization_id=new.organization_id
    left join lateral (
      select frozen.id as version_line_id,frozen.product_name,frozen.sku_code,frozen.hsn_code
      from jsonb_to_recordset(issued.source_snapshot->'versionLines')
        frozen(id uuid,product_id uuid,product_variant_id uuid,moq numeric,final_unit_price numeric,
          display_currency text,product_name text,sku_code text,hsn_code text,calculation_meta jsonb)
      where frozen.calculation_meta->>'source_quote_line_id'=x.id::text
        or (
          frozen.calculation_meta->>'source_quote_line_id' is null
          and x.product_id is not null and frozen.product_id=x.product_id
          and frozen.product_variant_id is not distinct from x.product_variant_id
          and frozen.moq=x.quantity and frozen.final_unit_price=x.unit_price
          and upper(frozen.display_currency)=upper(x.currency)
        )
      order by (frozen.calculation_meta->>'source_quote_line_id'=x.id::text) desc nulls last,frozen.id
      limit 1
    ) v on true
    where not exists (
      select 1 from public.order_lines ol where ol.organization_id=new.organization_id and ol.order_id=new.id
        and ol.source_contract_line_item_id=cli.id
    );
    return new;
  end if;

  insert into public.order_lines (
    organization_id,
    order_id,
    source_contract_line_item_id,
    source_quote_version_line_item_id,
    product_id,
    product_variant_id,
    product_category_id,
    product_name_snapshot,
    variant_name_snapshot,
    category_snapshot,
    sku_code,
    hs_code,
    hsn_code,
    quoted_quantity,
    ordered_quantity,
    unit_of_measure,
    unit_price,
    currency,
    line_total,
    line_status,
    change_type,
    change_reason,
    pricing_snapshot,
    product_snapshot
  )
  select
    new.organization_id,
    new.id,
    cli.id,
    qvli.id,
    cli.product_id,
    cli.product_variant_id,
    p.category_id,
    coalesce(p.name, qvli.product_name, 'Product'),
    pv.name,
    pc.name,
    coalesce(pv.sku_code, p.sku_code, p.sku, qvli.sku_code, ''),
    coalesce(pv.hsn_code, p.hsn_code, qvli.hsn_code),
    coalesce(pv.hsn_code, p.hsn_code, qvli.hsn_code),
    cli.quantity,
    cli.quantity,
    'units',
    cli.unit_price,
    cli.currency,
    coalesce(cli.quantity, 0) * coalesce(cli.unit_price, 0),
    'draft',
    'from_quote',
    'Seeded from accepted quote handoff',
    jsonb_build_object('source', 'contract_line_items', 'contract_line_item_id', cli.id, 'quote_id', new.source_quote_id, 'quote_version_line_item_id', qvli.id),
    jsonb_build_object('product_id', cli.product_id, 'product_variant_id', cli.product_variant_id)
  from public.contract_line_items cli
  left join public.products p on p.id = cli.product_id
  left join public.product_variants pv on pv.id = cli.product_variant_id
  left join public.product_categories pc on pc.id = p.category_id
  left join public.quote_version_line_items qvli
    on qvli.quote_version_id = new.source_quote_version_id
   and qvli.product_id is not distinct from cli.product_id
   and qvli.product_variant_id is not distinct from cli.product_variant_id
  where cli.contract_id = new.legacy_contract_id
    and not exists (
      select 1
      from public.order_lines ol
      where ol.order_id = new.id
        and ol.source_contract_line_item_id = cli.id
    );

  return new;
end;
$function$;

-- Decision + guarded application handoff in a single transaction. Reading or
-- downloading an issued package does not call this routine or mark it sent.
create function public.app_s52_stark_quote_record_decision(
  p_review_token text, p_decision text, p_signer_name text, p_accepted_terms boolean, p_comment text
)
returns table(
  decision text, reviewed_at timestamptz, quote_id uuid, quote_version_id uuid, lead_id uuid,
  order_id uuid, contract_id uuid, notify_user_id uuid, created boolean
)
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  i public.stark_quote_issuances%rowtype;
  q public.quotes%rowtype;
  d public.stark_quote_issued_decisions%rowtype;
  current_review record;
  handoff record;
  actor uuid;
  signer text := nullif(btrim(p_signer_name),'');
  buyer_comment text := nullif(btrim(p_comment),'');
  expected_net numeric;
  decided_at timestamptz;
begin
  if coalesce(p_decision,'') not in ('approved','rejected','revision_requested') then
    raise exception 'Invalid quote decision.' using errcode='22023';
  end if;
  if p_decision='approved' and (p_accepted_terms is not true or signer is null or length(signer)>160) then
    raise exception 'Enter your name and confirm acceptance.' using errcode='22023';
  end if;
  if p_decision<>'approved' and (buyer_comment is null or length(buyer_comment) not between 3 and 2500) then
    raise exception 'Describe the revision or rejection.' using errcode='22023';
  end if;
  select * into i from public.stark_quote_issuances x where p_review_token ~ '^starkq1_[A-Za-z0-9_-]{43}$'
    and x.review_token=p_review_token;
  if not found then raise exception 'Quote link not found.' using errcode='P0002'; end if;

  -- Package creation also locks this row; a competing issue or decision can
  -- neither supersede nor accept it between the state check and commit.
  select * into q from public.quotes x where x.id=i.quote_id and x.organization_id=i.organization_id for update;
  if not found then raise exception 'Quote link not found.' using errcode='P0002'; end if;
  perform 1 from public.quote_versions x where x.id=i.quote_version_id and x.quote_id=q.id for update;

  select * into d from public.stark_quote_issued_decisions x where x.issuance_id=i.id;
  if found then
    if d.decision is distinct from p_decision
      or d.signer_name is distinct from (case when p_decision='approved' then signer else null end)
      or d.comment is distinct from (case when p_decision<>'approved' then buyer_comment else null end)
    then raise exception 'This quote already has a decision.' using errcode='40001'; end if;
    return query select d.decision,d.reviewed_at,i.quote_id,i.quote_version_id,q.lead_id,d.order_id,d.contract_id,
      coalesce(q.created_by,i.issued_by),false;
    return;
  end if;

  select * into current_review from public.app_s52_stark_quote_issued_review(p_review_token);
  if not found or current_review.state <> 'open' then
    raise exception 'This quotation is expired or was replaced. Request the current quotation.' using errcode='40001';
  end if;
  if q.accepted_version_id is not null or (q.sent_version_id is not null and q.sent_version_id<>i.quote_version_id) then
    raise exception 'This quotation is no longer the active version.' using errcode='40001';
  end if;

  select m.user_id into actor from public.organization_members m
    where m.organization_id=i.organization_id and m.is_active is true and m.user_id in (q.created_by,i.issued_by)
    order by (m.user_id = q.created_by) desc nulls last limit 1;

  if p_decision='approved' then
    -- Never add to or repurpose a pre-existing order/contract.
    if exists (select 1 from public.orders o where o.organization_id=i.organization_id and o.source_quote_id=q.id)
      or exists (select 1 from public.contracts c where c.organization_id=i.organization_id and c.quote_id=q.id) then
      raise exception 'This quotation already has a handoff.' using errcode='40001';
    end if;
    if actor is null then raise exception 'No active quotation owner.' using errcode='40001'; end if;

    insert into public.stark_quote_issued_transitions (transaction_id,issuance_id,actor_id)
      values (txid_current(),i.id,actor);
    if lower(q.status)<>'sent' then
      perform 1 from public.app_send_quote_version_with_fanout_tx(
        i.quote_version_id,actor,signer,'Customer approved the issued quotation package.',false,'none','stark_issued_quote_approval'
      );
    end if;
    -- Existing send/accept alignment may use sent_version_id or current_version_id.
    -- Ensure it cannot select a version other than the artifact just signed.
    if not exists (
      select 1 from public.quotes x where x.organization_id=i.organization_id and x.id=q.id
        and lower(x.status)='sent' and x.current_version_id=i.quote_version_id
        and coalesce(x.sent_version_id,x.current_version_id)=i.quote_version_id and x.accepted_version_id is null
    ) or not exists (
      select 1 from public.app_s52_stark_quote_issued_review(p_review_token) y where y.state='open'
    ) then raise exception 'The sent version no longer matches the issued package.' using errcode='40001'; end if;

    select * into handoff from public.app_safe_accept_sent_quote_tx(
      i.organization_id,q.id,actor,'Customer signed the archived Stark quotation as '||signer
    );
    if not found or handoff.accepted_version_id is distinct from i.quote_version_id
      or handoff.order_id is null or handoff.contract_id is null then
      raise exception 'The order handoff could not be verified.' using errcode='40001';
    end if;

    delete from public.stark_quote_issued_transitions t where t.transaction_id=txid_current() and t.issuance_id=i.id;

    -- The canonical handoff still copies live lines. Verify its output against
    -- the immutable commercial projection before commit. A failure rolls back
    -- the send, handoff and decision together. Unpriced lead-requirement stubs
    -- are never part of the buyer's PDF or commercial handoff.
    delete from public.contract_line_items cl
      using public.quote_line_items ln
      where cl.organization_id=i.organization_id and cl.contract_id=handoff.contract_id
        and cl.source_quote_line_item_id=ln.id and ln.quote_id=q.id
        and ln.input_snapshot_json->>'source'='lead_requirement' and coalesce(ln.unit_price,0)<=0
        and not exists (
          select 1 from jsonb_to_recordset(i.source_snapshot->'lines') item(id uuid)
          where item.id=cl.source_quote_line_item_id
        );

    if exists (
      select 1
      from jsonb_to_recordset(i.source_snapshot->'lines')
        item(id uuid, product_id uuid, product_variant_id uuid, quantity numeric, unit_price numeric, currency text)
      full join (
        select cl.source_quote_line_item_id as id,cl.product_id,cl.product_variant_id,cl.quantity,cl.unit_price,cl.currency
        from public.contract_line_items cl where cl.organization_id=i.organization_id and cl.contract_id=handoff.contract_id
      ) line on line.id=item.id
      where item.id is null or line.id is null or item.quantity is distinct from line.quantity
        or item.unit_price is distinct from line.unit_price or item.currency is distinct from line.currency
        or item.product_id is distinct from line.product_id or item.product_variant_id is distinct from line.product_variant_id
    ) or (
      select count(*) from public.contract_line_items cl where cl.organization_id=i.organization_id and cl.contract_id=handoff.contract_id
    ) <> jsonb_array_length(i.source_snapshot->'lines') then
      raise exception 'The order line prices did not match the issued package.' using errcode='40001';
    end if;
    if exists (
      select 1 from jsonb_to_recordset(i.source_snapshot->'lines')
        item(id uuid,quantity numeric,unit_price numeric,currency text)
      full join (
        select cl.source_quote_line_item_id as id,ol.quoted_quantity,ol.ordered_quantity,ol.unit_price,ol.currency,ol.line_total
        from public.order_lines ol
        join public.contract_line_items cl on cl.id=ol.source_contract_line_item_id and cl.organization_id=i.organization_id
          and cl.contract_id=handoff.contract_id
        where ol.organization_id=i.organization_id and ol.order_id=handoff.order_id
      ) line on line.id=item.id
      where item.id is null or line.id is null or item.quantity is distinct from line.quoted_quantity
        or item.quantity is distinct from line.ordered_quantity or item.unit_price is distinct from line.unit_price
        or item.currency is distinct from line.currency or item.quantity*item.unit_price is distinct from line.line_total
    ) or (
      select count(*) from public.order_lines ol where ol.organization_id=i.organization_id and ol.order_id=handoff.order_id
    ) <> jsonb_array_length(i.source_snapshot->'lines') then
      raise exception 'The seeded order quantities or prices did not match the issued package.' using errcode='40001';
    end if;

    select sum(x.quantity*x.unit_price) into expected_net
      from jsonb_to_recordset(i.source_snapshot->'lines') x(quantity numeric,unit_price numeric);
    if not exists (
      select 1 from public.orders o join public.contracts c on c.id=o.legacy_contract_id
      where o.id=handoff.order_id and o.organization_id=i.organization_id and o.source_quote_id=q.id
        and o.source_quote_version_id=i.quote_version_id and o.total_order_value=expected_net
        and c.id=handoff.contract_id and c.organization_id=i.organization_id and c.quote_id=q.id
        and c.accepted_quote_version_id=i.quote_version_id
    ) then raise exception 'The order totals or source version did not match the issued package.' using errcode='40001'; end if;

    insert into public.stark_quote_issued_decisions (issuance_id,decision,signer_name,order_id,contract_id)
      values (i.id,p_decision,signer,handoff.order_id,handoff.contract_id) returning * into d;
  else
    insert into public.stark_quote_issued_decisions (issuance_id,decision,comment)
      values (i.id,p_decision,buyer_comment) returning * into d;

    if p_decision='rejected' and lower(q.status)='sent' then
      update public.quote_versions v set status='rejected',updated_at=d.reviewed_at
        where v.id=i.quote_version_id and v.quote_id=i.quote_id and lower(v.status)='sent';
    end if;
  end if;

  decided_at:=d.reviewed_at;
  update public.quotes x set last_customer_response_at=decided_at,updated_at=decided_at,
    lifecycle_outcome=case when p_decision='revision_requested' then 'revision_requested'
      when p_decision='rejected' then 'rejected_archived' else x.lifecycle_outcome end,
    follow_up_at=case when p_decision='revision_requested' then null else x.follow_up_at end,
    archived_at=case when p_decision='rejected' then decided_at else x.archived_at end,
    archive_reason=case when p_decision='rejected' then buyer_comment else x.archive_reason end,
    industry_metadata=coalesce(x.industry_metadata,'{}'::jsonb)||jsonb_build_object(
      'customer_quote_decision',p_decision,'customer_quote_decision_at',decided_at,
      'customer_quote_decision_issuance_id',i.id,'customer_quote_decision_version_id',i.quote_version_id,
      'customer_quote_signer_name',d.signer_name,'customer_quote_signed_at',case when p_decision='approved' then decided_at end,
      'customer_quote_revision_comment',case when p_decision='revision_requested' then buyer_comment end,
      'customer_quote_revision_at',case when p_decision='revision_requested' then decided_at end,
      'customer_quote_rejection_comment',case when p_decision='rejected' then buyer_comment end,
      'customer_quote_rejected_at',case when p_decision='rejected' then decided_at end
    )
    where x.id=q.id and x.organization_id=i.organization_id;

  insert into public.quote_lifecycle_events (
    organization_id,quote_id,lead_id,event_type,outcome,actor_name,actor_type,message,metadata
  ) values (
    i.organization_id,q.id,q.lead_id,'quote_outcome',
    case when p_decision='approved' then 'accepted_handoff' when p_decision='rejected' then 'rejected_archived' else p_decision end,
    coalesce(d.signer_name,'Customer'),'customer',
    case when p_decision='approved' then 'Customer approved the issued quotation.'
      when p_decision='rejected' then 'Customer rejected the issued quotation.'
      else 'Customer requested a revision to the issued quotation.' end,
    jsonb_build_object('source','public_stark_issued_quote_review','decision',p_decision,'quote_version_id',i.quote_version_id,
      'issuance_id',i.id,'order_id',d.order_id,'previous_status',q.status)
  );

  return query select d.decision,d.reviewed_at,i.quote_id,i.quote_version_id,q.lead_id,d.order_id,d.contract_id,
    actor,true;
end;
$$;

revoke all on function public.app_s52_stark_quote_latest_issued_id(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.app_s52_stark_quote_latest_issued_id(uuid,uuid,uuid) to service_role;
revoke all on function public.app_s52_stark_quote_issued_review(text) from public,anon,authenticated;
revoke all on function public.app_s52_stark_quote_record_email(uuid,uuid,uuid,text,text) from public,anon,authenticated;
revoke all on function public.app_s52_stark_quote_record_decision(text,text,text,boolean,text) from public,anon,authenticated;
grant execute on function public.app_s52_stark_quote_issued_review(text) to service_role;
grant execute on function public.app_s52_stark_quote_record_email(uuid,uuid,uuid,text,text) to service_role;
grant execute on function public.app_s52_stark_quote_record_decision(text,text,text,boolean,text) to service_role;

commit;
