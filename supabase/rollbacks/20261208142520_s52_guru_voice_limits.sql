begin;
-- Removes only voice-attempt throttling metadata; no audio or transcript is stored here.
drop function if exists public.reserve_stark_guru_voice_attempt(uuid,uuid,text);
drop table if exists public.stark_guru_voice_attempts;
notify pgrst, 'reload schema';
commit;
