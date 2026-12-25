-- Additive first phase: no assignment changes until the staffed queue is live.
ALTER TABLE public.lead_intake_staging ADD COLUMN IF NOT EXISTS interakt_owner_observed_at timestamptz;
CREATE OR REPLACE FUNCTION public.stark_pending_interakt_assignment_page(
  p_organization_id uuid, p_viewer_id uuid, p_query text DEFAULT '', p_offset integer DEFAULT 0,
  p_limit integer DEFAULT 30, p_intake_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=public AS $$
DECLARE result jsonb;
BEGIN
  IF p_organization_id <> 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid OR NOT EXISTS (
    SELECT 1 FROM public.organization_members om
    JOIN public.user_roles ur ON ur.organization_member_id=om.id
    JOIN public.roles r ON r.id=ur.role_id AND (r.organization_id IS NULL OR r.organization_id=om.organization_id)
    WHERE om.organization_id=p_organization_id AND om.user_id=p_viewer_id AND om.is_active
      AND ((lower(r.name) IN ('owner','admin','manager'))
        OR (lower(r.name)='sales' AND om.is_internal_support IS NOT TRUE AND
          om.user_id IN ('4898db58-98ec-487f-a11f-15e2ed30d102'::uuid,'f5f75158-493a-4827-8b6c-721d440ebd85'::uuid)))
  ) THEN RAISE EXCEPTION 'Pending assignment access denied' USING ERRCODE='42501'; END IF;
  WITH eligible AS MATERIALIZED (
    SELECT s.id,s.contact_name,s.person_name,s.company_name,s.full_phone_number,s.packaging_type,
      s.quantity_text,s.dimensions_print,s.delivery_location,s.first_inquiry_at,s.last_inbound_at,
      s.created_at,s.setu_assigned_name,s.interakt_assignee_name,s.setu_assignment_origin
    FROM public.lead_intake_staging s
    WHERE s.organization_id=p_organization_id AND s.source_provider='interakt'
      AND s.qualified_lead_id IS NULL AND NOT coalesce(s.sales_queue_suppressed,false)
      AND lower(coalesce(s.intake_status,'')) NOT IN ('qualified','converted','duplicate','existing_customer','not_relevant','ignored','archived','closed')
      AND (
        ((s.setu_assigned_user_id IS NULL AND s.setu_assigned_invitation_id IS NULL AND nullif(trim(s.setu_assigned_email),'') IS NULL)
          AND (s.setu_assignment_origin IS NULL OR s.setu_assignment_origin IN ('setu_auto','interakt')))
        OR (s.setu_assignment_origin='setu_auto' AND nullif(trim(s.interakt_assignee_name),'') IS NULL)
      )
      AND NOT EXISTS (SELECT 1 FROM public.audit_logs a WHERE a.organization_id=s.organization_id AND a.entity_id=s.id AND a.action='inbound_lead_reassigned')
      AND (p_intake_id IS NULL OR s.id=p_intake_id)
      AND (p_intake_id IS NOT NULL OR nullif(trim(p_query),'') IS NULL OR
        position(lower(left(trim(p_query),80)) in lower(concat_ws(' ',s.contact_name,s.person_name,s.company_name,s.full_phone_number)))>0)
  ), page AS (
    SELECT * FROM eligible ORDER BY coalesce(last_inbound_at,first_inquiry_at,created_at) DESC,id
    LIMIT CASE WHEN p_intake_id IS NOT NULL THEN 1 ELSE greatest(1,least(coalesce(p_limit,30),50)) END
    OFFSET CASE WHEN p_intake_id IS NOT NULL THEN 0 ELSE greatest(0,least(coalesce(p_offset,0),100000)) END
  )
  SELECT jsonb_build_object('count',(SELECT count(*) FROM eligible),'rows',coalesce((SELECT jsonb_agg(to_jsonb(page)) FROM page),'[]'::jsonb),
    'messages', CASE WHEN p_intake_id IS NULL THEN '[]'::jsonb ELSE coalesce((
      SELECT jsonb_agg(to_jsonb(m) ORDER BY m.at DESC) FROM (
        SELECT msg.direction,msg.message_text,coalesce(msg.received_at,msg.sent_at,msg.created_at) AS at
        FROM public.lead_intake_messages msg JOIN page ON page.id=msg.intake_id
        WHERE msg.organization_id=p_organization_id AND msg.direction IN ('inbound','outbound') AND msg.event_type IS DISTINCT FROM 'internal_note'
        ORDER BY coalesce(msg.received_at,msg.sent_at,msg.created_at) DESC,msg.id LIMIT 20
      ) m),'[]'::jsonb) END) INTO result;
  RETURN result;
END; $$;
REVOKE ALL ON FUNCTION public.stark_pending_interakt_assignment_page(uuid,uuid,text,integer,integer,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.stark_pending_interakt_assignment_page(uuid,uuid,text,integer,integer,uuid) TO service_role;

-- Guard subsequent provider updates while the existing inbox remains active.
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
    AND lower(r.name) IN ('sales','field_sales')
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
$function$;

