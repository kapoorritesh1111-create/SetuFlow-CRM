-- Stop rather than delete issued customer documents (or make issued links lose
-- their evidence). Remove only an unused installation.
begin;
lock table public.stark_quote_issuances in access exclusive mode;
do $$
begin
  if exists (select 1 from public.stark_quote_issuances) then
    raise exception 'Issued quote artifacts exist. Preserve this evidence; disable new publication in the app instead.';
  end if;
end;
$$;
drop function public.app_s52_stark_quote_record_decision(text,text,text,boolean,text);
drop function public.app_s52_stark_quote_record_email(uuid,uuid,uuid,text,text);
drop function public.app_s52_stark_quote_issued_review(text);
drop function public.app_s52_stark_quote_latest_issued_id(uuid,uuid,uuid);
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

CREATE OR REPLACE FUNCTION public.app_seed_order_lines_from_contract_lines()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.legacy_contract_id is null then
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

drop table public.stark_quote_issued_transitions;
drop table public.stark_quote_issued_deliveries;
drop table public.stark_quote_issued_decisions;
drop function public.app_s52_stark_quote_read_issued_pdf(uuid,text,uuid,uuid);
drop function public.app_s52_stark_quote_issue_pdf(uuid,uuid,uuid,uuid,uuid,text,text,text,bytea);
drop function public.app_s52_stark_quote_issue_context(uuid,uuid,uuid);
drop table public.stark_quote_issuances;
commit;
