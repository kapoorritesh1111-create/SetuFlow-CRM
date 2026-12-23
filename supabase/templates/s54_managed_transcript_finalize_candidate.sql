-- Protected candidate; paired with the durable dispatch and host-input templates.
-- Only worker-authorized stopped exact run may finalize. No audio stored.
begin;
create function workspace_guest_private.transcript_finalize_cas_v2(ev uuid, org uuid, actor uuid, att uuid,
 revision integer, runid uuid, stoprevision bigint, op text, digest text default null, driveid uuid default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare r workspace_guest_private.pilot_room%rowtype;
 a workspace_guest_private.transcript_attempt%rowtype;
 d workspace_guest_private.transcript_dispatch_v2%rowtype;
 ms bigint:=floor(extract(epoch from pg_catalog.clock_timestamp())*1000)::bigint;
 deadline bigint;
begin
 if runid is null or stoprevision is null or stoprevision<1 then return null;end if;
 select * into r from workspace_guest_private.pilot_room where singleton and event_id=ev for update;
 if not found or r.organization_id<>org or r.owner_id<>actor or r.revision<>revision then return null;end if;
 select * into a from workspace_guest_private.transcript_attempt where event_id=ev and room_revision=revision and attempt_id=att for update;
 if not found or a.provider_run is distinct from runid or a.stop_rev is distinct from stoprevision then return null;end if;
 select * into d from workspace_guest_private.transcript_dispatch_v2 where event_id=ev and room_revision=revision and attempt_id=att for update;
 if not found or d.provider_run is distinct from runid or d.phase<>'ready' or d.room_sid is distinct from a.private_room_sid then return null;end if;
 deadline:=a.ends_ms+30000;
 if ms>=deadline then return null;end if;
 if op='stopped' and a.phase='stopping' and digest is null and driveid is null then
   update workspace_guest_private.transcript_attempt set phase='stopped' where event_id=ev and room_revision=revision and attempt_id=att;
   return 'true'::jsonb;
 elsif op='reserve' and a.phase in ('stopped','reserved') and digest ~ '^[a-f0-9]{64}$'
   and (a.digest is null or a.digest=digest) and driveid is null then
   update workspace_guest_private.transcript_attempt set phase='reserved',digest=transcript_finalize_cas_v2.digest
     where event_id=ev and room_revision=revision and attempt_id=att returning * into a;
 elsif op='finish' and a.phase in ('reserved','saved') and digest=a.digest and driveid is not null
   and (a.drive_id is null or a.drive_id=driveid) then
   update workspace_guest_private.transcript_attempt set phase='saved',drive_id=driveid
     where event_id=ev and room_revision=revision and attempt_id=att;
   return 'true'::jsonb;
 elsif op<>'read' or a.phase not in ('stopped','reserved','saved') or digest is not null or driveid is not null then return null;end if;
 return jsonb_build_object('organizationId',org,'organizerId',actor,'meetingId',ev,'roomId',a.private_room_sid,
   'attemptId',att,'providerRun',runid,'stopRevision',stoprevision,'phase',a.phase,'finishUntil',deadline,
   'sha256',a.digest,'objectId',a.drive_id);
end $$;
revoke all on function workspace_guest_private.transcript_finalize_cas_v2(uuid,uuid,uuid,uuid,integer,uuid,bigint,text,text,uuid) from public,anon,authenticated;
grant execute on function workspace_guest_private.transcript_finalize_cas_v2(uuid,uuid,uuid,uuid,integer,uuid,bigint,text,text,uuid) to service_role;
create function public.setu_workspace_transcript_finalize_v2(ev uuid,org uuid,actor uuid,att uuid,revision integer,runid uuid,
 stoprevision bigint,op text,digest text default null,driveid uuid default null)
returns jsonb language sql security invoker set search_path to '' as $$
 select workspace_guest_private.transcript_finalize_cas_v2(ev,org,actor,att,revision,runid,stoprevision,op,digest,driveid)
$$;
revoke all on function public.setu_workspace_transcript_finalize_v2(uuid,uuid,uuid,uuid,integer,uuid,bigint,text,text,uuid) from public,anon,authenticated;
grant execute on function public.setu_workspace_transcript_finalize_v2(uuid,uuid,uuid,uuid,integer,uuid,bigint,text,text,uuid) to service_role;
commit;
