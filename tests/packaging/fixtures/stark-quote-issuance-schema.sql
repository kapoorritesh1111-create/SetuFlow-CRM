create role anon; create role authenticated; create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
create table public.organizations (id uuid primary key);
create table public.organization_members (organization_id uuid,user_id uuid,is_active bool);
create table public.quotes (
id uuid primary key,organization_id uuid,lead_id uuid,status text,current_version_id uuid, sent_version_id uuid,accepted_version_id uuid,
approval_required bool, valid_until date, quote_number text, created_by uuid, created_at timestamptz,
currency text,display_currency text, pricing_basis text,destination_port text,market_id uuid,country_id uuid,freight_profile_id uuid,notes_customer text,industry_metadata jsonb,
version_no int,lifecycle_outcome text,last_customer_response_at timestamptz, archived_at timestamptz, archive_reason text, updated_at timestamptz, follow_up_at timestamptz);
create table public.quote_versions (
id uuid primary key, quote_id uuid,status text,valid_until date,version_no int, created_by uuid,created_at timestamptz,display_currency text, pricing_basis text, customer_message text,
internal_notes text,total_line_count int,sent_at timestamptz,sent_by uuid,approved_at timestamptz,approved_by uuid,updated_at timestamptz);
create table public.approval_requests (quote_version_id uuid, organization_id uuid,status text);
create table public.quote_version_line_items (id uuid primary key,quote_version_id uuid,final_unit_price numeric,moq numeric,calculation_meta jsonb,sort_order int,display_currency text,is_overridden bool);
create table public.quote_optional_charges(id uuid primary key,quote_id uuid,organization_id uuid,amount numeric,currency text);
create table public.quote_line_items (
id uuid primary key,quote_id uuid,created_at timestamptz,quantity numeric,unit_price numeric,currency text,input_snapshot_json jsonb,line_type text,calculation_version int,
product_id uuid,product_variant_id uuid,catalog_price_id uuid,catalog_price_amount numeric,catalog_price_currency text,is_price_overridden bool,
override_reason text,overridden_by uuid,overridden_at timestamptz,notes text);
create table public.contracts (
id uuid primary key default gen_random_uuid(),organization_id uuid,quote_id uuid,lead_id uuid,
status text,signed_at timestamptz,commercial_lock_state text,quote_currency text,approval_required bool,
approval_state text,approved_at timestamptz,sent_at timestamptz,accepted_at timestamptz,locked_at timestamptz,
accepted_quote_version_id uuid,commercial_handoff_at timestamptz,commercial_snapshot jsonb,execution_state text,
execution_blockers jsonb,execution_snapshot jsonb,commercial_snapshot_mode text,notes text,updated_at timestamptz);
create table public.contract_line_items (
id uuid primary key default gen_random_uuid(),organization_id uuid,contract_id uuid,product_id uuid,product_variant_id uuid,catalog_price_id uuid,catalog_price_amount numeric,catalog_price_currency text,
quantity numeric,unit_price numeric,currency text,is_price_overridden bool,override_reason text,overridden_by uuid,overridden_at timestamptz,notes text,
source_quote_line_item_id uuid,continuity_snapshot jsonb,continuity_source_mode text);
create table public.orders (id uuid primary key default gen_random_uuid(),organization_id uuid,legacy_contract_id uuid,lead_id uuid,source_quote_id uuid,source_quote_version_id uuid,
order_type text,current_stage text,status text,approval_state text,currency text,total_order_value numeric,metadata jsonb,created_by uuid,updated_by uuid,updated_at timestamptz);
create table public.pricing_engine_settings (organization_id uuid,require_approval_for_override bool);
create table public.audit_logs (organization_id uuid,actor_user_id uuid,action text,entity_type text,entity_id uuid,payload jsonb);
create table public.communications (
  organization_id uuid,lead_id uuid,quote_id uuid,related_entity text,related_id uuid,communication_type text,direction text,
  channel text,subject text,body text,summary text,draft_source text,status text,sent_at timestamptz,created_by uuid,
  provider_payload jsonb,metadata jsonb
);
create table public.quote_negotiation_events (
  quote_id uuid,quote_version_id uuid,event_type text,actor_type text,actor_user_id uuid,actor_name text,message text,payload jsonb
);
create table public.quote_lifecycle_events (
  organization_id uuid,quote_id uuid,lead_id uuid,event_type text,outcome text,actor_name text,actor_type text,message text,metadata jsonb
);

create table public.products(id uuid primary key,organization_id uuid,category_id uuid,name text,sku text,sku_code text,hsn_code text);
create table public.product_variants(id uuid primary key,product_id uuid,name text,sku_code text,hsn_code text);
create table public.product_categories(id uuid primary key,organization_id uuid,name text);
create table public.order_lines (
  id uuid primary key default gen_random_uuid(),organization_id uuid,order_id uuid,source_contract_line_item_id uuid,
  source_quote_version_line_item_id uuid,product_id uuid,product_variant_id uuid,product_category_id uuid,
  product_name_snapshot text,variant_name_snapshot text,category_snapshot text,sku_code text,hs_code text,
  hsn_code text,quoted_quantity numeric,ordered_quantity numeric,unit_of_measure text,unit_price numeric,
  currency text,line_total numeric,line_status text,change_type text,change_reason text,pricing_snapshot jsonb,product_snapshot jsonb,
  unique(order_id,source_contract_line_item_id)
);
