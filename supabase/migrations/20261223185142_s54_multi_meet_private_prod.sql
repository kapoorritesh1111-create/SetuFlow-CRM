-- Additive production architecture candidate, not an applied migration.
-- Independent from the singleton rehearsal. No audio or video persisted.
begin;
create schema if not exists workspace_meet_private;
revoke all on schema workspace_meet_private from public,anon,authenticated;
create table workspace_meet_private.rooms (
 event_id uuid primary key references public.calendar_events(id) on delete cascade,
 organization_id uuid not null, owner_id uuid not null, owner_name text not null default 'Organizer' check(length(owner_name) between 1 and 64),
 revision integer not null default 1 check(revision>0),
 phase text not null default 'open' check(phase in ('open','closed')),
 created_at timestamptz not null default now(),
 unique(event_id,organization_id)
);
create table workspace_meet_private.guests (
 event_id uuid not null references workspace_meet_private.rooms(event_id) on delete cascade,
 guest_id uuid not null default gen_random_uuid(), attendee_id uuid not null,
 invite_hash text not null unique check(invite_hash~'^[a-f0-9]{64}$'),
 session_hash text unique check(session_hash~'^[a-f0-9]{64}$'),
 phase text not null default 'invited' check(phase in ('invited','waiting','admitted','revoked')),
 display_name text check(length(display_name) between 1 and 64),
 primary key(event_id,guest_id), unique(event_id,attendee_id)
);
create table workspace_meet_private.attempts (
 event_id uuid not null references workspace_meet_private.rooms(event_id) on delete cascade,
 attempt_id uuid not null, room_revision integer not null,
 phase text not null default 'reserved' check(phase in ('reserved','submitting','capturing','stopping','stopped','saved','failed')),
 room_name text, room_sid text, provider_dispatch_id text, worker_run uuid,
 started_at timestamptz not null default now(), capture_ends_at timestamptz not null, worker_ready boolean not null default false, stopped_at timestamptz, stop_revision bigint,
 revision bigint not null default 1,
 digest text check(digest~'^[a-f0-9]{64}$'), drive_id uuid,
 primary key(event_id,attempt_id), unique(room_name),unique(room_sid),unique(worker_run)
);
create unique index multi_meet_one_active_capture on workspace_meet_private.attempts(event_id) where phase in ('reserved','submitting','capturing','stopping','stopped');
create table workspace_meet_private.speakers (
 event_id uuid not null, attempt_id uuid not null, participant_id uuid not null,
 notice_version text not null check(notice_version='transcription-notice-v1'),
 ack_at timestamptz not null default now(),
 primary key(event_id,attempt_id,participant_id),
 foreign key(event_id,attempt_id) references workspace_meet_private.attempts(event_id,attempt_id) on delete cascade
);
create table workspace_meet_private.capture_inputs (
 event_id uuid not null,attempt_id uuid not null,participant_id uuid not null,
 call_sid text not null,connection_epoch uuid not null,publication_name text not null,
 lease_expires timestamptz not null,private_sid text,track_sid text,bound_at timestamptz,
 primary key(event_id,attempt_id,participant_id),
 unique(event_id,attempt_id,publication_name),
 foreign key(event_id,attempt_id,participant_id) references workspace_meet_private.speakers(event_id,attempt_id,participant_id) on delete cascade
);
alter table workspace_meet_private.capture_inputs enable row level security;
alter table workspace_meet_private.rooms enable row level security;
alter table workspace_meet_private.guests enable row level security;
alter table workspace_meet_private.attempts enable row level security;
alter table workspace_meet_private.speakers enable row level security;
revoke all on all tables in schema workspace_meet_private from public,anon,authenticated,service_role;

create function workspace_meet_private.mail_eligible(org uuid,actor uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.organization_members m where m.organization_id=org and m.user_id=actor and m.is_active)
 and exists(select 1 from public.organization_member_product_access m where m.organization_id=org and m.user_id=actor and m.mail_enabled)
 and exists(select 1 from public.org_module_grants m where m.organization_id=org and m.module_key='setu_mail' and m.enabled)
 and exists(select 1 from public.mail_mailbox_access a join public.mail_mailboxes b on b.id=a.mailbox_id and b.organization_id=a.organization_id
  where a.organization_id=org and a.user_id=actor and a.can_read and b.status='active');
$$;
revoke all on function workspace_meet_private.mail_eligible(uuid,uuid) from public,anon,authenticated,service_role;
-- Caller must be verified by service boundary, never trust client supplied actor.
-- All writes lock exact event room, therefore admission limits and transitions
-- are atomic even for concurrent guests. Host counts as one of five participants.
create function public.setu_workspace_meet_host_v3(ev uuid,org uuid,actor uuid,op text,data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.calendar_events%rowtype;r workspace_meet_private.rooms%rowtype;
 g workspace_meet_private.guests%rowtype;a workspace_meet_private.attempts%rowtype;
 aid uuid;gid uuid;attendee uuid;ans jsonb;
begin
 if ev is null or org is null or actor is null or jsonb_typeof(data)<>'object' then return null;end if;
 select * into e from public.calendar_events where id=ev and organization_id=org and owner_user_id=actor for update;
 if not found or e.mail_private is distinct from true or e.status<>'confirmed' or e.meeting_provider<>'custom' or e.meeting_metadata->>'setu_meet_v3' is distinct from 'true'
   or e.is_all_day or e.ends_at<=clock_timestamp() or e.ends_at-e.starts_at>interval '24 hours'
   or not workspace_meet_private.mail_eligible(org,actor) then return null;end if;
 if op='open' then
   insert into workspace_meet_private.rooms(event_id,organization_id,owner_id,owner_name) values(ev,org,actor,coalesce(nullif(left(data->>'name',64),''),'Organizer')) on conflict do nothing;
 end if;
 select * into r from workspace_meet_private.rooms where event_id=ev and organization_id=org and owner_id=actor for update;
 if not found then return null; end if;
 if op='open' or op='status' then
  select coalesce(jsonb_agg(jsonb_build_object('guestId', guest_id,'name',display_name,'phase',phase) order by guest_id),'[]') into ans
    from workspace_meet_private.guests where event_id=ev;
  return jsonb_build_object('eventId',ev,'organizationId',org,'revision',r.revision,'phase',r.phase,'guestLimit',4,'guests',ans,'opensAt',floor(extract(epoch from (e.starts_at-interval '15 minutes'))*1000)::bigint,'endsAt',floor(extract(epoch from e.ends_at)*1000)::bigint,'ownerId',actor,'ownerName',r.owner_name);
 end if;
 if r.phase<>'open' then return null; end if;
 if op='invite' then
   attendee=(data->>'attendeeId')::uuid;
   if not exists(select 1 from public.calendar_attendees where id=attendee and event_id=ev and organization_id=org and email is not null) or data->>'inviteHash'!~'^[a-f0-9]{64}$' then return null;end if;
   if (select count(*) from workspace_meet_private.guests where event_id=ev and phase<>'revoked')>=4 then return null;end if;
   insert into workspace_meet_private.guests(event_id,attendee_id,invite_hash) values(ev,attendee,data->>'inviteHash') on conflict do nothing returning * into g;
   if not found then return null;end if;
   return jsonb_build_object('guestId',g.guest_id);
 elsif op in ('admit','revoke') then
   gid=(data->>'guestId')::uuid;
   if clock_timestamp()<e.starts_at-interval '15 minutes' then return null;end if;
   if op='admit' then
    update workspace_meet_private.guests set phase='admitted' where event_id=ev and guest_id=gid and phase='waiting';
   else
    update workspace_meet_private.guests set phase='revoked',session_hash=null where event_id=ev and guest_id=gid and phase in ('invited','waiting','admitted');
    if found then update workspace_meet_private.attempts set revision=revision+1 where event_id=ev and phase='capturing';return 'true'::jsonb;end if;
   end if;
   return to_jsonb(found);
 elsif op='close' then
   -- Request stop durably, never silently drop a running transcript.
   update workspace_meet_private.attempts set phase='stopping',revision=revision+1,stop_revision=revision+1 where event_id=ev and phase='capturing';
   update workspace_meet_private.attempts set phase='failed' where event_id=ev and phase in ('reserved','submitting');
   update workspace_meet_private.rooms set phase='closed' where event_id=ev;
   update workspace_meet_private.guests set session_hash=null where event_id=ev;
   return 'true'::jsonb;
 elsif op='start' then
   if clock_timestamp()<e.starts_at-interval '15 minutes' then return null;end if;
   aid=(data->>'attemptId')::uuid;
   insert into workspace_meet_private.attempts(event_id,attempt_id,room_revision,capture_ends_at) values(ev,aid,r.revision,least(e.ends_at,clock_timestamp()+interval '30 minutes')) on conflict do nothing;
   if not found then return null;end if;
   -- Start itself acknowledges for organizer. No guest is auto-acknowledged.
   insert into workspace_meet_private.speakers(event_id,attempt_id,participant_id,notice_version) values(ev,aid,actor,'transcription-notice-v1');
   select * into a from workspace_meet_private.attempts where event_id=ev and attempt_id=aid;
   return jsonb_build_object('attemptId',aid,'phase','reserved','captureEndsAt',floor(extract(epoch from a.capture_ends_at)*1000)::bigint);
 elsif op='stop' then
   aid=(data->>'attemptId')::uuid;
   update workspace_meet_private.attempts set phase='stopping',revision=revision+1,stop_revision=revision+1 where event_id=ev and attempt_id=aid and phase='capturing' returning * into a;
   if not found then
    update workspace_meet_private.attempts set phase='failed' where event_id=ev and attempt_id=aid and phase in ('reserved','submitting') returning * into a;
    if not found then return null;end if;
   end if;
   return jsonb_build_object('phase',a.phase,'stopRevision',a.stop_revision);
 end if;
 return null;
exception when invalid_text_representation or not_null_violation or check_violation then return null;
end $$;

-- The service-only guest boundary exchanges a high-entropy single-use invitation
-- for a distinct session; neither raw credential is stored or returned.
create function public.setu_workspace_meet_guest_v3(ev uuid,op text,proof text,data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r workspace_meet_private.rooms%rowtype;g workspace_meet_private.guests%rowtype;a workspace_meet_private.attempts%rowtype;e public.calendar_events%rowtype;
begin
 if proof is null or proof !~ '^[a-f0-9]{64}$' then return null;end if;
 select * into e from public.calendar_events where id=ev for update;
 if not found or e.mail_private is distinct from true or e.status<>'confirmed' or clock_timestamp()>=e.ends_at or clock_timestamp()<e.starts_at-interval '15 minutes' then return null;end if;
 select * into r from workspace_meet_private.rooms where event_id=ev and organization_id=e.organization_id and owner_id=e.owner_user_id and phase='open' for update;
 if not found or not workspace_meet_private.mail_eligible(e.organization_id,e.owner_user_id) then return null;end if;
 if op='redeem' then
  if data->>'sessionHash' is null or data->>'sessionHash'!~'^[a-f0-9]{64}$' or data->>'sessionHash'=proof or length(data->>'name') not between 1 and 64 then return null;end if;
  update workspace_meet_private.guests set session_hash=data->>'sessionHash',display_name=data->>'name',phase='waiting' where event_id=ev and invite_hash=proof and phase='invited' returning * into g;
 else
  select * into g from workspace_meet_private.guests where event_id=ev and session_hash=proof and phase in ('waiting','admitted') for update;
 end if;
 if not found then return null;end if;
 select * into a from workspace_meet_private.attempts where event_id=ev and phase in ('reserved','submitting','capturing','stopping') order by started_at desc limit 1;
 if op='ack' then
  if g.phase<>'admitted' or a.phase<>'capturing' or (data->>'attemptId')::uuid is distinct from a.attempt_id or data->>'noticeVersion' is distinct from 'transcription-notice-v1' then return null;end if;
  insert into workspace_meet_private.speakers values(ev,a.attempt_id,g.guest_id,'transcription-notice-v1',clock_timestamp()) on conflict do nothing;
  if found then update workspace_meet_private.attempts set revision=revision+1 where event_id=ev and attempt_id=a.attempt_id;end if;
 elsif op not in ('redeem','status') then return null;end if;
 return jsonb_build_object('guestId',g.guest_id,'phase',g.phase,'name',g.display_name,'organizationId',e.organization_id,'ownerId',e.owner_user_id,'revision',r.revision,'endsAt',floor(extract(epoch from e.ends_at)*1000)::bigint,'attemptId',case when g.phase='admitted' then a.attempt_id else null end,'transcriptPhase',case when g.phase='admitted' then a.phase else null end,
   'noticeRequired',coalesce(g.phase='admitted' and a.phase='capturing' and not exists(select 1 from workspace_meet_private.speakers s where s.event_id=ev and s.attempt_id=a.attempt_id and s.participant_id=g.guest_id),false));
exception when invalid_text_representation or unique_violation or not_null_violation or check_violation then return null;
end $$;

-- Independently verify call and private publications at the service boundary.
create function public.setu_workspace_meet_input_v3(ev uuid,org uuid,actor uuid,att uuid,participant uuid,op text,data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r workspace_meet_private.rooms%rowtype;a workspace_meet_private.attempts%rowtype;s workspace_meet_private.speakers%rowtype;
 i workspace_meet_private.capture_inputs%rowtype;
begin
 select * into r from workspace_meet_private.rooms where event_id=ev and organization_id=org and owner_id=actor and phase='open' for update;
 if not found or not workspace_meet_private.mail_eligible(org,actor) then return null;end if;
 select * into a from workspace_meet_private.attempts where event_id=ev and attempt_id=att and phase='capturing' and worker_ready and capture_ends_at>clock_timestamp() for update;
 if not found then return null;end if;
 if participant<>actor and not exists(select 1 from workspace_meet_private.guests g where g.event_id=ev and g.guest_id=participant and g.phase='admitted') then return null;end if;
 select * into s from workspace_meet_private.speakers where event_id=ev and attempt_id=att and participant_id=participant;
 if op='status' then return jsonb_build_object('acknowledged',found,'attemptId',att,'roomName',a.room_name,'roomSid',a.room_sid,'captureEndsAt',floor(extract(epoch from a.capture_ends_at)*1000)::bigint);end if;
 if not found or data->>'callSid'!~'^PA_[A-Za-z0-9]{3,96}$' or data->>'connectionEpoch' is null then return null;end if;
 if op='lease' and data->>'publicationName'~'^setu-capture-[a-f0-9]{32}$' then
   insert into workspace_meet_private.capture_inputs(event_id,attempt_id,participant_id,call_sid,connection_epoch,publication_name,lease_expires)
     values(ev,att,participant,data->>'callSid',(data->>'connectionEpoch')::uuid,data->>'publicationName',least(a.capture_ends_at,clock_timestamp()+interval '19 seconds'))
     on conflict(event_id,attempt_id,participant_id) do update set call_sid=excluded.call_sid,connection_epoch=excluded.connection_epoch,publication_name=excluded.publication_name,lease_expires=excluded.lease_expires,private_sid=null,track_sid=null,bound_at=null returning * into i;
   update workspace_meet_private.attempts set revision=revision+1 where event_id=ev and attempt_id=att;
   return jsonb_build_object('publicationName',i.publication_name,'expiresAt',floor(extract(epoch from i.lease_expires)*1000)::bigint);
 elsif op='bind' and data->>'privateSid'~'^PA_[A-Za-z0-9]{3,96}$' and data->>'trackSid'~'^TR_[A-Za-z0-9]{3,96}$' and data->>'roomSid'=a.room_sid then
   update workspace_meet_private.capture_inputs set private_sid=data->>'privateSid',track_sid=data->>'trackSid',bound_at=clock_timestamp()
     where event_id=ev and attempt_id=att and participant_id=participant and publication_name=data->>'publicationName' and call_sid=data->>'callSid'
       and connection_epoch=(data->>'connectionEpoch')::uuid and bound_at is null and lease_expires>clock_timestamp() returning * into i;
   if not found then return null;end if;
   update workspace_meet_private.attempts set revision=revision+1 where event_id=ev and attempt_id=att;
   return jsonb_build_object('bound',true,'expiresAt',floor(extract(epoch from i.lease_expires)*1000)::bigint);
 elsif op='renew' and data->>'privateSid'~'^PA_[A-Za-z0-9]{3,96}$' and data->>'trackSid'~'^TR_[A-Za-z0-9]{3,96}$' and data->>'roomSid'=a.room_sid then
   update workspace_meet_private.capture_inputs set lease_expires=least(a.capture_ends_at,clock_timestamp()+interval '19 seconds')
     where event_id=ev and attempt_id=att and participant_id=participant and publication_name=data->>'publicationName' and call_sid=data->>'callSid'
       and connection_epoch=(data->>'connectionEpoch')::uuid and private_sid=data->>'privateSid' and track_sid=data->>'trackSid' and bound_at is not null and lease_expires>clock_timestamp() returning * into i;
   if not found then return null;end if;
   return jsonb_build_object('expiresAt',floor(extract(epoch from i.lease_expires)*1000)::bigint);
 elsif op='mute' then
   delete from workspace_meet_private.capture_inputs where event_id=ev and attempt_id=att and participant_id=participant and call_sid=data->>'callSid' and connection_epoch=(data->>'connectionEpoch')::uuid;
   if found then update workspace_meet_private.attempts set revision=revision+1 where event_id=ev and attempt_id=att;end if;
   return 'true'::jsonb;
 end if;
 return null;
exception when invalid_text_representation or not_null_violation or check_violation or unique_violation then return null;
end $$;
-- Worker writes are additionally gated by server-verified per-attempt capability;
-- room + run + revision + digest are pinned, no cross-room or duplicate save.
create function public.setu_workspace_meet_worker_v3(ev uuid,org uuid,actor uuid,att uuid,op text,data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r workspace_meet_private.rooms%rowtype;a workspace_meet_private.attempts%rowtype;e public.calendar_events%rowtype;run uuid;
begin
 select * into e from public.calendar_events where id=ev and organization_id=org and owner_user_id=actor for update;
 if not found or e.mail_private is distinct from true or e.meeting_metadata->>'setu_meet_v3' is distinct from 'true' or not workspace_meet_private.mail_eligible(org,actor) then return null;end if;
 select * into r from workspace_meet_private.rooms where event_id=ev and organization_id=org and owner_id=actor for update;
 if not found then return null;end if;
 select * into a from workspace_meet_private.attempts where event_id=ev and attempt_id=att and room_revision=r.revision for update;
 if not found then return null;end if;
 if clock_timestamp()>=e.ends_at or e.status<>'confirmed' then
   if a.phase='capturing' then
     update workspace_meet_private.attempts set phase='stopping',revision=revision+1,stop_revision=revision+1 where event_id=ev and attempt_id=att returning * into a;
   elsif a.phase in ('reserved','submitting') then
     update workspace_meet_private.attempts set phase='failed' where event_id=ev and attempt_id=att returning * into a;
   end if;
   update workspace_meet_private.rooms set phase='closed' where event_id=ev;
   if op in ('submit','confirm','claim') or clock_timestamp()>=e.ends_at+interval '2 minutes' then return null;end if;
 end if;
 -- Freeze before the worker capability expires, allowing the worker to
 -- flush buffered recognized text. Capture time limit is not a room limit.
 if a.phase in ('stopping','stopped') and clock_timestamp()>=coalesce(a.stopped_at,a.capture_ends_at)+interval '2 minutes' then
   update workspace_meet_private.attempts set phase='failed' where event_id=ev and attempt_id=att returning * into a;
 elsif a.phase='capturing' and clock_timestamp()>=a.capture_ends_at-interval '5 seconds' then
   update workspace_meet_private.attempts set phase='stopping',revision=revision+1,stop_revision=revision+1 where event_id=ev and attempt_id=att returning * into a;
 elsif a.phase in ('reserved','submitting') and clock_timestamp()>=a.capture_ends_at then
   update workspace_meet_private.attempts set phase='failed' where event_id=ev and attempt_id=att returning * into a;
 end if;
 if op='lookup' then
   return jsonb_build_object('eventId',ev,'organizationId',org,'ownerId',actor,'attemptId',att,'revision',a.revision,
    'roomRevision',a.room_revision,'phase',a.phase,'roomName',a.room_name,'roomSid',a.room_sid,'workerRun',a.worker_run,
    'captureEndsAt',floor(extract(epoch from a.capture_ends_at)*1000)::bigint,'startedMs',floor(extract(epoch from a.started_at)*1000)::bigint,
    'stopRevision',a.stop_revision,'sha256',a.digest,'objectId',a.drive_id,'workerReady',a.worker_ready,
    'finishUntil',case when a.stopped_at is not null then floor(extract(epoch from (a.stopped_at+interval '2 minutes'))*1000)::bigint else null end);
 end if;
 if op='fail_reservation' and a.phase='reserved' then
   update workspace_meet_private.attempts set phase='failed' where event_id=ev and attempt_id=att;return 'true'::jsonb;
 end if;
 if op='submit' and r.phase='open' and a.phase='reserved' and data->>'roomName'~'^setu-xcv-[a-f0-9]{40}$' and data->>'roomSid'~'^RM_[A-Za-z0-9]{3,96}$' then
  update workspace_meet_private.attempts set phase='submitting',room_name=data->>'roomName',room_sid=data->>'roomSid' where event_id=ev and attempt_id=att;
  return 'true'::jsonb;
 end if;
 if data->>'roomSid' is distinct from a.room_sid or data->>'roomName' is distinct from a.room_name then return null;end if;
 if op='confirm' and a.phase in ('submitting','capturing') and a.provider_dispatch_id is null and data->>'dispatchId'~'^AD_[A-Za-z0-9]{5,80}$' then
  update workspace_meet_private.attempts set provider_dispatch_id=data->>'dispatchId' where event_id=ev and attempt_id=att;return 'true'::jsonb;
 end if;
 run=(data->>'runId')::uuid;
 if op='claim' and r.phase='open' and a.phase='submitting' and a.worker_run is null and run is not null then
  update workspace_meet_private.attempts set phase='capturing',worker_run=run where event_id=ev and attempt_id=att;return 'true'::jsonb;
 end if;
 if run is null or run is distinct from a.worker_run then return null;end if;
 if op='ready' and a.phase='capturing' then
   update workspace_meet_private.attempts set worker_ready=true where event_id=ev and attempt_id=att;return 'true'::jsonb;
 end if;
 if op='state' and a.phase in ('capturing','stopping') then
  return jsonb_build_object('phase',a.phase,'revision',a.revision,'stopRevision',a.stop_revision,'grants',(select coalesce(jsonb_agg(jsonb_build_object('participantId',i.participant_id,'callSid',i.call_sid,'epoch',i.connection_epoch,'publicationName',i.publication_name,
    'privateSid',i.private_sid,'trackSid',i.track_sid,'boundMs',floor(extract(epoch from i.bound_at)*1000)::bigint,'ackedMs',floor(extract(epoch from s.ack_at)*1000)::bigint,
    'leaseExpiresAt',floor(extract(epoch from i.lease_expires)*1000)::bigint,'name',case when i.participant_id=actor then r.owner_name else g.display_name end)),'[]') from workspace_meet_private.capture_inputs i join workspace_meet_private.speakers s using(event_id,attempt_id,participant_id)
    left join workspace_meet_private.guests g on g.event_id=i.event_id and g.guest_id=i.participant_id
    where i.event_id=ev and i.attempt_id=att and i.bound_at is not null and (i.participant_id=actor or g.phase='admitted')),
   'speakers',(select coalesce(jsonb_agg(jsonb_build_object('participantId',s.participant_id,'acknowledgedAt',s.ack_at)),'[]') from workspace_meet_private.speakers s where s.event_id=ev and s.attempt_id=att and (s.participant_id=actor or exists(select 1 from workspace_meet_private.guests g where g.event_id=ev and g.guest_id=s.participant_id and g.phase='admitted'))));
 end if;
 if (data->>'stopRevision')::bigint is distinct from a.stop_revision or a.stop_revision is null then return null;end if;
 if op='stopped' and a.phase='stopping' then
  update workspace_meet_private.attempts set phase='stopped',stopped_at=clock_timestamp() where event_id=ev and attempt_id=att;return 'true'::jsonb;
 elsif op='reserve_save' and clock_timestamp()<a.stopped_at+interval '2 minutes' and a.phase='stopped' and (a.digest is null or a.digest=data->>'digest') and data->>'digest'~'^[a-f0-9]{64}$' then
  update workspace_meet_private.attempts set digest=data->>'digest' where event_id=ev and attempt_id=att;return 'true'::jsonb;
 elsif op='saved' and clock_timestamp()<a.stopped_at+interval '2 minutes' and a.phase in ('stopped','saved') and a.digest is not null and a.digest=data->>'digest' and (data->>'driveId')::uuid is not null and (a.drive_id is null or a.drive_id=(data->>'driveId')::uuid) then
  update workspace_meet_private.attempts set phase='saved',drive_id=(data->>'driveId')::uuid where event_id=ev and attempt_id=att;return 'true'::jsonb;
 end if;
 return null;
exception when invalid_text_representation or unique_violation or not_null_violation or check_violation then return null;
end $$;
revoke all on function public.setu_workspace_meet_host_v3(uuid,uuid,uuid,text,jsonb),public.setu_workspace_meet_guest_v3(uuid,text,text,jsonb),public.setu_workspace_meet_worker_v3(uuid,uuid,uuid,uuid,text,jsonb),public.setu_workspace_meet_input_v3(uuid,uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.setu_workspace_meet_host_v3(uuid,uuid,uuid,text,jsonb),public.setu_workspace_meet_guest_v3(uuid,text,text,jsonb),public.setu_workspace_meet_worker_v3(uuid,uuid,uuid,uuid,text,jsonb),public.setu_workspace_meet_input_v3(uuid,uuid,uuid,uuid,uuid,text,jsonb) to service_role;
commit;
