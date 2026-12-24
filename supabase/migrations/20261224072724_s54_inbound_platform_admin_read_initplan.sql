SET LOCAL lock_timeout = '750ms';
DO $$ BEGIN
IF (select qual from pg_policies where schemaname='public' and tablename='lead_intake_staging' and policyname='lead_intake_staging_select_same_org' and cmd='SELECT' and permissive='PERMISSIVE' and roles::text='{authenticated}') IS DISTINCT FROM $orig$((EXISTS ( SELECT 1
   FROM organization_members om
  WHERE ((om.organization_id = lead_intake_staging.organization_id) AND (om.user_id = ( SELECT auth.uid() AS uid)) AND (om.is_active = true)))) AND ((organization_id <> 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid) OR (lower(source_provider) <> 'interakt'::text) OR (setu_assigned_user_id = ( SELECT auth.uid() AS uid)) OR is_setu_platform_admin() OR (EXISTS ( SELECT 1
   FROM ((organization_members viewer_member
     JOIN user_roles viewer_user_role ON ((viewer_user_role.organization_member_id = viewer_member.id)))
     JOIN roles viewer_role ON ((viewer_role.id = viewer_user_role.role_id)))
  WHERE ((viewer_member.organization_id = lead_intake_staging.organization_id) AND (viewer_member.user_id = ( SELECT auth.uid() AS uid)) AND (viewer_member.is_active = true) AND (lower(viewer_role.name) = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text])))))))$orig$ THEN RAISE EXCEPTION 'Inbound policy changed; stop and reassess'; END IF;
END $$;
ALTER POLICY "lead_intake_staging_select_same_org" ON public.lead_intake_staging USING (((EXISTS ( SELECT 1
   FROM organization_members om
  WHERE ((om.organization_id = lead_intake_staging.organization_id) AND (om.user_id = ( SELECT auth.uid() AS uid)) AND (om.is_active = true)))) AND ((organization_id <> 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid) OR (lower(source_provider) <> 'interakt'::text) OR (setu_assigned_user_id = ( SELECT auth.uid() AS uid)) OR (SELECT public.is_setu_platform_admin()) OR (EXISTS ( SELECT 1
   FROM ((organization_members viewer_member
     JOIN user_roles viewer_user_role ON ((viewer_user_role.organization_member_id = viewer_member.id)))
     JOIN roles viewer_role ON ((viewer_role.id = viewer_user_role.role_id)))
  WHERE ((viewer_member.organization_id = lead_intake_staging.organization_id) AND (viewer_member.user_id = ( SELECT auth.uid() AS uid)) AND (viewer_member.is_active = true) AND (lower(viewer_role.name) = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text]))))))));

