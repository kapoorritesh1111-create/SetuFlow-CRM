begin;
-- Disable production/preview use without data loss by setting pilot_config.enabled=false.
-- This destructive rollback is intentionally limited to an unused installation.
do $$ begin
 if exists(select 1 from setu_guru_learning_private.knowledge) then
   raise exception 'Retain Guru knowledge history; disable the pilot instead.';
 end if;
end $$;
drop function public.app_s52_guru_pilot_summary(uuid);
drop function public.app_s52_guru_pilot_answer(uuid,text,text);
drop function public.app_s52_guru_pilot_retire(uuid,uuid);
drop function public.app_s52_guru_pilot_publish(uuid,text,text,text,uuid,uuid);
drop function public.app_s52_guru_pilot_access(uuid);
drop table setu_guru_learning_private.daily_signals;
drop table setu_guru_learning_private.knowledge;
drop function setu_guru_learning_private.question_lexemes(text);
drop table setu_guru_learning_private.pilot_config;
drop schema setu_guru_learning_private;
commit;
