-- Owner result and worker abandonment are precise service-role paths.
-- Neither function lists meetings or exposes any transcript content.
create or replace function public.setu_workspace_meet_transcript_result_v3(ev uuid,org uuid,actor uuid,att uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.calendar_events%rowtype;r workspace_meet_private.rooms%rowtype;a workspace_meet_private.attempts%rowtype;
        reason text;
begin
 select * into e from public.calendar_events where id=ev and organization_id=org and owner_user_id=actor for update;
 if not found or e.mail_private is distinct from true or e.meeting_provider<>'custom'
   or e.meeting_metadata->>'setu_meet_v3' is distinct from 'true'
   or not workspace_meet_private.mail_eligible(org,actor) then return null;end if;
 select * into r from workspace_meet_private.rooms where event_id=ev and organization_id=org and owner_id=actor for update;
 if not found then return null;end if;
 select * into a from workspace_meet_private.attempts where event_id=ev and attempt_id=att and room_revision=r.revision for update;
 if not found then return null;end if;
 -- No inputs can have been authorized before worker_ready. A stopped or
 -- timed-out startup therefore has no recoverable transcript.
 if not a.worker_ready and a.phase in ('reserved','submitting','capturing','stopping') and
    (r.phase='closed' or a.phase='stopping' or clock_timestamp()>=least(a.capture_ends_at,a.started_at+interval '60 seconds')) then
   update workspace_meet_private.attempts set phase='failed' where event_id=ev and attempt_id=att returning * into a;
   reason='worker_not_ready';
 elsif a.phase in ('stopping','stopped') and a.digest is null and a.drive_id is null and clock_timestamp()>=coalesce(a.stopped_at,a.capture_ends_at)+interval '2 minutes' then
   update workspace_meet_private.attempts set phase='failed' where event_id=ev and attempt_id=att returning * into a;
   reason='processing_expired';
 end if;
 if a.phase='failed' and reason is null then reason=case when not a.worker_ready then 'worker_not_ready' else 'not_saved' end;end if;
 return jsonb_build_object('attemptId',att,'phase',case when a.phase='capturing' and not a.worker_ready then 'awaiting'
   when a.phase in ('reserved','submitting') then 'awaiting' else a.phase end,
   'driveId',case when a.phase='saved' then a.drive_id else null end,'reason',reason,
   'expiresAt',floor(extract(epoch from a.capture_ends_at)*1000)::bigint);
end $$;
revoke all on function public.setu_workspace_meet_transcript_result_v3(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.setu_workspace_meet_transcript_result_v3(uuid,uuid,uuid,uuid) to service_role;

create or replace function public.setu_workspace_meet_transcript_abandon_v3(ev uuid,org uuid,actor uuid,att uuid,run uuid,roomname text,roomsid text)
returns boolean language plpgsql security definer set search_path='' as $$
declare e public.calendar_events%rowtype;r workspace_meet_private.rooms%rowtype;
begin
 select * into e from public.calendar_events where id=ev and organization_id=org and owner_user_id=actor for update;
 if not found or e.mail_private is distinct from true or e.meeting_provider<>'custom'
    or e.meeting_metadata->>'setu_meet_v3' is distinct from 'true'
    or not workspace_meet_private.mail_eligible(org,actor) then return false;end if;
 select * into r from workspace_meet_private.rooms where event_id=ev and organization_id=org and owner_id=actor for update;
 if not found then return false;end if;
 -- A worker exiting before saving cannot invent a success or alter a
 -- saved/partially committed object. Keep digest-bound finalization intact.
 update workspace_meet_private.attempts set phase='failed'
 where event_id=ev and attempt_id=att and room_revision=r.revision and worker_run=run
   and room_name=roomname and room_sid=roomsid and phase in ('capturing','stopping','stopped')
   and digest is null and drive_id is null;
 return found;
end $$;
revoke all on function public.setu_workspace_meet_transcript_abandon_v3(uuid,uuid,uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.setu_workspace_meet_transcript_abandon_v3(uuid,uuid,uuid,uuid,uuid,text,text) to service_role;
