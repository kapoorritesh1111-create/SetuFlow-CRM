begin;
-- Remove the creation endpoint. Keep transition protections for any already
-- persisted draft estimates; do not expose them to packaging order handoff.
drop function if exists public.app_s52_stark_create_proof_draft_tx(uuid,uuid,uuid,uuid,jsonb);
commit;
