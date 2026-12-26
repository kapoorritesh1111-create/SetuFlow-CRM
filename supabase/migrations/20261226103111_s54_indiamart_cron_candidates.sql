-- Canonical scheduling eligibility, evaluated in the live database via POST RPC.
-- No credential or lead data is returned, and a paused integration stays paused.
create or replace function public.indiamart_cron_candidates()
returns table(id uuid, organization_id uuid, enabled boolean, configuration jsonb)
language sql
stable
security invoker
set search_path = ''
as $$
  select i.id, i.organization_id,
    (i.is_active is true and lower(btrim(coalesce(i.configuration->>'sync_enabled', ''))) = 'true'),
    jsonb_build_object(
      'cron_last_attempt_at', i.configuration->'cron_last_attempt_at',
      'last_successful_sync_at', i.configuration->'last_successful_sync_at'
    )
  from public.integrations i
  where i.provider = 'indiamart';
$$;
revoke all on function public.indiamart_cron_candidates() from public, anon, authenticated;
grant execute on function public.indiamart_cron_candidates() to service_role;
