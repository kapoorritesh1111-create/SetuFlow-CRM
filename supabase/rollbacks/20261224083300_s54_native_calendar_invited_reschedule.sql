-- First disable SETU_WORKSPACE_MEET_RESCHEDULE_ENABLED and roll back the Next route.
-- Already-sent updates cannot be recalled. Do not rewind Calendar data/sequence.
-- Keep private sender binding and delivery receipts for audit.
begin;
do $guard$
begin
 if not exists (select 1 from pg_catalog.pg_proc
   where oid=pg_catalog.to_regprocedure('public.setu_workspace_calendar_owner_v3(uuid,uuid,uuid,text,jsonb)')
     and prosecdef and pg_catalog.md5(prosrc)='a4fe18e57cf74d477cf0dad6072f909f') then
   raise exception 'Unexpected native Calendar management baseline; review before applying';
 end if;
end
$guard$;
-- Owner-only native calendar management; serialize with existing room/guest RPCs.
create or replace function public.setu_workspace_calendar_owner_v3(ev uuid,org uuid,actor uuid,op text,data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.calendar_events%rowtype; aid uuid; email_value text; s timestamptz; en timestamptz; mins integer; ch text; attendee_count integer;
begin
 if ev is null or org is null or actor is null or jsonb_typeof(data)<>'object' or op not in ('edit','forward') then return null;end if;
 select * into e from public.calendar_events where id=ev and organization_id=org and owner_user_id=actor for update;
 if not found or e.mail_private is distinct from true or e.visibility<>'private' or e.status<>'confirmed' or e.meeting_provider<>'custom'
  or e.meeting_metadata->>'setu_meet_v3' is distinct from 'true' or e.meeting_url is distinct from ('/meet/event/'||ev::text)
  or e.recurrence_rule is not null or e.recurrence_series_id is not null or e.is_all_day or e.ends_at<=clock_timestamp()
  or not workspace_meet_private.mail_eligible(org,actor) or exists(select 1 from public.calendar_event_links where event_id=ev) then return null;end if;
 if exists(select 1 from workspace_meet_private.rooms where event_id=ev and phase='closed') then return jsonb_build_object('error','closed');end if;
 select count(*) into attendee_count from public.calendar_attendees where event_id=ev;
 if op='forward' then
   email_value=lower(trim(data->>'email'));
   if email_value is null or length(email_value)>254 or email_value !~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}$' then return jsonb_build_object('error','invalid');end if;
   if exists(select 1 from public.calendar_attendees where event_id=ev and lower(email)=email_value) then return jsonb_build_object('error','already_invited');end if;
   if attendee_count>=4 then return jsonb_build_object('error','capacity');end if;
   insert into public.calendar_attendees(event_id,organization_id,email,attendee_type) values(ev,org,email_value,'required') returning id into aid;
   return jsonb_build_object('attendeeId',aid);
 end if;
 -- An existing sent invitation has an immutable one-use proof. Rescheduling it
 -- requires a separate reissue workflow rather than silently invalidating it.
 if attendee_count>0 then return jsonb_build_object('error','invite_exists');end if;
 if e.starts_at<=clock_timestamp()+interval '15 minutes' or exists(select 1 from workspace_meet_private.attempts where event_id=ev) then return jsonb_build_object('error','started');end if;
 s=(data->>'startsAt')::timestamptz; en=(data->>'endsAt')::timestamptz;
 mins=(data->>'reminderMinutes')::int;
 if s is null or en is null or s<clock_timestamp()-interval '1 minute' or en<=s or en-s>interval '4 hours'
  or coalesce(length(trim(data->>'title')),0) not between 1 and 128 or length(coalesce(data->>'description',''))>2000
  or length(coalesce(data->>'location',''))>256 or coalesce(data->>'showAs','') not in ('busy','free','tentative','out_of_office','working_elsewhere')
  or not exists(select 1 from pg_catalog.pg_timezone_names where name=data->>'timezone')
  or mins is null or mins not between 0 and 10080 or jsonb_typeof(data->'reminderChannels')<>'array'
  or jsonb_array_length(data->'reminderChannels') not between 1 and 2
  or exists(select 1 from jsonb_array_elements_text(data->'reminderChannels') c where c not in ('in_app','email')) then return jsonb_build_object('error','invalid');end if;
 update public.calendar_events set title=trim(data->>'title'),starts_at=s,ends_at=en,timezone=data->>'timezone',description=nullif(data->>'description',''),location=nullif(data->>'location',''),show_as=data->>'showAs',ics_sequence=ics_sequence+1,updated_at=clock_timestamp() where id=ev;
 delete from public.calendar_reminders where event_id=ev and organization_id=org;
 for ch in select distinct value from jsonb_array_elements_text(data->'reminderChannels') loop
  insert into public.calendar_reminders(organization_id,event_id,channel,minutes_before) values(org,ev,ch,mins);
 end loop;
 return jsonb_build_object('edited',true);
exception when invalid_text_representation or check_violation or not_null_violation or datetime_field_overflow then return jsonb_build_object('error','invalid');
end $$;
revoke all on function public.setu_workspace_calendar_owner_v3(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.setu_workspace_calendar_owner_v3(uuid,uuid,uuid,text,jsonb) to service_role;
commit;
