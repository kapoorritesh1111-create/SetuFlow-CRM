begin;

-- The canonical server action validates the invitation and account before
-- using the administrative client. The privileged transaction is not a
-- browser-facing RPC.
revoke execute on function public.app_finalize_invitation_acceptance_tx(jsonb)
  from public, anon, authenticated;
grant execute on function public.app_finalize_invitation_acceptance_tx(jsonb)
  to service_role;

do $$
begin
  if has_function_privilege('anon', 'public.app_finalize_invitation_acceptance_tx(jsonb)', 'execute')
    or has_function_privilege('authenticated', 'public.app_finalize_invitation_acceptance_tx(jsonb)', 'execute')
    or not has_function_privilege('service_role', 'public.app_finalize_invitation_acceptance_tx(jsonb)', 'execute')
  then
    raise exception 'Invitation finalizer execute privileges failed the service-role boundary check';
  end if;
end
$$;

commit;
