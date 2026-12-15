-- Remove the approved object through the authenticated Storage API only after
-- explicit retention/rollback approval. This script never deletes an object.
do $$
begin
  if exists (select 1 from storage.objects where bucket_id = 'smc-s52-quote-reference') then
    raise exception 'Private SMC quote reference bucket is not empty; export and review retention before rollback.';
  end if;
end $$;

drop table if exists public.smc_s52_quote_reference;
delete from storage.buckets where id = 'smc-s52-quote-reference';
