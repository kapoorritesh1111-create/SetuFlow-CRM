-- Sprint 54 candidate ONLY: reviewed additive reservation for protected preview.
-- This is deliberately outside migrations; do not apply until the paired gateway
-- and worker are authorized. No audio/transcript text or credential is stored here.
begin;
create table workspace_guest_private.transcript_dispatch_v2 (
  event_id uuid not null,
  room_revision integer not null check(room_revision > 0),
  attempt_id uuid not null,
  organization_id uuid not null,
  owner_id uuid not null,
  epoch integer not null check(epoch > 0),
  expires_ms bigint not null,
  room_name text check (room_name ~ '^setu-xcv-[a-f0-9]{40}$'),
  room_sid text check (room_sid ~ '^RM_[A-Za-z0-9]{3,96}$'),
  phase text not null check(phase in ('starting','room_ready','submitting','queued','claimed','ready','cancelled')),
  provider_id text check(provider_id ~ '^AD_[A-Za-z0-9]{5,80}$'),
  provider_run uuid,
  primary key(event_id,room_revision,attempt_id),
  unique(event_id,room_revision),
  check ((room_sid is null)=(room_name is null)),
  check (phase in ('starting','cancelled') or room_sid is not null),
  check (phase not in ('queued') or provider_id is not null),
  check (phase not in ('claimed','ready') or provider_run is not null)
);
alter table workspace_guest_private.transcript_dispatch_v2 enable row level security;
revoke all on workspace_guest_private.transcript_dispatch_v2 from public,anon,authenticated,service_role;

create function workspace_guest_private.transcript_dispatch_cas_v2(ev uuid, org uuid, actor uuid, att uuid,
  revision integer, ep integer, expires bigint, op text, roomname text default null, roomsid text default null,
  dispatchid text default null, runid uuid default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  r workspace_guest_private.pilot_room%rowtype;
  d workspace_guest_private.transcript_dispatch_v2%rowtype;
  a workspace_guest_private.transcript_attempt%rowtype;
  ms bigint := floor(extract(epoch from pg_catalog.clock_timestamp())*1000)::bigint;
begin
  if ev is null or org is null or actor is null or att is null or revision is null or revision<1 or ep is null or ep<1
    or (op<>'lookup' and (expires is null or expires<=ms or expires-ms>90000)) then return null; end if;
  select * into r from workspace_guest_private.pilot_room where singleton and event_id=ev for update;
  if not found or r.organization_id<>org or r.owner_id<>actor or r.revision<>revision or (op<>'lookup' and r.phase<>'open')
    or ms<r.opens_at_ms or (op<>'lookup' and (expires>r.ends_at_ms or r.media_closed)) then return null; end if;
  if op='lookup' and expires is null and roomname is null and roomsid is null and dispatchid is null and runid is null then
    select * into d from workspace_guest_private.transcript_dispatch_v2
      where event_id=ev and room_revision=revision and attempt_id=att;
    if not found or d.organization_id<>org or d.owner_id<>actor or d.epoch<>ep then return null;end if;
    select * into a from workspace_guest_private.transcript_attempt where event_id=ev and room_revision=revision and attempt_id=att;
    return jsonb_build_object('phase',d.phase,'expiresAt',d.expires_ms,'providerRun',d.provider_run,
      'roomName',d.room_name,'roomSid',d.room_sid,'attemptPhase',a.phase,'stopRevision',a.stop_rev,'driveId',a.drive_id);
  end if;
  if op='reserve_start' then
    if roomname is not null or roomsid is not null or dispatchid is not null or runid is not null then return null; end if;
    insert into workspace_guest_private.transcript_dispatch_v2(event_id,room_revision,attempt_id,organization_id,owner_id,epoch,expires_ms,phase)
      values(ev,revision,att,org,actor,ep,expires,'starting') on conflict do nothing;
    return to_jsonb(found);
  end if;
  select * into d from workspace_guest_private.transcript_dispatch_v2
    where event_id=ev and room_revision=revision and attempt_id=att for update;
  if not found or d.organization_id<>org or d.owner_id<>actor or d.epoch<>ep or d.expires_ms<>expires then return null; end if;
  if op='attach_room' and d.phase='starting' and d.room_sid is null and roomname ~ '^setu-xcv-[a-f0-9]{40}$'
    and roomsid ~ '^RM_[A-Za-z0-9]{3,96}$' and dispatchid is null and runid is null then
    update workspace_guest_private.transcript_dispatch_v2 set room_name=roomname,room_sid=roomsid,phase='room_ready'
      where event_id=ev and room_revision=revision and attempt_id=att;
    return 'true'::jsonb;
  end if;
  if d.room_name is distinct from roomname or d.room_sid is distinct from roomsid then return null; end if;
  if op='reserve_dispatch' and d.phase='room_ready' and dispatchid is null and runid is null then
    update workspace_guest_private.transcript_dispatch_v2 set phase='submitting'
      where event_id=ev and room_revision=revision and attempt_id=att;
    return 'true'::jsonb;
  elsif op='confirm_dispatch' and d.phase in ('submitting','claimed','ready') and d.provider_id is null
    and dispatchid ~ '^AD_[A-Za-z0-9]{5,80}$' and runid is null then
    -- A callback may atomically claim while the provider response is in flight.
    update workspace_guest_private.transcript_dispatch_v2 set provider_id=dispatchid,
      phase=case when d.phase in ('claimed','ready') then d.phase else 'queued' end
      where event_id=ev and room_revision=revision and attempt_id=att;
    return 'true'::jsonb;
  elsif op='claim_worker' and d.phase in ('submitting','queued') and d.provider_run is null
    and runid is not null and dispatchid is null then
    -- Couple the durable dispatch claim to the existing worker run in the
    -- same transaction. The legacy guest-only claim cannot race a second worker.
    update workspace_guest_private.transcript_attempt set provider_run=runid
      where event_id=ev and room_revision=revision and attempt_id=att
        and phase='capturing' and provider_run is null and private_room_sid=roomsid
        and private_room_name=roomname and ends_ms=expires and worker_id like 'transcribe-%';
    if not found then return null; end if;
    update workspace_guest_private.transcript_dispatch_v2 set phase='claimed',provider_run=runid
      where event_id=ev and room_revision=revision and attempt_id=att;
    return 'true'::jsonb;
  elsif op='worker_ready' and d.phase in ('claimed','ready') and runid=d.provider_run and dispatchid is null then
    update workspace_guest_private.transcript_dispatch_v2 set phase='ready'
      where event_id=ev and room_revision=revision and attempt_id=att;
    return 'true'::jsonb;
  elsif op='cancel' and d.phase in ('starting','room_ready','submitting','queued','claimed')
    and dispatchid is null and runid is null then
    update workspace_guest_private.transcript_dispatch_v2 set phase='cancelled'
      where event_id=ev and room_revision=revision and attempt_id=att;
    return 'true'::jsonb;
  elsif op='status' and dispatchid is null and runid is null then
    return jsonb_build_object('phase',d.phase,'expiresAt',d.expires_ms,'providerRun',d.provider_run);
  else return null; end if;
end $$;

-- Expose only a service-role RPC wrapper; the definer function and table remain
-- in the unexposed schema. Anonymous and authenticated clients cannot call either.
revoke all on function workspace_guest_private.transcript_dispatch_cas_v2(uuid,uuid,uuid,uuid,integer,integer,bigint,text,text,text,text,uuid) from public,anon,authenticated;
grant usage on schema workspace_guest_private to service_role;
grant execute on function workspace_guest_private.transcript_dispatch_cas_v2(uuid,uuid,uuid,uuid,integer,integer,bigint,text,text,text,text,uuid) to service_role;
create function public.setu_workspace_transcript_dispatch_v2(ev uuid, org uuid, actor uuid, att uuid,
  revision integer, ep integer, expires bigint, op text, roomname text default null, roomsid text default null,
  dispatchid text default null, runid uuid default null)
returns jsonb language sql security invoker set search_path to '' as $$
  select workspace_guest_private.transcript_dispatch_cas_v2(ev,org,actor,att,revision,ep,expires,op,roomname,roomsid,dispatchid,runid)
$$;
revoke all on function public.setu_workspace_transcript_dispatch_v2(uuid,uuid,uuid,uuid,integer,integer,bigint,text,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.setu_workspace_transcript_dispatch_v2(uuid,uuid,uuid,uuid,integer,integer,bigint,text,text,text,text,uuid) to service_role;
commit;
