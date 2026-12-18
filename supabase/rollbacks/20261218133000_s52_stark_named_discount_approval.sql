-- Restore old issuance rules. Keep private audit records and configured identity for retention.
begin;
create or replace function public.app_s52_stark_quote_issue_context(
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


drop function if exists public.app_stark_quote_discount_review(uuid,uuid,uuid,uuid,text,text);
drop function if exists public.app_stark_discount_quote_candidate(uuid,uuid,uuid);
drop function if exists public.app_stark_discount_line_needs_review(uuid,public.quote_line_items);
drop function if exists public.app_stark_discount_cap(uuid);
commit;
