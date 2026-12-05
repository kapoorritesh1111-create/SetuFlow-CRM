begin;
do $$
begin
  if exists (select 1 from public.packaging_report_saved_views where provider_key is not null or report_status_key is not null) then
    raise exception 'Cannot roll back packaging saved-view filters while filtered saves exist';
  end if;
end $$;
alter table public.packaging_report_saved_views drop column provider_key, drop column report_status_key;
commit;
