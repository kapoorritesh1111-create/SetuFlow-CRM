-- Separate Stark's inbound team visibility from permanent CRM lead ownership.
-- Does not alter qualified Lead ownership or any other organization.
DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid='public.assign_stark_inbound_sales_owner()'::regprocedure AND md5(prosrc)='10f2b1e4ea65c681888451f67bb4fd4f') THEN RAISE EXCEPTION 'Unexpected live assign_stark_inbound_sales_owner definition'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid='public.resolve_stark_inbound_assignment_for_member()'::regprocedure AND md5(prosrc)='79583044a109cf9942ba71b816260fe8') THEN RAISE EXCEPTION 'Unexpected live resolve_stark_inbound_assignment_for_member definition'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid='public.sync_stark_interakt_owner_on_change()'::regprocedure AND md5(prosrc)='a0fe014cf4a76b0bf46e4acd7da8a9ba') THEN RAISE EXCEPTION 'Unexpected live sync_stark_interakt_owner_on_change definition'; END IF;
END $guard$;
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
   and lower(r.name)='sales' and om.user_id in ('4898db58-98ec-487f-a11f-15e2ed30d102'::uuid,'f5f75158-493a-4827-8b6c-721d440ebd85'::uuid) and (r.organization_id is null or r.organization_id=new.organization_id) limit 1;
  if v_choice.user_id is null then return new; end if;
  new.setu_assignment_origin:='indiamart';
 else
  v_interakt_name:=lower(regexp_replace(btrim(coalesce(new.interakt_assignee_name,'')),'[[:space:]]+',' ','g'));
  if v_interakt_name<>'' then
   select om.user_id,lower(p.email) email,coalesce(nullif(p.full_name,''),p.email) display_name into v_choice
   from public.organization_members om join public.profiles p on p.id=om.user_id
   join public.user_roles ur on ur.organization_member_id=om.id join public.roles r on r.id=ur.role_id
   where om.organization_id=new.organization_id and om.is_active and lower(r.name)='sales' and om.user_id in ('4898db58-98ec-487f-a11f-15e2ed30d102'::uuid,'f5f75158-493a-4827-8b6c-721d440ebd85'::uuid) and (r.organization_id is null or r.organization_id=new.organization_id)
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
   -- Missing provider evidence is pending, never a personal allocation.
   return new;
  end if;
 end if;
 new.setu_assigned_user_id:=v_choice.user_id;
 new.setu_assigned_invitation_id:=null;
 new.setu_assigned_email:=v_choice.email;
 new.setu_assigned_name:=v_choice.display_name;
 new.setu_assigned_at:=coalesce(new.setu_assigned_at,now());
 return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.resolve_stark_inbound_assignment_for_member()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare v_email text;v_name text;
begin
 if new.organization_id <> 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
   or new.is_active is not true or new.is_internal_support is true
   or new.user_id not in ('4898db58-98ec-487f-a11f-15e2ed30d102'::uuid,'f5f75158-493a-4827-8b6c-721d440ebd85'::uuid) or not exists (select 1 from public.user_roles ur join public.roles r on r.id=ur.role_id where ur.organization_member_id=new.id and lower(r.name)='sales' and (r.organization_id is null or r.organization_id=new.organization_id)) then return new; end if;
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
$function$
;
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

  IF NEW.interakt_assignee_name IS NOT DISTINCT FROM OLD.interakt_assignee_name
     AND NEW.interakt_owner_observed_at IS NOT DISTINCT FROM OLD.interakt_owner_observed_at THEN RETURN NEW; END IF;

  -- Audit protects legacy manual overrides that were accidentally labeled interakt.
  IF EXISTS (
    SELECT 1 FROM public.audit_logs a
    WHERE a.organization_id = NEW.organization_id AND a.entity_id = NEW.id
      AND a.action = 'inbound_lead_reassigned'
  ) THEN RETURN NEW; END IF;

  -- Never auto-reassign a qualified CRM lead. Preserve provider metadata only.
  IF NEW.qualified_lead_id IS NOT NULL THEN RETURN NEW; END IF;


  -- Ignore sparse or stale refreshes: a known owner must not be erased.
  IF OLD.interakt_owner_observed_at IS NOT NULL AND
     (NEW.interakt_owner_observed_at IS NULL OR NEW.interakt_owner_observed_at < OLD.interakt_owner_observed_at
      OR (NEW.interakt_owner_observed_at = OLD.interakt_owner_observed_at AND NEW.interakt_assignee_name IS DISTINCT FROM OLD.interakt_assignee_name)) THEN
    NEW.interakt_assignee_name := OLD.interakt_assignee_name;
    NEW.interakt_owner_observed_at := OLD.interakt_owner_observed_at;
    RETURN NEW;
  END IF;
  IF nullif(btrim(coalesce(NEW.interakt_assignee_name,'')), '') IS NULL THEN
    NEW.interakt_assignee_name := OLD.interakt_assignee_name;
    NEW.interakt_owner_observed_at := OLD.interakt_owner_observed_at;
    RETURN NEW;
  END IF;
  IF NEW.interakt_assignee_name IS NOT DISTINCT FROM OLD.interakt_assignee_name
     AND NEW.interakt_owner_observed_at IS NOT DISTINCT FROM OLD.interakt_owner_observed_at THEN RETURN NEW; END IF;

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
    AND lower(r.name)='sales' and om.user_id in ('4898db58-98ec-487f-a11f-15e2ed30d102'::uuid,'f5f75158-493a-4827-8b6c-721d440ebd85'::uuid)
    AND (r.organization_id IS NULL OR r.organization_id=NEW.organization_id)
    AND lower(btrim(p.email)) NOT LIKE 'support@%'
    AND lower(btrim(coalesce(p.full_name,''))) NOT LIKE 'support@%'
    AND (
      v_name = lower(regexp_replace(btrim(coalesce(p.full_name,'')), '[[:space:]]+', ' ', 'g'))
      OR v_name = lower(p.email)
      OR (v_name = 'simran simran' AND lower(p.email) = 'cse@starkpackmate.com')
    )
  ORDER BY p.full_name LIMIT 1;

  IF v_choice.user_id IS NULL THEN RETURN NEW; END IF;
  IF v_choice.user_id = NEW.setu_assigned_user_id THEN
    NEW.setu_assignment_origin := 'interakt';
    RETURN NEW;
  END IF;

  INSERT INTO public.audit_logs (organization_id,entity_type,entity_id,action,payload)
  VALUES (NEW.organization_id,'lead_intake_staging',NEW.id,'interakt_owner_synced',
          jsonb_build_object('previous_user_id',NEW.setu_assigned_user_id,
                             'next_user_id',v_choice.user_id,
                             'provider_assignee',NEW.interakt_assignee_name,
                             'source','stark_p0_20261113',
                             'previous_origin',NEW.setu_assignment_origin));


  NEW.setu_assigned_user_id := v_choice.user_id;
  NEW.setu_assigned_invitation_id := NULL;
  NEW.setu_assigned_email := v_choice.email;
  NEW.setu_assigned_name := v_choice.display_name;
  NEW.setu_assigned_at := now();
  NEW.setu_assignment_origin := 'interakt';
  RETURN NEW;
END;
$function$
;

CREATE POLICY stark_shared_active_inbound_select ON public.lead_intake_staging AS PERMISSIVE FOR SELECT TO authenticated
USING (organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid AND lower(source_provider) IN ('interakt','indiamart') AND qualified_lead_id IS NULL
 AND NOT coalesce(sales_queue_suppressed,false) AND bad_inquiry_at IS NULL
 AND lower(coalesce(intake_status,'')) NOT IN ('qualified','converted','duplicate','existing_customer','not_relevant','ignored','archived','closed')
 AND (select auth.uid()) IN ('4898db58-98ec-487f-a11f-15e2ed30d102'::uuid,'f5f75158-493a-4827-8b6c-721d440ebd85'::uuid)
 AND EXISTS (SELECT 1 FROM public.organization_members m JOIN public.user_roles ur ON ur.organization_member_id=m.id JOIN public.roles r ON r.id=ur.role_id
  WHERE m.organization_id=lead_intake_staging.organization_id AND m.user_id=(select auth.uid()) AND m.is_active AND m.is_internal_support IS NOT TRUE
    AND lower(r.name)='sales' AND (r.organization_id IS NULL OR r.organization_id=m.organization_id)));
-- Prevent new active inbound assignments to field sales or unrelated users. Existing historical records remain untouched.
CREATE OR REPLACE FUNCTION public.enforce_stark_active_inbound_team() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $fn$
BEGIN
 IF NEW.organization_id <> 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid OR lower(coalesce(NEW.source_provider,'')) NOT IN ('interakt','indiamart') OR NEW.qualified_lead_id IS NOT NULL THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND (NEW.setu_assigned_user_id,NEW.setu_assigned_invitation_id,NEW.setu_assigned_email) IS NOT DISTINCT FROM (OLD.setu_assigned_user_id,OLD.setu_assigned_invitation_id,OLD.setu_assigned_email) THEN RETURN NEW; END IF;
 IF NEW.setu_assigned_user_id IS NOT NULL AND (NEW.setu_assigned_user_id NOT IN ('4898db58-98ec-487f-a11f-15e2ed30d102'::uuid,'f5f75158-493a-4827-8b6c-721d440ebd85'::uuid) OR NOT EXISTS (
  SELECT 1 FROM public.organization_members m JOIN public.user_roles ur ON ur.organization_member_id=m.id JOIN public.roles r ON r.id=ur.role_id
  WHERE m.organization_id=NEW.organization_id AND m.user_id=NEW.setu_assigned_user_id AND m.is_active AND m.is_internal_support IS NOT TRUE AND lower(r.name)='sales' AND (r.organization_id IS NULL OR r.organization_id=m.organization_id))) THEN
   RAISE EXCEPTION 'Active inbound inquiries can only be assigned to Anita or Simran.' USING ERRCODE='23514';
 END IF;
 IF NEW.setu_assigned_invitation_id IS NOT NULL OR (NEW.setu_assigned_user_id IS NULL AND nullif(trim(NEW.setu_assigned_email),'') IS NOT NULL) THEN
   RAISE EXCEPTION 'Active inbound inquiries require a current Sales user.' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER zz_stark_active_inbound_team BEFORE INSERT OR UPDATE ON public.lead_intake_staging FOR EACH ROW EXECUTE FUNCTION public.enforce_stark_active_inbound_team();
REVOKE ALL ON FUNCTION public.enforce_stark_active_inbound_team() FROM PUBLIC,anon,authenticated;

-- Explicit claim of an active, currently ownerless inquiry (never another salesperson's inquiry).
CREATE OR REPLACE FUNCTION public.claim_stark_shared_inbound_inquiry(p_organization_id uuid,p_intake_id uuid,p_user_id uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $fn$
DECLARE v_email text; v_name text; v_id uuid;
BEGIN
 IF p_organization_id <> 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid OR p_user_id NOT IN ('4898db58-98ec-487f-a11f-15e2ed30d102'::uuid,'f5f75158-493a-4827-8b6c-721d440ebd85'::uuid) THEN RETURN false; END IF;
 SELECT p.email,coalesce(nullif(p.full_name,''),p.email) INTO v_email,v_name FROM public.organization_members m JOIN public.user_roles ur ON ur.organization_member_id=m.id JOIN public.roles r ON r.id=ur.role_id JOIN public.profiles p ON p.id=m.user_id
 WHERE m.organization_id=p_organization_id AND m.user_id=p_user_id AND m.is_active AND m.is_internal_support IS NOT TRUE AND lower(r.name)='sales' AND (r.organization_id IS NULL OR r.organization_id=m.organization_id) LIMIT 1;
 IF v_email IS NULL THEN RETURN false; END IF;
 UPDATE public.lead_intake_staging SET setu_assigned_user_id=p_user_id,setu_assigned_email=v_email,setu_assigned_name=v_name,setu_assigned_at=now(),setu_assignment_origin='manual',updated_at=now()
 WHERE organization_id=p_organization_id AND id=p_intake_id AND lower(source_provider) IN ('interakt','indiamart') AND qualified_lead_id IS NULL AND bad_inquiry_at IS NULL AND NOT coalesce(sales_queue_suppressed,false)
 AND lower(coalesce(intake_status,'')) NOT IN ('qualified','converted','duplicate','existing_customer','not_relevant','ignored','archived','closed')
 AND setu_assigned_user_id IS NULL AND setu_assigned_invitation_id IS NULL AND nullif(trim(setu_assigned_email),'') IS NULL RETURNING id INTO v_id;
 IF v_id IS NULL THEN RETURN false; END IF;
 INSERT INTO public.audit_logs(organization_id,entity_type,entity_id,actor_user_id,action,payload)
 VALUES (p_organization_id,'lead_intake_staging',v_id,p_user_id,'inbound_lead_reassigned',jsonb_build_object('next_user_id',p_user_id,'source','shared_inbound_claim'));
 RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION public.claim_stark_shared_inbound_inquiry(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_stark_shared_inbound_inquiry(uuid,uuid,uuid) TO service_role;


-- Field Sales cannot access IndiaMART inbound staging via direct APIs either.
CREATE POLICY stark_field_sales_indiamart_select_restrict ON public.lead_intake_staging AS RESTRICTIVE FOR SELECT TO authenticated
USING (NOT (organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid AND lower(source_provider)='indiamart'
  AND EXISTS (SELECT 1 FROM public.organization_members m JOIN public.user_roles ur ON ur.organization_member_id=m.id JOIN public.roles r ON r.id=ur.role_id
    WHERE m.organization_id=lead_intake_staging.organization_id AND m.user_id=(select auth.uid()) AND m.is_active AND lower(r.name)='field_sales')));
CREATE POLICY stark_field_sales_indiamart_update_restrict ON public.lead_intake_staging AS RESTRICTIVE FOR UPDATE TO authenticated
USING (NOT (organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid AND lower(source_provider)='indiamart'
  AND EXISTS (SELECT 1 FROM public.organization_members m JOIN public.user_roles ur ON ur.organization_member_id=m.id JOIN public.roles r ON r.id=ur.role_id
    WHERE m.organization_id=lead_intake_staging.organization_id AND m.user_id=(select auth.uid()) AND m.is_active AND lower(r.name)='field_sales')))
WITH CHECK (NOT (organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid AND lower(source_provider)='indiamart'
  AND EXISTS (SELECT 1 FROM public.organization_members m JOIN public.user_roles ur ON ur.organization_member_id=m.id JOIN public.roles r ON r.id=ur.role_id
    WHERE m.organization_id=lead_intake_staging.organization_id AND m.user_id=(select auth.uid()) AND m.is_active AND lower(r.name)='field_sales')));
