begin;
do $$
begin
 if exists(select 1 from public.stark_packaging_item_codes) then
   raise exception 'Keep allocated item numbers so existing product identities cannot change.';
 end if;
end;
$$;
drop function if exists public.app_stark_allocate_packaging_item_codes(jsonb);
drop table if exists public.stark_packaging_item_codes;
commit;
