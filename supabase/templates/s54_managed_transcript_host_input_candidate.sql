-- Protected preview only. Requires s54_managed_transcript_dispatch_candidate.sql.
begin;
create table workspace_guest_private.transcript_host_input_v2 (
 event_id uuid not null, room_revision integer not null, attempt_id uuid not null,
 call_sid text not null check(call_sid ~ '^PA_[A-Za-z0-9]{3,96}$'),
 epoch uuid not null, notice text not null check(notice='transcription-notice-v1'),
 acked_ms bigint not null, publication_name text check(publication_name ~ '^setu-capture-[a-f0-9]{32}$'),
 lease_ms bigint, private_sid text check(private_sid ~ '^PA_[A-Za-z0-9]{3,96}$'),
 track_sid text check(track_sid ~ '^TR_[A-Za-z0-9]{3,96}$'), bound_ms bigint,
 primary key(event_id,room_revision,attempt_id)
);
alter table workspace_guest_private.transcript_host_input_v2 enable row level security;
revoke all on workspace_guest_private.transcript_host_input_v2 from public,anon,authenticated,service_role;
create function workspace_guest_private.transcript_host_input_cas_v2(
 ev uuid, org uuid, actor uuid, att uuid, revision integer, op text, data jsonb)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare r workspace_guest_private.pilot_room%rowtype;
 a workspace_guest_private.transcript_attempt%rowtype;
 d workspace_guest_private.transcript_dispatch_v2%rowtype;
 h workspace_guest_private.transcript_host_input_v2%rowtype;
 ms bigint:=floor(extract(epoch from pg_catalog.clock_timestamp())*1000)::bigint;
begin
 if data is null or jsonb_typeof(data)<>'object' or pg_column_size(data)>2048 then return null;end if;
 select * into r from workspace_guest_private.pilot_room where singleton and event_id=ev for update;
 if not found or r.organization_id<>org or r.owner_id<>actor or r.revision<>revision or r.phase<>'open'
  or r.media_closed or ms<r.opens_at_ms or ms>=r.ends_at_ms then return null;end if;
 select * into a from workspace_guest_private.transcript_attempt where event_id=ev and room_revision=revision and attempt_id=att for update;
 if not found or a.phase not in ('capturing','stopping') or ms>=a.ends_ms then return null;end if;
 select * into d from workspace_guest_private.transcript_dispatch_v2 where event_id=ev and room_revision=revision and attempt_id=att for update;
 if not found or d.phase<>'ready' or d.provider_run is null or d.provider_run is distinct from a.provider_run
   or d.room_sid is distinct from a.private_room_sid then return null;end if;
 if op='worker_read' and (data-'run')='{}'::jsonb and data->>'run'=a.provider_run::text then
   select * into h from workspace_guest_private.transcript_host_input_v2 where event_id=ev and room_revision=revision and attempt_id=att;
   if not found or h.track_sid is null or h.bound_ms is null or h.lease_ms<=ms then return null;end if;
   return jsonb_build_object('epoch',h.epoch,'notice',h.notice,'ackedMs',h.acked_ms,'callSid',h.call_sid,
     'privateSid',h.private_sid,'trackSid',h.track_sid,'publicationName',h.publication_name,'boundMs',h.bound_ms);
 end if;
 if a.phase<>'capturing' or data->>'callSid' !~ '^PA_[A-Za-z0-9]{3,96}$' or
   data->>'notice' is distinct from 'transcription-notice-v1' or
   coalesce(data->>'epoch','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$' then return null;end if;
 -- Starting transcription is the organizer's affirmative notice. A newly
 -- observed normal-call participant SID rotates the epoch and prior binding.
 if op='status' and (data-'callSid'-'epoch'-'notice')='{}'::jsonb then
   insert into workspace_guest_private.transcript_host_input_v2(event_id,room_revision,attempt_id,call_sid,epoch,notice,acked_ms)
      values(ev,revision,att,data->>'callSid',(data->>'epoch')::uuid,data->>'notice',ms)
      on conflict(event_id,room_revision,attempt_id) do update set
      call_sid=excluded.call_sid,epoch=excluded.epoch,notice=excluded.notice,acked_ms=excluded.acked_ms,
      publication_name=null,lease_ms=null,private_sid=null,track_sid=null,bound_ms=null
      where transcript_host_input_v2.call_sid<>excluded.call_sid and transcript_host_input_v2.epoch<>excluded.epoch;
   if found then update workspace_guest_private.transcript_attempt set rev=rev+1 where event_id=ev and room_revision=revision and attempt_id=att;end if;
   select * into h from workspace_guest_private.transcript_host_input_v2 where event_id=ev and room_revision=revision and attempt_id=att
      and call_sid=data->>'callSid' and epoch::text=data->>'epoch';
   if not found then return null;end if;
   return jsonb_build_object('phase',a.phase,'acknowledged',true,'expiresAt',a.ends_ms,'providerEndsAt',a.provider_ends_ms,
      'roomName',a.private_room_name,'roomSid',a.private_room_sid,'ackedMs',h.acked_ms);
 end if;
 select * into h from workspace_guest_private.transcript_host_input_v2 where event_id=ev and room_revision=revision and attempt_id=att
   and call_sid=data->>'callSid' and epoch::text=data->>'epoch' for update;
 if not found then return null;end if;
 if op='lease' and (data-'callSid'-'epoch'-'notice'-'publicationName')='{}'::jsonb and h.track_sid is null and
   (h.lease_ms is null or h.lease_ms<=ms) and data->>'publicationName' ~ '^setu-capture-[a-f0-9]{32}$' then
   update workspace_guest_private.transcript_host_input_v2 set publication_name=data->>'publicationName',lease_ms=least(ms+20000,a.ends_ms)
     where event_id=ev and room_revision=revision and attempt_id=att;
   return jsonb_build_object('publicationName',data->>'publicationName','expiresAt',least(ms+20000,a.ends_ms));
 elsif op='bind' and (data-'callSid'-'epoch'-'notice'-'publicationName'-'privateSid'-'trackSid'-'roomSid')='{}'::jsonb and
   h.track_sid is null and h.publication_name=data->>'publicationName' and h.lease_ms>ms and data->>'roomSid'=a.private_room_sid
   and data->>'privateSid' ~ '^PA_[A-Za-z0-9]{3,96}$' and data->>'trackSid' ~ '^TR_[A-Za-z0-9]{3,96}$' then
   update workspace_guest_private.transcript_host_input_v2 set private_sid=data->>'privateSid',track_sid=data->>'trackSid',
     bound_ms=ms,lease_ms=a.ends_ms where event_id=ev and room_revision=revision and attempt_id=att;
 elsif op='mute' and (data-'callSid'-'epoch'-'notice')='{}'::jsonb then
   update workspace_guest_private.transcript_host_input_v2 set publication_name=null,lease_ms=null,private_sid=null,track_sid=null,bound_ms=null
     where event_id=ev and room_revision=revision and attempt_id=att;
 else return null;end if;
 update workspace_guest_private.transcript_attempt set rev=rev+1 where event_id=ev and room_revision=revision and attempt_id=att;
 if op='bind' then return jsonb_build_object('bound',true,'expiresAt',a.ends_ms);end if;
 return 'true'::jsonb;
exception when invalid_text_representation or check_violation or not_null_violation then return null;
end $$;
revoke all on function workspace_guest_private.transcript_host_input_cas_v2(uuid,uuid,uuid,uuid,integer,text,jsonb) from public,anon,authenticated;
grant execute on function workspace_guest_private.transcript_host_input_cas_v2(uuid,uuid,uuid,uuid,integer,text,jsonb) to service_role;
create function public.setu_workspace_transcript_host_input_v2(ev uuid, org uuid, actor uuid, att uuid, revision integer, op text,data jsonb)
returns jsonb language sql security invoker set search_path to '' as $$
 select workspace_guest_private.transcript_host_input_cas_v2(ev,org,actor,att,revision,op,data)
$$;
revoke all on function public.setu_workspace_transcript_host_input_v2(uuid,uuid,uuid,uuid,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.setu_workspace_transcript_host_input_v2(uuid,uuid,uuid,uuid,integer,text,jsonb) to service_role;
commit;
