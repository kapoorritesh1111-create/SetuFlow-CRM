-- Roll back application first (old list reads direct base tables).
DROP FUNCTION IF EXISTS public.crm_read_current_quote_version_page_v1(uuid,uuid[],uuid);
