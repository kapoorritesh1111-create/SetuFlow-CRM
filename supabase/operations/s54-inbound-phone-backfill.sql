-- Run in short separately committed transactions (lock_timeout 2s, statement_timeout 30s).
-- First $1 = NULL; repeat with committed last_id until NULL. Row locks protect deletion/updates
-- during copy; ON CONFLICT DO NOTHING never overwrites a current trigger-maintained value.
WITH picked AS MATERIALIZED (
 SELECT id,organization_id,full_phone_number,phone_number FROM public.lead_intake_staging
 WHERE ($1::uuid IS NULL OR id > $1::uuid)
 AND organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid

 ORDER BY id LIMIT 250 FOR SHARE
), inserted AS (
 INSERT INTO setu_inbound_history_internal.phone_map(intake_id,organization_id,normalized_phone)
 SELECT id,organization_id,setu_inbound_history_internal.normalize_phone(full_phone_number,phone_number) FROM picked
 ON CONFLICT(intake_id) DO NOTHING RETURNING intake_id
)
SELECT (SELECT id FROM picked ORDER BY id DESC LIMIT 1) last_id,
 (SELECT count(*) FROM picked) scanned,(SELECT count(*) FROM inserted) inserted;
