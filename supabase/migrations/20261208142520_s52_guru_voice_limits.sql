begin;

-- Only ephemeral throttling metadata. Audio and transcript bytes never enter the database.
create table public.stark_guru_voice_attempts (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  audio_hash text not null check(audio_hash ~ '^[a-f0-9]{64}$'),
  attempted_at timestamptz not null default now(),
  primary key(organization_id,user_id,audio_hash,attempted_at),
  constraint stark_guru_voice_attempts_stark_only
    check(organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid)
);
create index stark_guru_voice_attempts_by_time
  on public.stark_guru_voice_attempts(organization_id,attempted_at);
alter table public.stark_guru_voice_attempts enable row level security;
alter table public.stark_guru_voice_attempts force row level security;
revoke all on public.stark_guru_voice_attempts from public,anon,authenticated,service_role;
grant insert,select,delete on public.stark_guru_voice_attempts to service_role;

-- Service-role only; the route checks publication permission before calling.
-- One organization lock keeps exact caps and duplicate checks correct across servers.
create function public.reserve_stark_guru_voice_attempt(p_organization_id uuid,p_user_id uuid,p_audio_hash text)
returns text language plpgsql security invoker set search_path='' as $$
declare request_time timestamptz;
begin
  if p_organization_id is distinct from 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
    or p_user_id is null or p_audio_hash is null or p_audio_hash !~ '^[a-f0-9]{64}$'
    or not exists(
      select 1 from public.organization_members member
      where member.organization_id=p_organization_id and member.user_id=p_user_id
      and member.is_active is true and member.is_internal_support is false
    )
    then return 'not_allowed'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('stark-guru-voice:'||p_organization_id::text,0));
  request_time := pg_catalog.clock_timestamp();
  delete from public.stark_guru_voice_attempts
    where organization_id=p_organization_id and attempted_at<=request_time-interval '24 hours';

  if exists (
    select 1 from public.stark_guru_voice_attempts
    where organization_id=p_organization_id and user_id=p_user_id and audio_hash=p_audio_hash
      and attempted_at>request_time-interval '90 seconds'
  ) then return 'duplicate'; end if;

  if (
    select count(*) from public.stark_guru_voice_attempts where organization_id=p_organization_id
  ) >=30 or (
    select count(*) from public.stark_guru_voice_attempts where organization_id=p_organization_id and user_id=p_user_id
  ) >=8 then return 'limited'; end if;

  insert into public.stark_guru_voice_attempts(organization_id,user_id,audio_hash,attempted_at)
    values(p_organization_id,p_user_id,p_audio_hash,request_time);
  return 'reserved';
end $$;
revoke all on function public.reserve_stark_guru_voice_attempt(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.reserve_stark_guru_voice_attempt(uuid,uuid,text) to service_role;

notify pgrst, 'reload schema';
commit;
