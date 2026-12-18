-- Caller authentication and lead scope are enforced before this server-only RPC.
-- The decision remains on the exact quote version, not a mutable customer link.
begin;
create or replace function public.app_stark_adjust_packaging_quote_line_tx(
  p_organization_id uuid,p_quote_id uuid,p_lead_id uuid,p_line_id uuid,p_discount_type text,p_discount_value numeric,
  p_reason text,p_actor_user_id uuid,p_approval_threshold_percent numeric default 5
)
returns table(line_id uuid,final_unit_price numeric,discount_percent numeric,approval_required boolean)
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_quote public.quotes%rowtype; v_line public.quote_line_items%rowtype; v_version_id uuid;
  v_base numeric; v_discount numeric:=0; v_final numeric; v_pct numeric:=0; v_requires boolean:=false;
  v_breakdown jsonb:='{}'::jsonb; v_sell jsonb:='{}'::jsonb; v_qty numeric:=0; v_gst_pct numeric:=0; v_sep numeric:=0;
  v_product_total numeric:=0; v_subtotal numeric:=0; v_gst numeric:=0; v_kind text;
  v_limit numeric;
  v_manual boolean;
  v_proof_estimate boolean;
  v_mirror_id uuid;
  v_mirror_count integer;
begin
  if p_organization_id is distinct from 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
    or p_lead_id is null
    or exists(select 1 from public.platform_support_users s where s.user_id=p_actor_user_id and s.is_active is true)
    or not exists(select 1 from public.organization_members m where m.organization_id=p_organization_id and m.user_id=p_actor_user_id and m.is_active is true) then
    raise exception 'Stark quote access is required' using errcode='42501';
  end if;
  select least(5, greatest(0, coalesce((select approval_threshold_percent from public.stark_pricing_discount_policy
    where organization_id=p_organization_id), 5)), greatest(0,coalesce(p_approval_threshold_percent,5))) into v_limit;
  select * into v_quote from public.quotes where id=p_quote_id and organization_id=p_organization_id
    and (lead_id=p_lead_id or (lead_id is null and p_lead_id is null)) for update;
  if not found then raise exception 'Quote not found in organization'; end if;
  if lower(coalesce(v_quote.status,''))=any(array['sent','accepted','rejected','expired','cancelled','declined','approval_pending','superseded']) then raise exception 'Quote is locked or pending approval'; end if;
  v_version_id:=v_quote.current_version_id;
  if v_version_id is null then raise exception 'Current quote version is required'; end if;
  perform 1 from public.quote_versions where id=v_version_id and quote_id=p_quote_id and lower(coalesce(status,'')) in ('draft','compiled','in_review') for update;
  if not found then raise exception 'Current quote version is not editable'; end if;
  if exists (select 1 from public.approval_requests where quote_version_id=v_version_id and status in ('pending','approved')) then
    raise exception 'Create a new revision to change submitted or approved prices';
  end if;

  select * into v_line from public.quote_line_items where id=p_line_id and quote_id=p_quote_id and line_type='packaging' for update;
  if not found then raise exception 'Packaging quote line not found'; end if;
  v_manual := v_line.calculation_version is distinct from 5 and v_line.input_snapshot_json->>'source'='manual_packaging_price';
  if v_line.calculation_version is distinct from 5 and not coalesce(v_manual,false) then
    raise exception 'A verified packaging price is required';
  end if;
  v_proof_estimate := v_manual and v_line.input_snapshot_json->>'kind'='stark_proof_estimate'
    and v_quote.industry_metadata->>'estimate_kind'='stark_proof_estimate' and v_line.packaging_family_id is null;
  if v_manual and not coalesce(v_proof_estimate,false) and not exists (
    select 1 from public.packaging_service_families f where f.organization_id=p_organization_id and f.id=v_line.packaging_family_id
      and f.is_active is true and f.is_quoteable is true and f.pricing_engine_type is null
  ) then raise exception 'Manual packaging family is no longer quoteable'; end if;

  -- A legacy manual-line mirror used only the truncated SKU. Require its complete
  -- original snapshot as well, and reject ambiguity rather than updating multiple rows.
  select count(*), min(id::text)::uuid into v_mirror_count,v_mirror_id
    from public.quote_version_line_items where quote_version_id=v_version_id and line_type='packaging'
      and (calculation_meta->>'source_quote_line_id'=p_line_id::text
        or (v_manual and calculation_meta->>'source_quote_line_id' is null
          and sku_code='PKG-'||upper(left(p_line_id::text,8))
          and calculation_meta->'input_snapshot'=v_line.input_snapshot_json));
  if v_mirror_count <> 1 then raise exception 'The quote line is not uniquely bound to the active version'; end if;
  v_base:=coalesce(v_line.catalog_price_amount,0);
  if v_base<=0 then raise exception 'Base engine price is not available'; end if;
  v_kind:=coalesce(p_discount_type,'none');
  if v_kind not in ('none','percent','amount','customer_price') then raise exception 'Unsupported discount type'; end if;
  if v_kind <> 'none' and nullif(btrim(p_reason),'') is null then raise exception 'A reason is required'; end if;
  if p_discount_value is null or p_discount_value::text in ('NaN','Infinity','-Infinity') then raise exception 'A finite value is required'; end if;
  if coalesce(p_discount_value,0)<0 then raise exception 'Discount/customer price cannot be negative'; end if;
  if v_kind='percent' and p_discount_value>=100 then raise exception 'Percentage discount must be less than 100'; end if;
  if v_kind='customer_price' and coalesce(p_discount_value,0)<=0 then raise exception 'Customer price must be greater than zero'; end if;

  if v_kind='percent' then v_discount:=v_base*p_discount_value/100; v_final:=round(v_base-v_discount,8);
  elsif v_kind='amount' then
    v_discount:=p_discount_value; if v_discount>=v_base then raise exception 'Discount must be lower than the base unit price'; end if; v_final:=round(v_base-v_discount,8);
  elsif v_kind='customer_price' then v_final:=round(p_discount_value,8); v_discount:=greatest(v_base-v_final,0);
  else v_discount:=0; v_final:=v_base; end if;

  if v_final <= 0 then raise exception 'Adjusted unit price must be positive'; end if;
  v_pct:=case when v_final<v_base then round(((v_base-v_final)/v_base)*100,4) else 0 end;
  -- Compare the actual saved unit price without rounding the percentage first.
  v_requires:=(v_base-v_final)*100>v_base*v_limit;
  v_breakdown:=coalesce(v_line.pricing_breakdown_json,'{}'::jsonb);
  v_sell:=coalesce(v_breakdown->'selling_price','{}'::jsonb);
  v_qty:=coalesce(v_line.quantity,0);
  v_gst_pct:=coalesce(nullif(v_sell->>'gst_pct','')::numeric,0);
  v_sep:=coalesce(nullif(v_sell->>'separate_charges_total','')::numeric,0);
  v_product_total:=round(v_final*v_qty,2); v_subtotal:=round(v_product_total+v_sep,2); v_gst:=round(v_subtotal*v_gst_pct/100,2);
  v_sell:=v_sell||jsonb_build_object('unit_price',v_final,'product_total',v_product_total,'subtotal_before_gst',v_subtotal,'gst',v_gst,'grand_total_before_freight',round(v_subtotal+v_gst,2));
  v_breakdown:=v_breakdown||jsonb_build_object('selling_price',v_sell)||jsonb_build_object('price_adjustment',jsonb_build_object(
    'type',v_kind,'value',coalesce(p_discount_value,0),'base_unit_price',v_base,'final_unit_price',v_final,
    'discount_amount_per_unit',round(greatest(v_base-v_final,0),8),'discount_percent',v_pct,'reason',nullif(trim(coalesce(p_reason,'')),''),
    'approval_threshold_percent',v_limit,'approval_required',v_requires));

  update public.quote_line_items set unit_price=v_final,pricing_breakdown_json=v_breakdown,is_price_overridden=v_requires,
    override_reason=case when v_kind='customer_price' then case when v_requires then 'Custom customer price requires approval. ' else 'Custom customer price. ' end||coalesce(nullif(trim(coalesce(p_reason,'')),''),'')
      when v_discount>0 then case when v_requires then 'Packaging discount '||v_pct||'% requires approval. ' else 'Packaging discount '||v_pct||'% within allowed threshold. ' end||coalesce(nullif(trim(coalesce(p_reason,'')),''),'') else null end,
    overridden_by=case when v_requires then p_actor_user_id else null end,overridden_at=case when v_requires then now() else null end,updated_at=now()
  where id=p_line_id;

  update public.quote_version_line_items set final_unit_price=v_final,final_case_price=v_final*v_qty,is_overridden=v_requires,
    override_status=case when v_kind='none' then null when v_requires then 'approval_required' else 'within_threshold' end,
    override_reason=case when v_kind<>'none' then coalesce(nullif(trim(coalesce(p_reason,'')),''),'Packaging customer price adjustment') else null end,
    overridden_by=case when v_requires then p_actor_user_id else null end,overridden_at=case when v_requires then now() else null end,
    calculation_meta=coalesce(calculation_meta,'{}'::jsonb)||jsonb_build_object('source_quote_line_id',p_line_id,'base_price',v_base,'final_price',v_final,'discount_type',v_kind,'discount_value',coalesce(p_discount_value,0),
      'discount_amount',round(greatest(v_base-v_final,0),8),'discount_percent',v_pct,'approval_threshold_percent',v_limit,'approval_required',v_requires,'discount_reason',nullif(trim(coalesce(p_reason,'')),'')),
    catalog_price_snapshot=coalesce(catalog_price_snapshot,'{}'::jsonb)||jsonb_build_object('base_price',v_base,'final_price',v_final,'discount_percent',v_pct)
  where quote_version_id=v_version_id and id=v_mirror_id;

  update public.quote_versions set updated_at=now() where id=v_version_id and quote_id=p_quote_id;
  return query select p_line_id,v_final,v_pct,v_requires;
end;$$;
revoke all on function public.app_stark_adjust_packaging_quote_line_tx(uuid,uuid,uuid,uuid,text,numeric,text,uuid,numeric) from public,anon,authenticated;
grant execute on function public.app_stark_adjust_packaging_quote_line_tx(uuid,uuid,uuid,uuid,text,numeric,text,uuid,numeric) to service_role;

commit;
