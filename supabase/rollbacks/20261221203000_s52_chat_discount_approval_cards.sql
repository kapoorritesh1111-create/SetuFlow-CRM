-- Disable SETU_CHAT_DISCOUNT_APPROVALS_ENABLED first. Never erase pilot history.
begin;
do $$
begin
  if exists (select 1 from public.stark_chat_discount_cards) then
    raise exception 'Retain used SETU Chat approval records; keep preview flag off.';
  end if;
end;
$$;
drop function public.app_s52_mark_stark_chat_discount_card_read(uuid,uuid,uuid);
drop function public.app_s52_decide_stark_chat_discount_card(uuid,uuid,uuid,text);
drop function public.app_s52_post_stark_chat_discount_card(uuid,uuid,uuid,uuid,text);
drop table public.stark_chat_discount_cards;
commit;
