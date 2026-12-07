begin;

-- An approved classification belongs to one exact Stark packaging identity.
create table public.stark_packaging_hsn_reviews (
  organization_id uuid not null references public.organizations(id) on delete cascade
    check (organization_id = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid),
  identity_key text not null check (identity_key ~ '^[0-9a-f]{64}$'),
  hsn_code text not null check (hsn_code ~ '^(\d{6}|\d{8})$' and hsn_code !~ '^0+$'),
  verified_by uuid references auth.users(id) on delete set null,
  verified_at timestamptz not null default now(),
  primary key (organization_id, identity_key)
);
alter table public.stark_packaging_hsn_reviews enable row level security;
alter table public.stark_packaging_hsn_reviews force row level security;
revoke all on public.stark_packaging_hsn_reviews from public, anon, authenticated, service_role;
grant select, insert on public.stark_packaging_hsn_reviews to service_role;

-- Store the exact printed packaging codes inside the winning immutable
-- publication, in the same transaction that inserts its PDF bytes.
create function public.app_s52_stark_quote_issue_pdf_with_item_codes(
  p_organization_id uuid, p_quote_id uuid, p_lead_id uuid, p_actor_id uuid,
  p_quote_version_id uuid, p_source_fingerprint text, p_policy_revision text,
  p_review_token text, p_pdf_bytes bytea, p_item_codes jsonb
) returns table(issuance_id uuid, quote_version_id uuid, review_token text, pdf_sha256 text, valid_until date)
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare issued record;
begin
  if jsonb_typeof(p_item_codes) is distinct from 'object' or octet_length(p_item_codes::text)>64000
    or exists (select 1 from jsonb_each(p_item_codes) e
      where e.key !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or jsonb_typeof(e.value) is distinct from 'object'
      or coalesce(length(e.value->>'itemCode'),0)>120
      or coalesce(e.value->>'hsn','') !~ '^([0-9]{4}|[0-9]{6}|[0-9]{8})?$')
  then raise exception 'Invalid quotation item code snapshot.' using errcode='22023'; end if;

  select * into issued from public.app_s52_stark_quote_issue_pdf(
    p_organization_id,p_quote_id,p_lead_id,p_actor_id,p_quote_version_id,
    p_source_fingerprint,p_policy_revision,p_review_token,p_pdf_bytes);
  if not found then return; end if;
  if issued.review_token=p_review_token then
    if exists (select 1 from jsonb_object_keys(p_item_codes) k(key)
      where not exists (select 1 from public.stark_quote_issuances i
        cross join lateral jsonb_array_elements(i.source_snapshot->'lines') line
        where i.id=issued.issuance_id and line->>'id'=k.key and line->>'line_type'='packaging'))
    then raise exception 'Unknown packaging line in the quotation item code snapshot.' using errcode='22023'; end if;

    update public.stark_quote_issuances i
      set source_snapshot=jsonb_set(i.source_snapshot,'{itemCodes}',p_item_codes,true)
      where i.id=issued.issuance_id and i.organization_id=p_organization_id and i.review_token=p_review_token
      and not (i.source_snapshot ? 'itemCodes');
  end if;
  return query select issued.issuance_id,issued.quote_version_id,issued.review_token,issued.pdf_sha256,issued.valid_until;
end;
$$;

revoke all on function public.app_s52_stark_quote_issue_pdf_with_item_codes(uuid,uuid,uuid,uuid,uuid,text,text,text,bytea,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.app_s52_stark_quote_issue_pdf_with_item_codes(uuid,uuid,uuid,uuid,uuid,text,text,text,bytea,jsonb)
  to service_role;

-- On normal accepted-package order seeding, take both values from the exact
-- source line in the issuance, never a changed catalog or another size.
create function public.stark_order_line_apply_printed_item_codes()
returns trigger language plpgsql security definer set search_path = pg_catalog, public
as $$
declare code jsonb;
begin
  if new.organization_id is distinct from 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
    or new.source_contract_line_item_id is null or new.pricing_snapshot->>'quote_issuance_id' is null then return new; end if;
  select i.source_snapshot->'itemCodes'->(cli.source_quote_line_item_id::text) into code
    from public.stark_quote_issued_transitions t
    join public.stark_quote_issuances i on i.id=t.issuance_id
    join public.contract_line_items cli on cli.id=new.source_contract_line_item_id and cli.organization_id=new.organization_id
    join public.orders o on o.id=new.order_id and o.organization_id=new.organization_id
      and o.legacy_contract_id=cli.contract_id and o.source_quote_id=i.quote_id
      and o.source_quote_version_id=i.quote_version_id
    where t.transaction_id=txid_current() and i.organization_id=new.organization_id
      and i.id::text=new.pricing_snapshot->>'quote_issuance_id';
  if code is null then return new; end if;
  new.sku_code=coalesce(code->>'itemCode','');
  new.hsn_code=nullif(code->>'hsn','');
  new.hs_code=new.hsn_code;
  return new;
end;
$$;
revoke all on function public.stark_order_line_apply_printed_item_codes() from public, anon, authenticated, service_role;
create trigger stark_order_line_apply_printed_item_codes before insert on public.order_lines
  for each row execute function public.stark_order_line_apply_printed_item_codes();

commit;
