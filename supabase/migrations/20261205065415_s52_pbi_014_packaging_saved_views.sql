begin;

-- S52-PBI-014. Store typed report controls only, never a URL, record IDs, query blobs,
-- user-entered titles or report contents. Apply separately after migration approval.
create table public.packaging_report_saved_views (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Shared rows belong only to the organization and outlive the account that created them.
  owner_user_id uuid references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  label_key text not null check (label_key in
    ('weekly_review','monthly_review','business_overview','inbound','pipeline','commercial','meetings','operations')),
  visibility text not null check (visibility in ('private','organization')),
  route text not null check (route in ('/dashboard','/dashboard/analytics','/reports','/mobile/owner')),
  period_key text not null check (period_key in (
    'today','yesterday','this_week','last_week','this_month','last_month','this_quarter','last_quarter',
    'this_year','last_year','ytd','fiscal_ytd','this_fiscal_year','last_fiscal_year',
    'rolling_7','rolling_14','rolling_28','rolling_30','rolling_60','rolling_90','all_time','custom')),
  comparison_key text not null check (comparison_key in ('none','previous','wow','mom','qoq','yoy','custom')),
  custom_start date,
  custom_end date,
  prior_start date,
  prior_end date,
  metric_key text check (metric_key in
    ('inquiriesStarted','opportunitiesCreated','quotesCreated','inboundQualified','salesWon','inboundSalesWon')),
  section_key text check (section_key in ('commercial','pipeline','operations','evidence')),
  evidence_key text check (evidence_key in ('inquiries','leads','quotes')),
  constraint packaging_saved_views_owner_scope check (
    (visibility = 'private' and owner_user_id is not null)
    or (visibility = 'organization' and owner_user_id is null)
  ),
  constraint packaging_saved_views_custom_dates check ((
    case when period_key = 'custom' then
      custom_start >= date '0001-01-01' and custom_end <= date '9999-12-31' and custom_start <= custom_end
    else custom_start is null and custom_end is null end
  ) is true),
  constraint packaging_saved_views_prior_dates check ((
    case when comparison_key = 'custom' then
      prior_start >= date '0001-01-01' and prior_end <= date '9999-12-31' and prior_start <= prior_end
    else prior_start is null and prior_end is null end
  ) is true),
  constraint packaging_saved_views_section_route check (section_key is null or route in ('/dashboard/analytics','/reports')),
  constraint packaging_saved_views_evidence_section check (evidence_key is null or section_key is not distinct from 'evidence')
);

create unique index packaging_saved_views_private_label
  on public.packaging_report_saved_views (organization_id, owner_user_id, label_key)
  where visibility = 'private';
create unique index packaging_saved_views_shared_label
  on public.packaging_report_saved_views (organization_id, label_key)
  where visibility = 'organization';

-- Non-exposed helper schema; SECURITY INVOKER deliberately keeps existing RLS
-- and account grants in force when resolving membership, role and entitlements.
create schema packaging_saved_view_internal;
revoke all on schema packaging_saved_view_internal from public;
grant usage on schema packaging_saved_view_internal to authenticated;
create function packaging_saved_view_internal.can_use_view(
  p_organization_id uuid, p_visibility text, p_section_key text
) returns boolean
language sql stable security invoker set search_path = ''
as $fn$
  select exists (
    select 1
    from public.organization_members m
    where m.organization_id = p_organization_id
      and m.user_id = (select auth.uid())
      and m.is_active is true
      and (
        (m.is_internal_support is true and p_visibility = 'private' and p_section_key is null)
        or exists (
          select 1
          from public.user_roles ur join public.roles r on r.id = ur.role_id
          where ur.organization_member_id = m.id
            and (r.organization_id is null or r.organization_id = p_organization_id)
            and lower(trim(r.name)) in ('owner','admin')
        )
      )
  )
  and exists (
    select 1 from public.client_entitlement_profiles e
    where e.organization_id = p_organization_id
      and (e.vertical_key = 'packaging' or e.trial_template_key = 'packaging_converter')
  )
  and exists (
    select 1 from public.org_module_grants g
    where g.organization_id = p_organization_id and g.module_key = 'analytics' and g.enabled is true
  )
  and exists (
    select 1 from public.org_module_grants g
    where g.organization_id = p_organization_id and g.module_key = 'full_crm' and g.enabled is true
  )
  and (
    p_section_key is distinct from 'operations' or exists (
      select 1 from public.org_module_grants g
      where g.organization_id = p_organization_id and g.module_key in ('orders_compliance','trade_show') and g.enabled is true
    )
  );
$fn$;
revoke all on function packaging_saved_view_internal.can_use_view(uuid,text,text) from public;
grant execute on function packaging_saved_view_internal.can_use_view(uuid,text,text) to authenticated;

alter table public.packaging_report_saved_views enable row level security;
alter table public.packaging_report_saved_views force row level security;
revoke all on public.packaging_report_saved_views from public, anon, authenticated, service_role;
grant select (id,organization_id,created_at,label_key,visibility,route,period_key,comparison_key,
  custom_start,custom_end,prior_start,prior_end,metric_key,section_key,evidence_key)
  on public.packaging_report_saved_views to authenticated;
grant insert (organization_id,owner_user_id,label_key,visibility,route,period_key,comparison_key,
  custom_start,custom_end,prior_start,prior_end,metric_key,section_key,evidence_key)
  on public.packaging_report_saved_views to authenticated;
grant delete on public.packaging_report_saved_views to authenticated;

-- No UPDATE grants or policy-based promotion of an existing private view.
-- Shared row management is a corporate capability, regardless of creator.
create policy packaging_saved_views_scope on public.packaging_report_saved_views
  for all to authenticated
  using (
    (visibility = 'organization' or owner_user_id = (select auth.uid()))
    and packaging_saved_view_internal.can_use_view(organization_id,visibility,section_key)
  )
  with check (
    ((visibility = 'private' and owner_user_id = (select auth.uid()))
      or (visibility = 'organization' and owner_user_id is null))
    and packaging_saved_view_internal.can_use_view(organization_id,visibility,section_key)
  );
commit;
