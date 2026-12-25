-- Bound legacy guessed-owner visibility to the incident audit window; new pending rows stay until resolved.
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
        OR (s.setu_assignment_origin='setu_auto' AND nullif(trim(s.interakt_assignee_name),'') IS NULL
          AND greatest(s.created_at,coalesce(s.last_inbound_at,s.created_at)) >= '2026-12-18 06:40:00+00'::timestamptz)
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

