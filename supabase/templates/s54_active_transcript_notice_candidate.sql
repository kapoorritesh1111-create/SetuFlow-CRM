-- Candidate only. Disable transcript dispatch and drain attempts before applying.
begin;
set local lock_timeout='3s';
lock table workspace_meet_private.attempts in share row exclusive mode;
do $gate$ begin
 if exists(select 1 from workspace_meet_private.attempts
   where phase in ('reserved','submitting','capturing','stopping','stopped'))
 then raise exception 'Drain active SETU transcripts before changing the notice policy'; end if;
end $gate$;
-- Private, durable acknowledgement of UI delivery for exactly one verified
-- connected guest epoch. No records are backfilled; old consent cannot count.
create table workspace_meet_private.notice_receipts (
 event_id uuid not null, attempt_id uuid not null, participant_id uuid not null,
 connection_epoch uuid not null, call_sid text not null check(call_sid~'^PA_[A-Za-z0-9]{3,96}$'),
 delivered_at timestamptz not null default clock_timestamp(),
 primary key(event_id,attempt_id,participant_id,connection_epoch),
 foreign key(event_id,attempt_id,participant_id)
  references workspace_meet_private.speakers(event_id,attempt_id,participant_id) on delete cascade
);
alter table workspace_meet_private.notice_receipts enable row level security;
revoke all on workspace_meet_private.notice_receipts from public,anon,authenticated,service_role;

create or replace function public.setu_workspace_meet_guest_v3(ev uuid,op text,proof text,data jsonb default '{}'::jsonb)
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
  if g.phase<>'admitted' or a.phase is distinct from 'capturing' or not a.worker_ready
     or clock_timestamp()>=a.capture_ends_at or (data->>'attemptId')::uuid is distinct from a.attempt_id
     or data->>'noticeVersion' is distinct from 'transcription-notice-v1' or data->>'callSid' is null
     or data->>'callSid'!~'^PA_[A-Za-z0-9]{3,96}$' or data->>'connectionEpoch' is null then return null;end if;
  -- The edge checks provider ACTIVE and derives the epoch before writing.
  -- This is an informational delivery receipt, not participant approval.
  insert into workspace_meet_private.speakers values(ev,a.attempt_id,g.guest_id,'transcription-notice-v1',clock_timestamp()) on conflict do nothing;
  insert into workspace_meet_private.notice_receipts(event_id,attempt_id,participant_id,connection_epoch,call_sid)
    values(ev,a.attempt_id,g.guest_id,(data->>'connectionEpoch')::uuid,data->>'callSid') on conflict do nothing;
  if found then update workspace_meet_private.attempts set revision=revision+1 where event_id=ev and attempt_id=a.attempt_id;end if;
 elsif op not in ('redeem','status') then return null;end if;
 return jsonb_build_object('guestId',g.guest_id,'phase',g.phase,'name',g.display_name,'organizationId',e.organization_id,'ownerId',e.owner_user_id,'revision',r.revision,'endsAt',floor(extract(epoch from e.ends_at)*1000)::bigint,'attemptId',case when g.phase='admitted' then a.attempt_id else null end,'transcriptPhase',case when g.phase='admitted' then a.phase else null end,
   'noticeRequired',coalesce(g.phase='admitted' and a.phase='capturing' and not exists(select 1 from workspace_meet_private.speakers s where s.event_id=ev and s.attempt_id=a.attempt_id and s.participant_id=g.guest_id),false));
exception when invalid_text_representation or unique_violation or not_null_violation or check_violation then return null;
end $$;

create or replace function public.setu_workspace_meet_input_v3(ev uuid,org uuid,actor uuid,att uuid,participant uuid,op text,data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r workspace_meet_private.rooms%rowtype;a workspace_meet_private.attempts%rowtype;s workspace_meet_private.speakers%rowtype;
 i workspace_meet_private.capture_inputs%rowtype; notified boolean;
begin
 select * into r from workspace_meet_private.rooms where event_id=ev and organization_id=org and owner_id=actor and phase='open' for update;
 if not found or not workspace_meet_private.mail_eligible(org,actor) then return null;end if;
 select * into a from workspace_meet_private.attempts where event_id=ev and attempt_id=att and phase='capturing' and worker_ready and capture_ends_at>clock_timestamp() for update;
 if not found then return null;end if;
 if participant<>actor and not exists(select 1 from workspace_meet_private.guests g where g.event_id=ev and g.guest_id=participant and g.phase='admitted') then return null;end if;
 select * into s from workspace_meet_private.speakers where event_id=ev and attempt_id=att and participant_id=participant;
 if data->>'callSid' is null or data->>'callSid'!~'^PA_[A-Za-z0-9]{3,96}$' or data->>'connectionEpoch' is null then return null;end if;
 notified:=s.participant_id is not null and (participant=actor or exists(
   select 1 from workspace_meet_private.notice_receipts n
   where n.event_id=ev and n.attempt_id=att and n.participant_id=participant
     and n.call_sid=data->>'callSid' and n.connection_epoch=(data->>'connectionEpoch')::uuid));
 if op='status' then return jsonb_build_object('acknowledged',notified,'attemptId',att,'roomName',a.room_name,'roomSid',a.room_sid,'captureEndsAt',floor(extract(epoch from a.capture_ends_at)*1000)::bigint);end if;
 if not notified then return null;end if;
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

create or replace function public.setu_workspace_meet_worker_v3(ev uuid,org uuid,actor uuid,att uuid,op text,data jsonb)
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
    'privateSid',i.private_sid,'trackSid',i.track_sid,'boundMs',floor(extract(epoch from i.bound_at)*1000)::bigint,'ackedMs',floor(extract(epoch from case when i.participant_id=actor then s.ack_at else n.delivered_at end)*1000)::bigint,
    'leaseExpiresAt',floor(extract(epoch from i.lease_expires)*1000)::bigint,'name',case when i.participant_id=actor then r.owner_name else g.display_name end)),'[]') from workspace_meet_private.capture_inputs i join workspace_meet_private.speakers s using(event_id,attempt_id,participant_id)
    left join workspace_meet_private.guests g on g.event_id=i.event_id and g.guest_id=i.participant_id
    left join workspace_meet_private.notice_receipts n on n.event_id=i.event_id and n.attempt_id=i.attempt_id and
      n.participant_id=i.participant_id and n.connection_epoch=i.connection_epoch and n.call_sid=i.call_sid
    where i.event_id=ev and i.attempt_id=att and i.bound_at is not null and
      (i.participant_id=actor or (g.phase='admitted' and n.delivered_at is not null))),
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

revoke all on function public.setu_workspace_meet_guest_v3(uuid,text,text,jsonb),
 public.setu_workspace_meet_input_v3(uuid,uuid,uuid,uuid,uuid,text,jsonb),
 public.setu_workspace_meet_worker_v3(uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.setu_workspace_meet_guest_v3(uuid,text,text,jsonb),
 public.setu_workspace_meet_input_v3(uuid,uuid,uuid,uuid,uuid,text,jsonb),
 public.setu_workspace_meet_worker_v3(uuid,uuid,uuid,uuid,text,jsonb) to service_role;
commit;
