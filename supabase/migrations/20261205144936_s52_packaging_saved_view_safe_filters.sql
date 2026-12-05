begin;

-- Retain safe aggregate filters without storing customer, employee, stage, or
-- product-record identifiers. Existing forced RLS is unchanged.
alter table public.packaging_report_saved_views
  add column provider_key text check (provider_key in ('interakt','indiamart','other','unknown')),
  add column report_status_key text check (report_status_key in (
    'inquiry:new','inquiry:open','inquiry:needs_info','inquiry:ready_to_qualify',
    'inquiry:qualified','inquiry:converted','inquiry:duplicate','inquiry:closed','inquiry:ignored',
    'quotation:draft','quotation:in_review','quotation:pending_approval','quotation:approved',
    'quotation:sent','quotation:negotiation','quotation:accepted','quotation:rejected',
    'quotation:expired','quotation:cancelled','quotation:superseded','quotation:archived'
  ));

grant select (provider_key,report_status_key) on public.packaging_report_saved_views to authenticated;
grant insert (provider_key,report_status_key) on public.packaging_report_saved_views to authenticated;
commit;
