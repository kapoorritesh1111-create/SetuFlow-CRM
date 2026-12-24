-- New table is empty; create the index before any existing customer history is mapped.
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';
CREATE SCHEMA setu_inbound_history_internal;
REVOKE ALL ON SCHEMA setu_inbound_history_internal FROM PUBLIC,anon,service_role;
GRANT USAGE ON SCHEMA setu_inbound_history_internal TO authenticated;
CREATE TABLE setu_inbound_history_internal.phone_map (
 intake_id uuid PRIMARY KEY REFERENCES public.lead_intake_staging(id) ON DELETE CASCADE ON UPDATE CASCADE,
 organization_id uuid NOT NULL,
 normalized_phone text NOT NULL
);
CREATE INDEX phone_map_scope_idx ON setu_inbound_history_internal.phone_map(organization_id,normalized_phone,intake_id);
ALTER TABLE setu_inbound_history_internal.phone_map ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE setu_inbound_history_internal.phone_map FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE setu_inbound_history_internal.phone_map TO authenticated;
-- Existing staging policies remain authoritative, including restrictive Field Sales policy.
CREATE POLICY phone_map_same_visible_intake ON setu_inbound_history_internal.phone_map
 FOR SELECT TO authenticated USING (EXISTS(
  SELECT 1 FROM public.lead_intake_staging s
  WHERE s.id=phone_map.intake_id AND s.organization_id=phone_map.organization_id
 ));
CREATE FUNCTION setu_inbound_history_internal.normalize_phone(p_full text,p_local text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE WHEN regexp_replace(coalesce(p_full,''),'[^0-9]','','g')<>'' THEN regexp_replace(coalesce(p_full,''),'[^0-9]','','g')
 WHEN length(regexp_replace(coalesce(p_local,''),'[^0-9]','','g'))=10 THEN '91'||regexp_replace(coalesce(p_local,''),'[^0-9]','','g')
 ELSE regexp_replace(coalesce(p_local,''),'[^0-9]','','g') END
$$;
REVOKE ALL ON FUNCTION setu_inbound_history_internal.normalize_phone(text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION setu_inbound_history_internal.normalize_phone(text,text) TO authenticated;
-- Write only one derived row per source change, never modify CRM intake or ownership.
CREATE FUNCTION setu_inbound_history_internal.sync_phone_map() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF (NEW.id,NEW.organization_id,NEW.full_phone_number,NEW.phone_number) IS NOT DISTINCT FROM (OLD.id,OLD.organization_id,OLD.full_phone_number,OLD.phone_number) THEN RETURN NEW; END IF;
 END IF;
 IF NEW.organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid THEN
  INSERT INTO setu_inbound_history_internal.phone_map(intake_id,organization_id,normalized_phone)
   VALUES(NEW.id,NEW.organization_id,setu_inbound_history_internal.normalize_phone(NEW.full_phone_number,NEW.phone_number))
   ON CONFLICT(intake_id) DO UPDATE SET organization_id=excluded.organization_id,normalized_phone=excluded.normalized_phone;
 ELSE
  DELETE FROM setu_inbound_history_internal.phone_map WHERE intake_id=NEW.id;
 END IF;
 RETURN NEW;
END;
$$;
-- Include every Stark intake; provider is checked only by final RPC.
CREATE TRIGGER stark_inbound_history_phone_sync AFTER INSERT OR UPDATE ON public.lead_intake_staging
 FOR EACH ROW EXECUTE FUNCTION setu_inbound_history_internal.sync_phone_map();
REVOKE ALL ON FUNCTION setu_inbound_history_internal.sync_phone_map() FROM PUBLIC,anon,authenticated,service_role;
-- Mount only after backfill verification. Existing staging RLS governs the data.
CREATE FUNCTION public.stark_inbound_related_phone_rows(p_organization_id uuid,p_phone text)
RETURNS TABLE(id uuid,source_provider text,full_phone_number text,phone_number text,person_name text,contact_name text,first_inquiry_at timestamptz,source_created_at timestamptz,traits jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT s.id,s.source_provider,s.full_phone_number,s.phone_number,s.person_name,s.contact_name,s.first_inquiry_at,s.source_created_at,s.traits
 FROM setu_inbound_history_internal.phone_map m
 JOIN public.lead_intake_staging s ON s.id=m.intake_id AND s.organization_id=m.organization_id
 WHERE m.organization_id=p_organization_id AND p_organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
 AND p_phone<>'' AND m.normalized_phone=p_phone AND s.source_provider IN ('interakt','indiamart')
 AND setu_inbound_history_internal.normalize_phone(s.full_phone_number,s.phone_number)=p_phone
 ORDER BY m.intake_id LIMIT 101;
$$;
REVOKE ALL ON FUNCTION public.stark_inbound_related_phone_rows(uuid,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.stark_inbound_related_phone_rows(uuid,text) TO authenticated;
