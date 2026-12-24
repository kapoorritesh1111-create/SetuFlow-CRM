-- Additive, fail-closed native Meet invitation rescheduling.
-- A legacy event with no verified original sender will not be changed.
begin;
do $guard$
begin
 if not exists (select 1 from pg_catalog.pg_proc
   where oid=pg_catalog.to_regprocedure('public.setu_workspace_calendar_owner_v3(uuid,uuid,uuid,text,jsonb)')
     and prosecdef and pg_catalog.md5(prosrc)='8b5759d7525371359303e96744913f6a') then
   raise exception 'Unexpected native Calendar management baseline; review before applying';
 end if;
end
$guard$;
create table if not exists workspace_meet_private.calendar_invite_sender (
 event_id uuid primary key references public.calendar_events(id) on delete cascade,
 address text not null check(length(address) <= 254)
);
create table if not exists workspace_meet_private.calendar_update_receipts (
 event_id uuid not null references public.calendar_events(id) on delete cascade,
 sequence integer not null check(sequence>0),
 status text not null default 'pending' check(status in ('pending','accepted','partial','not_sent','not_confirmed')),
 intended integer not null check(intended between 1 and 4),
 accepted integer not null default 0 check(accepted between 0 and intended),
 reserved_at timestamptz not null default clock_timestamp(),
 finalized_at timestamptz,
 primary key(event_id,sequence)
);
alter table workspace_meet_private.calendar_invite_sender enable row level security;
alter table workspace_meet_private.calendar_update_receipts enable row level security;
revoke all on workspace_meet_private.calendar_invite_sender,workspace_meet_private.calendar_update_receipts from public,anon,authenticated,service_role;

-- Owner-only native calendar management; serialize with existing room/guest RPCs.
create or replace function public.setu_workspace_calendar_owner_v3(ev uuid,org uuid,actor uuid,op text,data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.calendar_events%rowtype; aid uuid; email_value text; s timestamptz; en timestamptz; mins integer; ch text; attendee_count integer;
 sender text; sender_address text; seq integer; stamp timestamptz; receipt workspace_meet_private.calendar_update_receipts%rowtype;
 state_value text; accepted_count integer;
begin
 if ev is null or org is null or actor is null or jsonb_typeof(data) is distinct from 'object' or op not in ('edit','forward','bind_invite_sender','reschedule','finish_reschedule') then return null;end if;
 select * into e from public.calendar_events where id=ev and organization_id=org and owner_user_id=actor for update;
 if not found or e.mail_private is distinct from true or e.visibility<>'private' or e.status<>'confirmed' or e.meeting_provider<>'custom'
  or e.meeting_metadata->>'setu_meet_v3' is distinct from 'true' or e.meeting_url is distinct from ('/meet/event/'||ev::text)
  or e.recurrence_rule is not null or e.recurrence_series_id is not null or e.is_all_day or e.ends_at<=clock_timestamp()
  or not workspace_meet_private.mail_eligible(org,actor) or exists(select 1 from public.calendar_event_links where event_id=ev) then return null;end if;
 if exists(select 1 from workspace_meet_private.rooms where event_id=ev and phase='closed') then return jsonb_build_object('error','closed');end if;
 if op='finish_reschedule' then
   seq=(data->>'sequence')::int; accepted_count=(data->>'accepted')::int; state_value=data->>'status';
   if seq is null or accepted_count is null or state_value is null then return null;end if;
   update workspace_meet_private.calendar_update_receipts set status=state_value,accepted=accepted_count,finalized_at=clock_timestamp()
   where event_id=ev and sequence=seq and status='pending' and
     ((state_value='accepted' and accepted_count=intended) or (state_value='partial' and accepted_count between 1 and intended-1)
       or (state_value in ('not_sent','not_confirmed') and accepted_count=0));
   return to_jsonb(found);
 end if;
 select count(*) into attendee_count from public.calendar_attendees where event_id=ev and organization_id=org;
 select address into sender_address from workspace_meet_private.calendar_invite_sender where event_id=ev;
 if op in ('bind_invite_sender','reschedule') then
   sender=lower(trim(data->>'sender'));
   if sender is null or length(sender)>254 or sender !~ '^[A-Za-z0-9._%+-]+@(setuflowcrm[.]com|setugroups[.]com)$' then return null;end if;
   if not exists(select 1 from public.mail_mailbox_access a join public.mail_mailboxes m
     on m.id=a.mailbox_id and m.organization_id=a.organization_id where a.organization_id=org and a.user_id=actor
     and a.can_send and m.status='active' and lower(m.address)=sender)
   then return jsonb_build_object('error','unverified_sender');end if;
 end if;
 if op='bind_invite_sender' then
   if sender_address is null and attendee_count=0 then
     insert into workspace_meet_private.calendar_invite_sender(event_id,address) values (ev,sender);
     return jsonb_build_object('bound',true);
   end if;
   -- A binding is never reconstructed from a currently selected mailbox after an invite already exists.
   return jsonb_build_object('bound',sender_address is not distinct from sender,'legacy',sender_address is null);
 end if;
 select * into receipt from workspace_meet_private.calendar_update_receipts where event_id=ev and sequence=e.ics_sequence;
 if receipt.status='pending' and receipt.reserved_at>clock_timestamp()-interval '2 minutes' then
   return jsonb_build_object('error','delivery_in_progress');end if;

 if op='forward' then
   email_value=lower(trim(data->>'email'));
   if email_value is null or length(email_value)>254 or email_value !~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}$' then return jsonb_build_object('error','invalid');end if;
   if exists(select 1 from public.calendar_attendees where event_id=ev and lower(email)=email_value) then return jsonb_build_object('error','already_invited');end if;
   if attendee_count>=4 then return jsonb_build_object('error','capacity');end if;
   insert into public.calendar_attendees(event_id,organization_id,email,attendee_type) values(ev,org,email_value,'required') returning id into aid;
   return jsonb_build_object('attendeeId',aid);
 end if;
 if op='edit' and attendee_count>0 then return jsonb_build_object('error','invite_exists');end if;
 if op='reschedule' and (attendee_count<1 or attendee_count>4 or sender_address is null or sender_address is distinct from sender)
 then return jsonb_build_object('error','unverified_sender');end if;
 if e.starts_at<=clock_timestamp()+interval '15 minutes' or exists(select 1 from workspace_meet_private.attempts where event_id=ev)
   or exists(select 1 from workspace_meet_private.guests where event_id=ev and (phase<>'invited' or session_hash is not null)) then return jsonb_build_object('error','started');end if;
 s=(data->>'startsAt')::timestamptz; en=(data->>'endsAt')::timestamptz;
 mins=(data->>'reminderMinutes')::int;
 if s is null or en is null or s<clock_timestamp()-interval '1 minute' or en<=s or en-s>interval '4 hours'
  or (op='reschedule' and s<=clock_timestamp()+interval '15 minutes')
  or coalesce(length(trim(data->>'title')),0) not between 1 and 128 or length(coalesce(data->>'description',''))>2000
  or length(coalesce(data->>'location',''))>256 or coalesce(data->>'showAs','') not in ('busy','free','tentative','out_of_office','working_elsewhere')
  or not exists(select 1 from pg_catalog.pg_timezone_names where name=data->>'timezone')
  or mins is null or mins not between 0 and 10080 or jsonb_typeof(data->'reminderChannels')<>'array'
  or jsonb_array_length(data->'reminderChannels') not between 1 and 2
  or exists(select 1 from jsonb_array_elements_text(data->'reminderChannels') c where c not in ('in_app','email')) then return jsonb_build_object('error','invalid');end if;
 if op='reschedule' then
   if exists(select 1 from public.calendar_attendees a where a.event_id=ev and a.organization_id=org and
     (a.last_invitation_method is distinct from 'REQUEST' or a.last_invited_sequence is null or a.last_invited_sequence>e.ics_sequence or
       not exists(select 1 from workspace_meet_private.guests g where g.event_id=ev and g.attendee_id=a.id and g.phase='invited')))
   then return jsonb_build_object('error','unconfirmed_attendees');end if;
   -- The expected audience is bound under the event lock, including required/optional roles.
   if data->'audience' is distinct from (select jsonb_agg(jsonb_build_array(a.email,a.attendee_type) order by a.id)
       from public.calendar_attendees a where a.event_id=ev and a.organization_id=org)
   then return jsonb_build_object('error','stale');end if;
   if e.starts_at=s and e.ends_at=en and e.timezone=data->>'timezone' and e.title=trim(data->>'title')
    and e.description is not distinct from nullif(data->>'description','') and e.location is not distinct from nullif(data->>'location','')
    and e.show_as=data->>'showAs'
    and (select coalesce(jsonb_agg(jsonb_build_array(r.channel,r.minutes_before) order by r.channel),'[]'::jsonb)
         from public.calendar_reminders r where r.event_id=ev and r.organization_id=org)
        =(select jsonb_agg(jsonb_build_array(c,mins) order by c) from (select distinct value as c from jsonb_array_elements_text(data->'reminderChannels')) channels)
   then return jsonb_build_object('unchanged',true,'status',case when receipt.status='pending' then 'not_confirmed' else coalesce(receipt.status,'not_needed') end,
      'sent',coalesce(receipt.accepted,0),'total',coalesce(receipt.intended,0));end if;
   if (data->>'expectedSequence')::int is distinct from e.ics_sequence then return jsonb_build_object('error','stale');end if;
 end if;
 stamp=clock_timestamp();
 update public.calendar_events set title=trim(data->>'title'),starts_at=s,ends_at=en,timezone=data->>'timezone',description=nullif(data->>'description',''),location=nullif(data->>'location',''),show_as=data->>'showAs',ics_sequence=ics_sequence+1,updated_at=stamp where id=ev and organization_id=org returning ics_sequence into seq;
 delete from public.calendar_reminders where event_id=ev and organization_id=org;
 for ch in select distinct value from jsonb_array_elements_text(data->'reminderChannels') loop
  insert into public.calendar_reminders(organization_id,event_id,channel,minutes_before) values(org,ev,ch,mins);
 end loop;
 if op='reschedule' then
   insert into workspace_meet_private.calendar_update_receipts(event_id,sequence,intended) values(ev,seq,attendee_count);
   return jsonb_build_object('edited',true,'sequence',seq,'total',attendee_count);
 end if;
 return jsonb_build_object('edited',true);
exception when invalid_text_representation or check_violation or not_null_violation or datetime_field_overflow then return jsonb_build_object('error','invalid');
end $$;
revoke all on function public.setu_workspace_calendar_owner_v3(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.setu_workspace_calendar_owner_v3(uuid,uuid,uuid,text,jsonb) to service_role;
commit;
