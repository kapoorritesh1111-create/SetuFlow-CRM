-- Roll back the app first. The generic pricing RPC and its grants are unchanged.
-- Saved prices and commercial approval history remain untouched.
begin;
drop function if exists public.app_stark_adjust_packaging_quote_line_tx(uuid,uuid,uuid,uuid,text,numeric,text,uuid,numeric);
commit;
