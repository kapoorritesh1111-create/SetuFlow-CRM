begin;

-- Break glass only, after explicit approval. This restores the pre-change
-- grants, including inherited anonymous execution through PUBLIC.
-- There was no direct EXECUTE grant to anon.
grant execute on function public.app_finalize_invitation_acceptance_tx(jsonb)
  to public, authenticated;

commit;
