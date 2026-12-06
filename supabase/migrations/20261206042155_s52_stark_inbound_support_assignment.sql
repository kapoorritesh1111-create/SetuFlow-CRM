-- Preserve current IndiaMART and Interakt routing. Exclude Support as an owner, not an actor.
-- No row backfill or ownership changes on migration.

CREATE OR REPLACE FUNCTION public.assign_stark_inbound_sales_owner()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare v_choice record; v_provider text := lower(coalesce(new.source_provider,'')); v_interakt_name text;
begin
 if new.organization_id <> 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid or v_provider not in ('interakt','indiamart') then return new; end if;
 if new.setu_assigned_user_id is not null or new.setu_assigned_invitation_id is not null or nullif(btrim(new.setu_assigned_email),'') is not null then return new; end if;
 if v_provider='indiamart' then
  select om.user_id,lower(p.email) email,coalesce(nullif(p.full_name,''),p.email) display_name into v_choice
  from public.organization_members om join public.profiles p on p.id=om.user_id
  join public.user_roles ur on ur.organization_member_id=om.id join public.roles r on r.id=ur.role_id
  where om.organization_id=new.organization_id and om.is_active
    and om.is_internal_support is not true
    and lower(btrim(coalesce(p.full_name,''))) not like 'support@%'
    and lower(p.email)='anita.singh@starkpackmate.com'
   and lower(r.name) in ('sales','field_sales') limit 1;
  if v_choice.user_id is null then return new; end if;
  new.setu_assignment_origin:='indiamart';
 else
  v_interakt_name:=lower(regexp_replace(btrim(coalesce(new.interakt_assignee_name,'')),'[[:space:]]+',' ','g'));
  if v_interakt_name<>'' then
   select om.user_id,lower(p.email) email,coalesce(nullif(p.full_name,''),p.email) display_name into v_choice
   from public.organization_members om join public.profiles p on p.id=om.user_id
   join public.user_roles ur on ur.organization_member_id=om.id join public.roles r on r.id=ur.role_id
   where om.organization_id=new.organization_id and om.is_active and lower(r.name) in ('sales','field_sales')
    and lower(btrim(p.email)) not like 'support@%'
    and om.is_internal_support is not true
    and lower(btrim(coalesce(p.full_name,''))) not like 'support@%'
    and (v_interakt_name=lower(regexp_replace(btrim(coalesce(p.full_name,'')),'[[:space:]]+',' ','g'))
      or v_interakt_name=lower(p.email)
      or (v_interakt_name='simran simran' and lower(p.email)='cse@starkpackmate.com'))
   order by p.full_name limit 1;
   if v_choice.user_id is null then return new; end if;
   new.setu_assignment_origin:='interakt';
  else
   -- Serialize concurrent assignments to avoid repeatedly choosing the same low-count user.
   perform pg_advisory_xact_lock(547827, 1001);
   with eligible as (
    select distinct om.user_id,lower(p.email) email,coalesce(nullif(p.full_name,''),p.email) display_name,
      coalesce(cp.last_seen_at>=now()-interval '120 seconds' and lower(coalesce(cp.status,'online'))='online',false) online
    from public.organization_members om join public.profiles p on p.id=om.user_id
    join public.user_roles ur on ur.organization_member_id=om.id join public.roles r on r.id=ur.role_id
    left join public.chat_presence cp on cp.user_id=om.user_id and cp.organization_id=om.organization_id
    where om.organization_id=new.organization_id and om.is_active and lower(r.name)='sales'
      and lower(btrim(p.email)) not like 'support@%'
    and om.is_internal_support is not true
    and lower(btrim(coalesce(p.full_name,''))) not like 'support@%'
   ), pool as (
    select * from eligible where online or not exists(select 1 from eligible where online)
   )
   select pool.user_id,pool.email,pool.display_name into v_choice
   from pool
   left join lateral (
     select count(*) as assigned_count from public.lead_intake_staging s
     where s.organization_id=new.organization_id and s.source_provider='interakt'
       and s.setu_assigned_user_id=pool.user_id and s.setu_assignment_origin='setu_auto'
       and s.created_at >= now()-interval '7 days'
   ) load on true
   order by load.assigned_count asc, pool.email asc limit 1;
   if v_choice.user_id is null then return new; end if;
   new.setu_assignment_origin:='setu_auto';
  end if;
 end if;
 new.setu_assigned_user_id:=v_choice.user_id;
 new.setu_assigned_invitation_id:=null;
 new.setu_assigned_email:=v_choice.email;
 new.setu_assigned_name:=v_choice.display_name;
 new.setu_assigned_at:=coalesce(new.setu_assigned_at,now());
 return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.resolve_stark_inbound_assignment_for_member()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare v_email text;v_name text;
begin
 if new.organization_id <> 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
   or new.is_active is not true or new.is_internal_support is true then return new; end if;
 select lower(p.email),coalesce(nullif(p.full_name,''),p.email)
 into v_email,v_name from public.profiles p where p.id=new.user_id;
 if nullif(btrim(v_email),'') is null or lower(btrim(v_email)) like 'support@%'
   or lower(btrim(coalesce(v_name,''))) like 'support@%' then return new; end if;
 update public.lead_intake_staging s
 set setu_assigned_user_id=new.user_id,
     setu_assigned_name=coalesce(v_name,s.setu_assigned_name),
     setu_assigned_at=coalesce(s.setu_assigned_at,now())
 where s.organization_id=new.organization_id
   and s.setu_assigned_user_id is null
   and s.qualified_lead_id is null
   and s.setu_assignment_origin is distinct from 'manual'
   and lower(s.setu_assigned_email)=v_email
   and not exists(select 1 from public.audit_logs a
       where a.organization_id=s.organization_id and a.entity_id=s.id
         and a.action='inbound_lead_reassigned');
 return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.sync_stark_interakt_owner_on_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_name text;
  v_choice record;
  v_linked_owner uuid;
BEGIN
  IF NEW.organization_id <> 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
     OR lower(coalesce(NEW.source_provider,'')) <> 'interakt'
     OR (NEW.setu_assignment_origin IS NOT NULL AND NEW.setu_assignment_origin NOT IN ('interakt','setu_auto'))
     OR OLD.setu_assignment_origin = 'manual'
  THEN RETURN NEW; END IF;

  -- Audit protects legacy manual overrides that were accidentally labeled interakt.
  IF EXISTS (
    SELECT 1 FROM public.audit_logs a
    WHERE a.organization_id = NEW.organization_id AND a.entity_id = NEW.id
      AND a.action = 'inbound_lead_reassigned'
  ) THEN RETURN NEW; END IF;

  -- A qualified CRM lead can only follow the provider when it still has
  -- the same owner as staging and has no explicit CRM reassignment history.
  IF NEW.qualified_lead_id IS NOT NULL THEN
    IF NEW.qualified_lead_id IS DISTINCT FROM OLD.qualified_lead_id THEN RETURN NEW; END IF;
    SELECT l.owner_user_id INTO v_linked_owner FROM public.leads l
      WHERE l.id=NEW.qualified_lead_id AND l.organization_id=NEW.organization_id;
    IF NOT FOUND OR v_linked_owner IS DISTINCT FROM OLD.setu_assigned_user_id
      OR EXISTS(SELECT 1 FROM public.lead_assignment_history h WHERE h.lead_id=NEW.qualified_lead_id)
      OR EXISTS(SELECT 1 FROM public.audit_logs a
                WHERE a.organization_id=NEW.organization_id AND a.entity_id=NEW.qualified_lead_id
                  AND a.action ILIKE '%assign%')
    THEN RETURN NEW; END IF;
  END IF;

  v_name := lower(regexp_replace(btrim(coalesce(NEW.interakt_assignee_name,'')),
                                 '[[:space:]]+', ' ', 'g'));
  IF v_name = '' THEN RETURN NEW; END IF;

  SELECT om.user_id, lower(p.email) AS email,
         coalesce(nullif(p.full_name,''),p.email) AS display_name
  INTO v_choice
  FROM public.organization_members om
  JOIN public.profiles p ON p.id = om.user_id
  JOIN public.user_roles ur ON ur.organization_member_id = om.id
  JOIN public.roles r ON r.id = ur.role_id
  WHERE om.organization_id = NEW.organization_id AND om.is_active
    AND om.is_internal_support IS NOT TRUE
    AND lower(r.name) IN ('sales','field_sales')
    AND lower(btrim(p.email)) NOT LIKE 'support@%'
    AND lower(btrim(coalesce(p.full_name,''))) NOT LIKE 'support@%'
    AND (
      v_name = lower(regexp_replace(btrim(coalesce(p.full_name,'')), '[[:space:]]+', ' ', 'g'))
      OR v_name = lower(p.email)
      OR (v_name = 'simran simran' AND lower(p.email) = 'cse@starkpackmate.com')
    )
  ORDER BY p.full_name LIMIT 1;

  IF v_choice.user_id IS NULL OR v_choice.user_id = NEW.setu_assigned_user_id THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.audit_logs (organization_id,entity_type,entity_id,action,payload)
  VALUES (NEW.organization_id,'lead_intake_staging',NEW.id,'interakt_owner_synced',
          jsonb_build_object('previous_user_id',NEW.setu_assigned_user_id,
                             'next_user_id',v_choice.user_id,
                             'provider_assignee',NEW.interakt_assignee_name,
                             'source','stark_p0_20261113',
                             'previous_origin',NEW.setu_assignment_origin));

  IF NEW.qualified_lead_id IS NOT NULL THEN
    UPDATE public.leads l SET owner_user_id=v_choice.user_id,updated_at=now()
    WHERE l.id=NEW.qualified_lead_id AND l.organization_id=NEW.organization_id
      AND l.owner_user_id=OLD.setu_assigned_user_id;
    IF NOT FOUND THEN RETURN NEW; END IF;
    INSERT INTO public.audit_logs(organization_id,entity_type,entity_id,action,payload)
    VALUES (NEW.organization_id,'leads',NEW.qualified_lead_id,
            'interakt_owner_synced_qualified',
            jsonb_build_object('from_user_id',OLD.setu_assigned_user_id,
                               'to_user_id',v_choice.user_id,'staging_id',NEW.id,
                               'provider_assignee',NEW.interakt_assignee_name,
                               'source','stark_p0_20261113'));
  END IF;

  NEW.setu_assigned_user_id := v_choice.user_id;
  NEW.setu_assigned_invitation_id := NULL;
  NEW.setu_assigned_email := v_choice.email;
  NEW.setu_assigned_name := v_choice.display_name;
  NEW.setu_assigned_at := now();
  NEW.setu_assignment_origin := 'interakt';
  RETURN NEW;
END;
$function$;

-- Catch explicit assignments from imports or future code without touching existing rows.
create function public.prevent_stark_inbound_support_assignment()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.organization_id <> 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
    or lower(coalesce(new.source_provider,'')) not in ('interakt','indiamart') then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if (new.organization_id,new.source_provider,new.setu_assigned_user_id,new.setu_assigned_invitation_id,new.setu_assigned_email,new.setu_assigned_name)
      is not distinct from
      (old.organization_id,old.source_provider,old.setu_assigned_user_id,old.setu_assigned_invitation_id,old.setu_assigned_email,old.setu_assigned_name) then
      return new;
    end if;
  end if;
  if lower(btrim(coalesce(new.setu_assigned_email,''))) like 'support@%'
    or lower(btrim(coalesce(new.setu_assigned_name,''))) like 'support@%'
    or exists (
      select 1 from public.organization_members om
      left join public.profiles p on p.id = om.user_id
      where om.organization_id = new.organization_id and om.user_id = new.setu_assigned_user_id
        and (om.is_internal_support is true
          or lower(btrim(coalesce(p.email,''))) like 'support@%'
          or lower(btrim(coalesce(p.full_name,''))) like 'support@%')
    )
    or exists (
      select 1 from public.organization_invitations oi
      where oi.organization_id = new.organization_id and oi.id = new.setu_assigned_invitation_id
        and (lower(btrim(coalesce(oi.email,''))) like 'support@%'
          or lower(btrim(coalesce(oi.metadata -> 'invitee' ->> 'full_name',''))) like 'support@%')
    )
  then
    raise exception 'Incoming inquiries cannot be assigned to Support.' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.prevent_stark_inbound_support_assignment() from public, anon, authenticated;
create trigger zz_prevent_stark_inbound_support_assignment
  before insert or update on public.lead_intake_staging
  for each row execute function public.prevent_stark_inbound_support_assignment();
