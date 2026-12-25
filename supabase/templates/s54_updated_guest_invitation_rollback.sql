-- Only roll back before updated invitations are sent; preserve aliases after release to avoid invalidating delivered links.
begin;
CREATE OR REPLACE FUNCTION public.setu_workspace_meet_guest_v3(ev uuid, op text, proof text, data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;
drop function public.setu_workspace_meet_update_invite_v3(uuid,uuid,uuid,uuid,integer,text);
drop table workspace_meet_private.invitation_aliases;
commit;
