drop function if exists public.record_stark_inbound_internal_action(uuid,uuid,uuid,text,text,text,boolean);
alter table public.lead_intake_staging
  drop column if exists action_review_reason,
  drop column if exists action_review_at;
-- Keep audit messages: rollback must not erase work or notes.
