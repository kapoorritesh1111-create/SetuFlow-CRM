-- Keep reassignment reopened contacts in the shared queue and make the pending filter reflect SETU ownership, not historical provider evidence.
DO $guard$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid='public.enforce_stark_active_inbound_team()'::regprocedure AND md5(prosrc)='569810fd77034ae4da7ba1dfbe5f28d9') THEN RAISE EXCEPTION 'Unexpected inbound guard'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION public.enforce_stark_active_inbound_team()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
 IF NEW.organization_id <> 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid OR lower(coalesce(NEW.source_provider,'')) NOT IN ('interakt','indiamart') OR NEW.qualified_lead_id IS NOT NULL THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND (NEW.setu_assigned_user_id,NEW.setu_assigned_invitation_id,NEW.setu_assigned_email) IS NOT DISTINCT FROM (OLD.setu_assigned_user_id,OLD.setu_assigned_invitation_id,OLD.setu_assigned_email) THEN
   -- A dormant inquiry may reopen long after an employee moved to Field Sales.
   IF NEW.setu_assigned_user_id IN ('1934b1d7-af8e-4f0a-9bf2-b74fc7345c8b'::uuid,'945f7072-4e24-45a7-9eb3-06f97b205d78'::uuid)
    AND NEW.bad_inquiry_at IS NULL AND NOT coalesce(NEW.sales_queue_suppressed,false)
    AND lower(coalesce(NEW.intake_status,'')) NOT IN ('qualified','converted','duplicate','existing_customer','not_relevant','ignored','archived','closed') THEN
     INSERT INTO public.audit_logs(organization_id,entity_type,entity_id,action,payload)
      VALUES(NEW.organization_id,'lead_intake_staging',NEW.id,'inbound_assignment_released_to_shared_queue',
       jsonb_build_object('previous_user_id',OLD.setu_assigned_user_id,'previous_email',OLD.setu_assigned_email,'previous_name',OLD.setu_assigned_name,
        'previous_assigned_at',OLD.setu_assigned_at,'previous_origin',OLD.setu_assignment_origin,'reason','field_sales_inquiry_reopened','provider_snapshot_preserved',true));
     NEW.setu_assigned_user_id:=NULL; NEW.setu_assigned_invitation_id:=NULL; NEW.setu_assigned_email:=NULL; NEW.setu_assigned_name:=NULL; NEW.setu_assigned_at:=NULL; NEW.setu_assignment_origin:=NULL;
   END IF;
   RETURN NEW;
 END IF;
 IF NEW.setu_assigned_user_id IS NOT NULL AND (NEW.setu_assigned_user_id NOT IN ('4898db58-98ec-487f-a11f-15e2ed30d102'::uuid,'f5f75158-493a-4827-8b6c-721d440ebd85'::uuid) OR NOT EXISTS (
  SELECT 1 FROM public.organization_members m JOIN public.user_roles ur ON ur.organization_member_id=m.id JOIN public.roles r ON r.id=ur.role_id
  WHERE m.organization_id=NEW.organization_id AND m.user_id=NEW.setu_assigned_user_id AND m.is_active AND m.is_internal_support IS NOT TRUE AND lower(r.name)='sales' AND (r.organization_id IS NULL OR r.organization_id=m.organization_id))) THEN
   RAISE EXCEPTION 'Active inbound inquiries can only be assigned to Anita or Simran.' USING ERRCODE='23514';
 END IF;
 IF NEW.setu_assigned_invitation_id IS NOT NULL OR (NEW.setu_assigned_user_id IS NULL AND nullif(trim(NEW.setu_assigned_email),'') IS NOT NULL) THEN
   RAISE EXCEPTION 'Active inbound inquiries require a current Sales user.' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $function$
;
DO $patch$
DECLARE old_def text; new_def text;
BEGIN
 SELECT pg_get_functiondef(oid) INTO old_def FROM pg_proc WHERE oid='public.stark_inbound_workspace_action_page(uuid,uuid,text,text,text,text,text,text,integer,integer,text,text,boolean)'::regprocedure AND md5(prosrc)='26b668bab29a0a237b6cac6abb9d48a3';
 IF old_def IS NULL THEN RAISE EXCEPTION 'Unexpected action page definition'; END IF;
 new_def:=replace(old_def, $old$nullif(btrim(a.interakt_assignee_name),'') is null$old$, $new$nullif(btrim(a.setu_assigned_name),'') is null$new$);
 IF new_def=old_def THEN RAISE EXCEPTION 'Expected pending ownership predicate missing'; END IF;
 EXECUTE new_def;
END $patch$;


-- A shared-queue claim is provisional until a newer verified Interakt owner arrives.
DO $guard$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid='public.claim_stark_shared_inbound_inquiry(uuid,uuid,uuid)'::regprocedure AND md5(prosrc)='cf7b9374b8d7d397a0866faca25cc9f8') THEN RAISE EXCEPTION 'Unexpected claim definition'; END IF; END $guard$;
CREATE OR REPLACE FUNCTION public.claim_stark_shared_inbound_inquiry(p_organization_id uuid, p_intake_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_email text; v_name text; v_id uuid;
BEGIN
 IF p_organization_id <> 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid OR p_user_id NOT IN ('4898db58-98ec-487f-a11f-15e2ed30d102'::uuid,'f5f75158-493a-4827-8b6c-721d440ebd85'::uuid) THEN RETURN false; END IF;
 SELECT p.email,coalesce(nullif(p.full_name,''),p.email) INTO v_email,v_name FROM public.organization_members m JOIN public.user_roles ur ON ur.organization_member_id=m.id JOIN public.roles r ON r.id=ur.role_id JOIN public.profiles p ON p.id=m.user_id
 WHERE m.organization_id=p_organization_id AND m.user_id=p_user_id AND m.is_active AND m.is_internal_support IS NOT TRUE AND lower(r.name)='sales' AND (r.organization_id IS NULL OR r.organization_id=m.organization_id) LIMIT 1;
 IF v_email IS NULL THEN RETURN false; END IF;
 UPDATE public.lead_intake_staging SET setu_assigned_user_id=p_user_id,setu_assigned_email=v_email,setu_assigned_name=v_name,setu_assigned_at=now(),setu_assignment_origin=NULL,updated_at=now()
 WHERE organization_id=p_organization_id AND id=p_intake_id AND lower(source_provider) IN ('interakt','indiamart') AND qualified_lead_id IS NULL AND bad_inquiry_at IS NULL AND NOT coalesce(sales_queue_suppressed,false)
 AND lower(coalesce(intake_status,'')) NOT IN ('qualified','converted','duplicate','existing_customer','not_relevant','ignored','archived','closed')
 AND setu_assigned_user_id IS NULL AND setu_assigned_invitation_id IS NULL AND nullif(trim(setu_assigned_email),'') IS NULL RETURNING id INTO v_id;
 IF v_id IS NULL THEN RETURN false; END IF;
 INSERT INTO public.audit_logs(organization_id,entity_type,entity_id,actor_user_id,action,payload)
 VALUES (p_organization_id,'lead_intake_staging',v_id,p_user_id,'inbound_shared_claimed',jsonb_build_object('next_user_id',p_user_id,'source','shared_inbound_claim'));
 RETURN true;
END $function$
;

