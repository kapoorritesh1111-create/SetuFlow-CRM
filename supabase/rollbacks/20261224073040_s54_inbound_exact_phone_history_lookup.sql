-- First revert app; only then drop derived lookup. No source data modified.
DROP FUNCTION public.stark_inbound_related_phone_rows(uuid,text);
DROP TRIGGER stark_inbound_history_phone_sync ON public.lead_intake_staging;
DROP FUNCTION setu_inbound_history_internal.sync_phone_map();
DROP FUNCTION setu_inbound_history_internal.normalize_phone(text,text);
DROP TABLE setu_inbound_history_internal.phone_map;
DROP SCHEMA setu_inbound_history_internal;
