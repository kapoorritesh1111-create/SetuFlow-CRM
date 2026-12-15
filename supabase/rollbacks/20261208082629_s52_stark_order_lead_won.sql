-- Stop automatic marking. Do not erase or overwrite accurate stage history,
-- manually recorded wins, or orders created while this rule was active.
drop trigger if exists trg_stark_record_order_lead_win on public.orders;
drop function if exists public.stark_order_lead_win_trigger();
drop function if exists public.stark_record_order_lead_win(uuid, boolean);
