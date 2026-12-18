-- Stark proof and mock-up estimates are draft-only until a buyer delivery flow
-- exists which does not run the packaging quotation -> production order handoff.
begin;

create function public.app_s52_stark_create_proof_draft_tx(
  p_organization_id uuid, p_lead_id uuid, p_actor uuid, p_request_id uuid, p_payload jsonb
) returns uuid
language plpgsql security invoker set search_path = pg_catalog, public
as $$
declare
  v_lead public.leads%rowtype;
  v_quote uuid;
  v_version uuid;
  v_line uuid;
  v_existing_hash text;
  v_request_key text := 'stark-proof-estimate:' || p_request_id::text;
  v_hash text := encode(sha256(convert_to(p_payload::text,'UTF8')), 'hex');
  v_row jsonb;
  v_snapshot jsonb;
  v_prices jsonb;
  v_rows jsonb := p_payload->'rows';
  v_job text := btrim(p_payload->>'name');
  v_qty integer;
  v_rate numeric;
  v_gst_pct numeric;
  v_gst numeric;
  v_product text;
  v_unit text;
  v_details text;
  v_options integer := (p_payload->>'designOptions')::integer;
  v_samples integer := (p_payload->>'samplesPerOption')::integer;
  v_days integer := (p_payload->>'validityDays')::integer;
  v_valid_until date;
  v_terms text;
  v_count integer := 0;
begin
  if p_organization_id is distinct from 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid or p_request_id is null
    or not exists (
      select 1 from public.organization_members m
      left join public.user_roles ur on ur.organization_member_id=m.id
      left join public.roles r on r.id=ur.role_id
      where m.organization_id=p_organization_id and m.user_id=p_actor and m.is_active=true
        and m.is_internal_support is not true
        and replace(replace(lower(r.name),' ','_'),'-','_') in ('owner','admin','manager','sales','field_sales')
    )
  then raise exception 'Stark sales or owner role required.' using errcode='42501'; end if;

  select * into v_lead from public.leads d where d.id=p_lead_id and d.organization_id=p_organization_id for update;
  if not found or lower(coalesce(v_lead.lead_type::text,''))='supplier'
      or nullif(btrim(v_lead.company_name),'') is null
      or lower(coalesce(v_lead.notes,'')) like '%disqualified%'
  then raise exception 'Choose an active Stark customer lead.' using errcode='42501'; end if;

  if jsonb_typeof(v_rows) is distinct from 'array'
    or octet_length(p_payload::text)>24000
    or coalesce(length(v_job),0) not between 1 and 120
    or coalesce(v_options,0) not between 1 and 100000
    or coalesce(v_samples,0) not between 1 and 100000
    or v_options::bigint*v_samples>100000
    or coalesce(v_days,0) not between 1 and 365
    or coalesce(length(btrim(p_payload->>'paymentTerms')),0) not between 1 and 160
    or coalesce(length(btrim(p_payload->>'leadTime')),0) not between 1 and 120
    or coalesce(length(btrim(p_payload->>'dispatch')),0) not between 1 and 140
    or coalesce(length(btrim(p_payload->>'poTerms')),0)>150
  then raise exception 'Invalid estimate or commercial terms.' using errcode='22023'; end if;

  if jsonb_array_length(v_rows) not between 1 and 30 then
    raise exception 'An estimate must have between 1 and 30 billable lines.' using errcode='22023';
  end if;

  select q.id, q.industry_metadata->>'proof_request_hash' into v_quote, v_existing_hash
    from public.quotes q where q.organization_id=p_organization_id and q.lead_id=p_lead_id
      and q.created_by=p_actor and q.quote_creation_request_key=v_request_key
      and q.industry_metadata->>'estimate_kind'='stark_proof_estimate';
  if found then
    if v_existing_hash is distinct from v_hash then raise exception 'Draft already saved. Reopen the existing estimate.' using errcode='40001'; end if;
    return v_quote;
  end if;

  v_valid_until := (statement_timestamp() at time zone 'Asia/Kolkata')::date + v_days;
  v_terms := concat_ws(E'\n',
    'Payment terms: ' || btrim(p_payload->>'paymentTerms'),
    'Lead time: ' || btrim(p_payload->>'leadTime'),
    'Dispatch: ' || btrim(p_payload->>'dispatch'),
    case when nullif(btrim(p_payload->>'poTerms'),'') is not null then 'PO / special notes: ' || btrim(p_payload->>'poTerms') end
  );

  insert into public.quotes (
    organization_id,lead_id,created_by,status,currency,display_currency,pricing_basis,source_type,
    quote_creation_request_key,valid_until,approval_required,notes,industry_metadata
  ) values (
    p_organization_id,p_lead_id,p_actor,'draft','INR','INR','ex_factory','lead',
    v_request_key,v_valid_until,false,'Proofing & Mock-up Estimate: '||v_job,
    jsonb_build_object('estimate_kind','stark_proof_estimate','estimate_job',v_job,
      'estimate_design_options',v_options,'estimate_samples_per_option',v_samples,'proof_request_hash',v_hash)
  ) returning id into v_quote;
  insert into public.quote_versions (
    quote_id,version_no,status,pricing_basis,display_currency,created_by,valid_until,
    internal_notes,customer_message,total_line_count
  ) values (
    v_quote,1,'draft','ex_factory','INR',p_actor,v_valid_until,'Proofing estimate draft; not a production quotation.',
    v_terms,0
  ) returning id into v_version;

  for v_row in select value from jsonb_array_elements(v_rows) loop
    v_product:= btrim(v_row->>'product');
    v_unit:=v_row->>'unit';
    v_qty:=(v_row->>'quantity')::integer;
    v_rate:=(v_row->>'ratePaise')::numeric/100;
    v_gst_pct:=(v_row->>'gstBasisPoints')::numeric/100;
    v_details:=coalesce(btrim(v_row->>'detail'),'');
    if coalesce(v_row->>'kind','') not in ('artwork','proof_a4','proof_a3','proof_a2','mockup','emboss','foil','spot_uv','finishing','courier')
      or coalesce(length(v_product),0) not between 1 and 55 or length(v_details)>110
      or coalesce(v_unit,'') not in ('job','sheet','pc','block','shipment')
      or coalesce(v_qty,0) not between 1 and 100000 or coalesce(v_rate,0) not between 0.01 and 1000000
      or v_rate<>round(v_rate,2) or coalesce(v_gst_pct,-1) not between 0 and 100 or v_gst_pct<>round(v_gst_pct,2)
    then raise exception 'Invalid proofing service quantity, rate, unit or GST.' using errcode='22023'; end if;
    v_gst:=round(v_qty*v_rate*v_gst_pct/100,2);
    v_snapshot:=jsonb_build_object(
      'source','manual_packaging_price','kind','stark_proof_estimate','service_key',v_row->>'kind',
      'product_name',v_product,'service_unit',v_unit,'service_details',v_details,
      'manual_unit_price',v_rate,'quantity',v_qty,'currency','INR'
    );
    v_prices:=jsonb_build_object('source','manual_custom_price','unit_price',v_rate,'currency','INR',
      'selling_price',jsonb_build_object('gst_pct',v_gst_pct,'gst',v_gst));
    insert into public.quote_line_items (
      quote_id,line_type,input_snapshot_json,pricing_breakdown_json,quantity,unit_price,currency,
      catalog_price_amount,catalog_price_currency,notes,is_price_overridden
    ) values (
      v_quote,'packaging',v_snapshot,v_prices,v_qty,v_rate,'INR',v_rate,'INR',
      concat_ws(' · ',v_product,nullif(v_details,'')),false
    ) returning id into v_line;
    insert into public.quote_version_line_items (
      quote_version_id,line_type,sku_code,product_name,category_type,pack_label,basis_applied,
      pricing_mode,moq,final_unit_price,final_case_price,display_currency,is_overridden,line_notes,
      sort_order,calculation_meta,catalog_price_snapshot
    ) values (
      v_version,'packaging','PROOF-' || upper(substr(v_line::text,1,8)),v_product,'Proofing services',v_unit,
      'manual','unit',v_qty,v_rate,v_qty*v_rate,'INR',false,nullif(v_details,''),v_count,
      jsonb_build_object('source','manual_packaging_price','kind','stark_proof_estimate','source_quote_line_id',v_line,
        'input_snapshot',v_snapshot,'gst_pct',v_gst_pct,'gst',v_gst),
      jsonb_build_object('base_price',v_rate,'currency','INR')
    );
    v_count:=v_count+1;
  end loop;
  update public.quote_versions set total_line_count=v_count where id=v_version and quote_id=v_quote;
  update public.quotes set current_version_id=v_version where id=v_quote and organization_id=p_organization_id;
  insert into public.lead_activities (organization_id,lead_id,actor_user_id,kind,message)
    values (p_organization_id,p_lead_id,p_actor,'quote_created','Proofing & Mock-up Estimate draft saved. Nothing sent.');
  insert into public.audit_logs (organization_id,actor_user_id,entity_type,entity_id,action,payload)
    values (p_organization_id,p_actor,'quote',v_quote,'quote_created',jsonb_build_object('source','stark_proof_estimate','line_count',v_count));
  return v_quote;
end; $$;
revoke all on function public.app_s52_stark_create_proof_draft_tx(uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.app_s52_stark_create_proof_draft_tx(uuid,uuid,uuid,uuid,jsonb) to service_role;

-- Apply before the transition or artifact is committed. A draft PDF is not a
-- secure customer package; acceptance of an ordinary package creates an order.
create function public.app_s52_stark_guard_proof_draft() returns trigger
language plpgsql security invoker set search_path=pg_catalog,public
as $$
begin
  if tg_table_name='stark_quote_issuances' then
    if exists (
      select 1 from public.quotes q where q.id=new.quote_id and q.organization_id=new.organization_id
        and q.industry_metadata->>'estimate_kind'='stark_proof_estimate'
    ) then raise exception 'Proof estimates are draft-only; customer packages are not enabled.' using errcode='42501'; end if;
  elsif tg_table_name='quotes' then
    if new.organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid and
       (old.industry_metadata->>'estimate_kind'='stark_proof_estimate' or
        new.industry_metadata->>'estimate_kind'='stark_proof_estimate') and
       (new.industry_metadata->>'estimate_kind' is distinct from 'stark_proof_estimate'
        or lower(new.status::text) in ('sent','accepted','converted') or new.sent_version_id is not null
        or new.accepted_version_id is not null)
    then raise exception 'Proof estimates are draft-only; production-order handoff is disabled.' using errcode='42501'; end if;
  end if;
  return new;
end; $$;
revoke all on function public.app_s52_stark_guard_proof_draft() from public,anon,authenticated,service_role;
create trigger stark_proof_estimate_issuance_guard before insert on public.stark_quote_issuances
  for each row execute function public.app_s52_stark_guard_proof_draft();
create trigger stark_proof_estimate_transition_guard before update on public.quotes
  for each row execute function public.app_s52_stark_guard_proof_draft();
commit;
