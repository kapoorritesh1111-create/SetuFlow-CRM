begin;
-- Once any saved views exist, retain their data and use a reviewed forward fix.
lock table public.packaging_report_saved_views in access exclusive mode;
do $guard$
begin
  if exists (select 1 from public.packaging_report_saved_views limit 1) then
    raise exception 'Cannot roll back packaging saved views while saved data exists';
  end if;
end
$guard$;
drop table public.packaging_report_saved_views;
drop function packaging_saved_view_internal.can_use_view(uuid,text,text);
drop schema packaging_saved_view_internal;
commit;
