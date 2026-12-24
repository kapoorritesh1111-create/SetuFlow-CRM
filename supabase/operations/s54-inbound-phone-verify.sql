-- One snapshot verification after bounded copy and before app deployment.
WITH expected AS (
 SELECT s.id,s.organization_id,setu_inbound_history_internal.normalize_phone(s.full_phone_number,s.phone_number) AS phone
 FROM public.lead_intake_staging s WHERE s.organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
)
SELECT count(*) FILTER(WHERE e.id IS NOT NULL AND m.intake_id IS NULL) AS missing,
 count(*) FILTER(WHERE e.id IS NULL AND m.intake_id IS NOT NULL) AS extra,
 count(*) FILTER(WHERE e.id IS NOT NULL AND m.intake_id IS NOT NULL AND (e.organization_id,e.phone) IS DISTINCT FROM (m.organization_id,m.normalized_phone)) AS mismatched,
 count(*) FILTER(WHERE e.id IS NOT NULL) AS expected_count,
 count(*) FILTER(WHERE m.intake_id IS NOT NULL) AS actual_count
FROM expected e FULL OUTER JOIN setu_inbound_history_internal.phone_map m ON m.intake_id=e.id;
SELECT relrowsecurity FROM pg_class WHERE oid='setu_inbound_history_internal.phone_map'::regclass;
SELECT indisvalid,indisready FROM pg_index WHERE indexrelid='setu_inbound_history_internal.phone_map_scope_idx'::regclass;
SELECT p.prosecdef,p.proconfig FROM pg_proc p WHERE p.oid='public.stark_inbound_related_phone_rows(uuid,text)'::regprocedure;
SELECT r,has_function_privilege(r,'public.stark_inbound_related_phone_rows(uuid,text)','EXECUTE') rpc_execute,
 has_function_privilege(r,'setu_inbound_history_internal.sync_phone_map()','EXECUTE') trigger_execute,
 has_table_privilege(r,'setu_inbound_history_internal.phone_map','SELECT') map_select,
 has_table_privilege(r,'setu_inbound_history_internal.phone_map','INSERT,UPDATE,DELETE') map_write
 FROM unnest(ARRAY['anon','authenticated','service_role']) AS r;
