GRANT INSERT (organization_id, owner_user_id, limit_bytes, singleton, legacy_direct_upload)
ON public.workspace_drive_pilot_quota TO service_role;

DO $guard$
BEGIN
  IF NOT has_column_privilege('service_role','public.workspace_drive_pilot_quota','organization_id','insert')
    OR NOT has_column_privilege('service_role','public.workspace_drive_pilot_quota','owner_user_id','insert')
    OR NOT has_column_privilege('service_role','public.workspace_drive_pilot_quota','limit_bytes','insert')
    OR NOT has_column_privilege('service_role','public.workspace_drive_pilot_quota','singleton','insert')
    OR NOT has_column_privilege('service_role','public.workspace_drive_pilot_quota','legacy_direct_upload','insert')
    OR has_table_privilege('service_role','public.workspace_drive_pilot_quota','update')
    OR has_table_privilege('service_role','public.workspace_drive_pilot_quota','delete')
    OR has_column_privilege('service_role','public.workspace_drive_pilot_quota','used_bytes','insert')
    OR has_column_privilege('service_role','public.workspace_drive_pilot_quota','reserved_bytes','insert')
    OR has_any_column_privilege('anon','public.workspace_drive_pilot_quota','insert')
    OR has_any_column_privilege('authenticated','public.workspace_drive_pilot_quota','insert')
    OR has_function_privilege('authenticated','public.workspace_drive_ensure_owner_quota(uuid,uuid)','execute')
    OR has_function_privilege('anon','public.workspace_drive_ensure_owner_quota(uuid,uuid)','execute')
  THEN
    RAISE EXCEPTION 'quota access guard failed';
  END IF;
END $guard$;
