-- Reviewed additive multi-member Drive quota release candidate.
-- Apply as one atomic migration, only after approval; retain old data/ACLs.
-- The existing composite UNIQUE supports all file/transcript FKs. Preserve it
-- while replacing the organization-only primary key and global singleton.
ALTER TABLE public.workspace_drive_pilot_quota
  DROP CONSTRAINT workspace_drive_pilot_quota_pkey,
  DROP CONSTRAINT workspace_drive_pilot_quota_singleton_key;
ALTER TABLE public.workspace_drive_pilot_quota
  ADD CONSTRAINT workspace_drive_pilot_quota_pkey PRIMARY KEY (organization_id, owner_user_id);
-- The historical singleton=true column remains a legacy active-row marker.
-- Existing rows retain legacy direct-upload eligibility; new accounts never get
-- it. The application still exposes no direct-upload route without scanning.
ALTER TABLE public.workspace_drive_pilot_quota
  ADD COLUMN legacy_direct_upload boolean NOT NULL DEFAULT true;
ALTER TABLE public.workspace_drive_pilot_quota ALTER COLUMN legacy_direct_upload SET DEFAULT false;

-- Verified session is required by app boundary; service-role-only DB gates
-- independently re-check membership, active Mail plan and explicit access.
-- Existing verified assigned read-mailbox access is accepted for legacy rows
-- without product flags, but an explicit mail_enabled=false always blocks.
CREATE FUNCTION public.workspace_drive_owner_license(p_org uuid,p_owner uuid)
RETURNS boolean LANGUAGE sql VOLATILE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.organization_members m
   WHERE m.organization_id=p_org AND m.user_id=p_owner AND m.is_active)
   AND EXISTS(SELECT 1 FROM public.org_module_grants g
   WHERE g.organization_id=p_org AND g.module_key='setu_mail' AND g.enabled)
   AND EXISTS(SELECT 1 FROM public.mail_entitlements e
   WHERE e.organization_id=p_org AND e.status='active' AND e.storage_limit_bytes>0)
   AND NOT EXISTS(SELECT 1 FROM public.organization_member_product_access p
   WHERE p.organization_id=p_org AND p.user_id=p_owner AND p.mail_enabled=false)
   AND (EXISTS(SELECT 1 FROM public.organization_member_product_access p
     WHERE p.organization_id=p_org AND p.user_id=p_owner AND p.mail_enabled=true)
   OR EXISTS(SELECT 1 FROM public.mail_mailbox_access a
     JOIN public.mail_mailboxes b ON b.id=a.mailbox_id AND b.organization_id=a.organization_id AND b.status='active'
     WHERE a.organization_id=p_org AND a.user_id=p_owner AND a.can_read));
$$;

CREATE FUNCTION public.workspace_drive_ensure_owner_quota(p_org uuid,p_owner uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF NOT public.workspace_drive_owner_license(p_org,p_owner) THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('drive-quota:' || p_org::text, 0));
  IF NOT public.workspace_drive_owner_license(p_org,p_owner) THEN RETURN false; END IF;
  INSERT INTO public.workspace_drive_pilot_quota(organization_id,owner_user_id,limit_bytes,singleton,legacy_direct_upload)
   VALUES(p_org,p_owner,1000000000,true,false) ON CONFLICT (organization_id,owner_user_id) DO NOTHING;
  RETURN EXISTS(SELECT 1 FROM public.workspace_drive_pilot_quota
   WHERE organization_id=p_org AND owner_user_id=p_owner AND singleton IS TRUE);
END;
$$;

-- 1 GB is the EXISTING pilot total budget, not a new allocation per user.
-- A lower active Mail storage ceiling can constrain this further. Existing
-- owner limits/counters remain untouched. Every reserving mutation below
-- serializes by organization before obtaining an owner row lock.
CREATE FUNCTION public.workspace_drive_quota_capacity(p_org uuid,p_owner uuid,p_size bigint)
RETURNS boolean LANGUAGE sql VOLATILE SET search_path='' AS $$
 SELECT p_size IS NOT NULL AND p_size>0
   AND public.workspace_drive_owner_license(p_org,p_owner)
   AND EXISTS(SELECT 1 FROM public.workspace_drive_pilot_quota q
    WHERE q.organization_id=p_org AND q.owner_user_id=p_owner
      AND p_size<=q.limit_bytes-q.used_bytes-q.reserved_bytes)
   AND p_size + (SELECT coalesce(sum(q.used_bytes::numeric+q.reserved_bytes::numeric),0)
                   FROM public.workspace_drive_pilot_quota q WHERE q.organization_id=p_org)
       <= (SELECT least(1000000000::bigint,min(e.storage_limit_bytes)) FROM public.mail_entitlements e
            WHERE e.organization_id=p_org AND e.status='active' AND e.storage_limit_bytes>0);
$$;
REVOKE ALL ON FUNCTION public.workspace_drive_owner_license(uuid,uuid),public.workspace_drive_ensure_owner_quota(uuid,uuid),
 public.workspace_drive_quota_capacity(uuid,uuid,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_drive_owner_license(uuid,uuid),public.workspace_drive_ensure_owner_quota(uuid,uuid),
 public.workspace_drive_quota_capacity(uuid,uuid,bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.workspace_drive_pilot_folder_create(p_org uuid, p_owner uuid, p_name text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE f public.workspace_drive_pilot_folders%ROWTYPE;
BEGIN
  IF p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 1 AND 80
    OR btrim(p_name) IN ('.','..') OR p_name ~ '[[:cntrl:]/]' OR position(chr(92) in p_name)>0
    THEN RETURN jsonb_build_object('status','invalid'); END IF;
  IF NOT public.workspace_drive_owner_license(p_org,p_owner)
    OR NOT EXISTS(SELECT 1 FROM public.workspace_drive_pilot_quota WHERE organization_id=p_org AND owner_user_id=p_owner AND singleton IS TRUE)
    THEN RETURN jsonb_build_object('status','hidden'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('drive-pilot-folders:' || p_org::text || ':' || p_owner::text, 0));
  IF (SELECT count(*) FROM public.workspace_drive_pilot_folders WHERE organization_id=p_org AND owner_user_id=p_owner) >= 100
    THEN RETURN jsonb_build_object('status','limit'); END IF;
  INSERT INTO public.workspace_drive_pilot_folders(organization_id,owner_user_id,name)
    VALUES(p_org,p_owner,btrim(p_name)) ON CONFLICT DO NOTHING RETURNING * INTO f;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','duplicate'); END IF;
  INSERT INTO public.workspace_drive_pilot_folder_audit(organization_id,owner_user_id,action,to_folder_id)
    VALUES(p_org,p_owner,'create_folder',f.id);
  RETURN jsonb_build_object('status','created','folder',jsonb_build_object('id',f.id,'name',f.name));
END;
$function$;

CREATE OR REPLACE FUNCTION public.workspace_drive_pilot_folder_move(p_org uuid, p_owner uuid, p_file uuid, p_folder uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE previous uuid;
BEGIN
  IF NOT public.workspace_drive_owner_license(p_org,p_owner)
    OR NOT EXISTS(SELECT 1 FROM public.workspace_drive_pilot_quota WHERE organization_id=p_org AND owner_user_id=p_owner AND singleton IS TRUE)
    THEN RETURN jsonb_build_object('status','hidden'); END IF;
  IF p_folder IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.workspace_drive_pilot_folders
    WHERE organization_id=p_org AND owner_user_id=p_owner AND id=p_folder)
    THEN RETURN jsonb_build_object('status','hidden'); END IF;
  SELECT folder_id INTO previous FROM public.workspace_drive_pilot_files
    WHERE organization_id=p_org AND owner_user_id=p_owner AND id=p_file AND status='ready' AND trashed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','hidden'); END IF;
  IF previous IS NOT DISTINCT FROM p_folder THEN RETURN jsonb_build_object('status','unchanged'); END IF;
  UPDATE public.workspace_drive_pilot_files SET folder_id=p_folder
    WHERE organization_id=p_org AND owner_user_id=p_owner AND id=p_file AND status='ready' AND trashed_at IS NULL;
  INSERT INTO public.workspace_drive_pilot_folder_audit(organization_id,owner_user_id,action,file_id,from_folder_id,to_folder_id)
    VALUES(p_org,p_owner,'move_file',p_file,previous,p_folder);
  RETURN jsonb_build_object('status','moved');
END;
$function$;

CREATE OR REPLACE FUNCTION public.workspace_drive_pilot_lifecycle(p_org uuid, p_owner uuid, p_file uuid, p_action text, p_name text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE f public.workspace_drive_pilot_files%ROWTYPE;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('rename','trash','restore') THEN RETURN 'invalid'; END IF;
  IF p_action = 'rename' AND (p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 1 AND 160
    OR btrim(p_name) IN ('.','..') OR p_name ~ '[[:cntrl:]/]' OR position(chr(92) in p_name)>0)
    THEN RETURN 'invalid'; END IF;
  IF NOT public.workspace_drive_owner_license(p_org,p_owner)
    OR NOT EXISTS(SELECT 1 FROM public.workspace_drive_pilot_quota WHERE organization_id=p_org AND owner_user_id=p_owner AND singleton IS TRUE)
    THEN RETURN 'hidden'; END IF;
  SELECT * INTO f FROM public.workspace_drive_pilot_files WHERE organization_id=p_org AND owner_user_id=p_owner
    AND id=p_file AND status='ready' FOR UPDATE;
  IF NOT FOUND THEN RETURN 'hidden'; END IF;
  IF p_action='rename' THEN
    IF f.trashed_at IS NOT NULL THEN RETURN 'hidden'; END IF;
    IF f.filename=btrim(p_name) THEN RETURN 'unchanged'; END IF;
    UPDATE public.workspace_drive_pilot_files SET filename=btrim(p_name) WHERE id=f.id;
  ELSIF p_action='trash' THEN
    IF f.trashed_at IS NOT NULL THEN RETURN 'unchanged'; END IF;
    UPDATE public.workspace_drive_pilot_files SET trashed_at=clock_timestamp(),share_epoch=share_epoch+1 WHERE id=f.id;
  ELSE
    IF f.trashed_at IS NULL THEN RETURN 'unchanged'; END IF;
    UPDATE public.workspace_drive_pilot_files SET trashed_at=NULL WHERE id=f.id;
  END IF;
  INSERT INTO public.workspace_drive_pilot_lifecycle_audit(file_id,organization_id,owner_user_id,action)
    VALUES(f.id,p_org,p_owner,p_action);
  RETURN 'changed';
END;
$function$;

CREATE OR REPLACE FUNCTION public.workspace_drive_pilot_reserve(p_org uuid, p_owner uuid, p_mailbox uuid, p_attachment uuid, p_filename text, p_type text, p_size bigint, p_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  q public.workspace_drive_pilot_quota%ROWTYPE;
  f public.workspace_drive_pilot_files%ROWTYPE;
  released bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('drive-quota:' || p_org::text, 0));
  SELECT * INTO q FROM public.workspace_drive_pilot_quota WHERE organization_id=p_org AND owner_user_id=p_owner FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','disabled'); END IF;
  IF NOT public.workspace_drive_pilot_source_ok(p_org,p_owner,p_mailbox,p_attachment,p_size,p_type,p_hash)
    THEN RETURN jsonb_build_object('status','disabled'); END IF;
  -- Only expired pre-I/O holds can disappear automatically. The durable uploading
  -- fence never expires; a lost response or slow upload must not free its quota.
  WITH expired AS (
    DELETE FROM public.workspace_drive_pilot_files
    WHERE organization_id=p_org AND owner_user_id=p_owner AND status='held' AND hold_expires_at <= clock_timestamp()
    RETURNING size_bytes
  ) SELECT coalesce(sum(size_bytes),0)::bigint INTO released FROM expired;
  IF released > 0 THEN
    UPDATE public.workspace_drive_pilot_quota SET reserved_bytes=reserved_bytes-released
    WHERE organization_id=p_org AND owner_user_id=p_owner RETURNING * INTO q;
  END IF;
  SELECT * INTO f FROM public.workspace_drive_pilot_files
  WHERE organization_id=p_org AND owner_user_id=p_owner AND source_mailbox_id=p_mailbox AND source_attachment_id=p_attachment;
  IF FOUND THEN
    IF f.status = 'ready' THEN RETURN jsonb_build_object('status','ready','record',to_jsonb(f)); END IF;
    RETURN jsonb_build_object('status','busy');
  END IF;
  IF p_size IS NULL OR p_size NOT BETWEEN 1 AND 20971520 OR NOT coalesce(public.workspace_drive_quota_capacity(p_org,p_owner,p_size),false) THEN
    RETURN jsonb_build_object('status','quota');
  END IF;
  INSERT INTO public.workspace_drive_pilot_files(
    organization_id,owner_user_id,source_mailbox_id,source_attachment_id,filename,content_type,size_bytes,sha256
  ) VALUES (p_org,p_owner,p_mailbox,p_attachment,p_filename,p_type,p_size,p_hash)
  RETURNING * INTO f;
  UPDATE public.workspace_drive_pilot_quota SET reserved_bytes=reserved_bytes+p_size WHERE organization_id=p_org AND owner_user_id=p_owner;
  RETURN jsonb_build_object('status','held','record',to_jsonb(f));
END;
$function$;

CREATE OR REPLACE FUNCTION public.workspace_drive_pilot_source_ok(p_org uuid, p_owner uuid, p_mailbox uuid, p_attachment uuid, p_size bigint, p_type text, p_hash text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT public.workspace_drive_owner_license(p_org,p_owner) AND EXISTS (SELECT 1 FROM public.workspace_drive_pilot_quota qp WHERE qp.organization_id=p_org AND qp.owner_user_id=p_owner)
    AND EXISTS (
    SELECT 1
    FROM public.mail_attachments AS a
    JOIN public.mail_mailboxes AS b ON b.id=a.mailbox_id AND b.organization_id=a.organization_id AND b.status='active'
    JOIN public.mail_mailbox_access AS m ON m.mailbox_id=b.id AND m.organization_id=b.organization_id
      AND m.user_id=p_owner AND m.can_read
    JOIN public.organization_members AS o ON o.organization_id=a.organization_id AND o.user_id=p_owner AND o.is_active
    JOIN public.org_module_grants AS g ON g.organization_id=a.organization_id AND g.module_key='setu_mail' AND g.enabled
    JOIN public.mail_entitlements AS e ON e.organization_id=a.organization_id AND e.status='active'
    WHERE a.id=p_attachment AND a.mailbox_id=p_mailbox AND a.organization_id=p_org
      AND a.security_status='clean' AND a.scan_provider='cloudmersive' AND a.scanned_at IS NOT NULL
      AND a.size_bytes=p_size AND a.content_type=p_type AND a.content_sha256=p_hash
      AND strpos(a.storage_path, p_org::text || '/' || p_mailbox::text || '/') = 1
  );
$function$;

CREATE OR REPLACE FUNCTION public.workspace_drive_pilot_transition(p_org uuid, p_owner uuid, p_file uuid, p_action text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE f public.workspace_drive_pilot_files%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('drive-quota:' || p_org::text, 0));
  IF p_action <> 'release_held' AND NOT public.workspace_drive_owner_license(p_org,p_owner) THEN
    RETURN false;
  END IF;
  PERFORM 1 FROM public.workspace_drive_pilot_quota WHERE organization_id=p_org AND owner_user_id=p_owner FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO f FROM public.workspace_drive_pilot_files
    WHERE id=p_file AND organization_id=p_org AND owner_user_id=p_owner;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_action='begin' AND f.status='held' AND f.hold_expires_at > clock_timestamp()
    AND public.workspace_drive_pilot_source_ok(p_org,p_owner,f.source_mailbox_id,f.source_attachment_id,f.size_bytes,f.content_type,f.sha256)
    THEN UPDATE public.workspace_drive_pilot_files SET status='uploading',upload_started_at=clock_timestamp() WHERE id=f.id;
  ELSIF p_action='release_held' AND f.status='held'
    THEN DELETE FROM public.workspace_drive_pilot_files WHERE id=f.id;
      UPDATE public.workspace_drive_pilot_quota SET reserved_bytes=reserved_bytes-f.size_bytes WHERE organization_id=p_org AND owner_user_id=p_owner;
  ELSIF p_action='finalize' AND f.status='uploading'
    AND EXISTS (SELECT 1 FROM storage.objects obj
      WHERE obj.bucket_id='setu-workspace-drive-pilot'
        AND obj.name=p_org::text || '/' || p_owner::text || '/' || f.id::text
        AND obj.metadata->>'size'=f.size_bytes::text
        AND obj.metadata->>'mimetype'=f.content_type)
    THEN UPDATE public.workspace_drive_pilot_files SET status='ready',finalized_at=clock_timestamp() WHERE id=f.id;
      UPDATE public.workspace_drive_pilot_quota SET reserved_bytes=reserved_bytes-f.size_bytes, used_bytes=used_bytes+f.size_bytes
      WHERE organization_id=p_org AND owner_user_id=p_owner;
  ELSE RETURN false;
  END IF;
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.workspace_drive_pilot_upload_reserve(p_org uuid, p_owner uuid, p_name text, p_size bigint, p_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE q public.workspace_drive_pilot_quota%ROWTYPE; job_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('drive-quota:' || p_org::text, 0));
  IF p_size IS NULL OR p_size NOT BETWEEN 1 AND 3145728 THEN RETURN jsonb_build_object('status','invalid'); END IF;
  IF NOT public.workspace_drive_owner_license(p_org,p_owner)
    THEN RETURN jsonb_build_object('status','hidden'); END IF;
  SELECT * INTO q FROM public.workspace_drive_pilot_quota WHERE organization_id=p_org AND owner_user_id=p_owner AND singleton IS TRUE AND legacy_direct_upload IS TRUE FOR UPDATE;
  IF NOT FOUND OR NOT coalesce(public.workspace_drive_quota_capacity(p_org,p_owner,p_size),false) THEN RETURN jsonb_build_object('status','quota'); END IF;
  INSERT INTO public.workspace_drive_pilot_uploads(organization_id,owner_user_id,filename,size_bytes,sha256)
    VALUES(p_org,p_owner,p_name,p_size,p_hash) RETURNING id INTO job_id;
  UPDATE public.workspace_drive_pilot_quota SET reserved_bytes=reserved_bytes+p_size WHERE organization_id=p_org AND owner_user_id=p_owner AND singleton IS TRUE;
  RETURN jsonb_build_object('status','checking','id',job_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.workspace_drive_pilot_upload_step(p_org uuid, p_owner uuid, p_file uuid, p_step text, p_hash text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE u public.workspace_drive_pilot_uploads%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('drive-quota:' || p_org::text, 0));
  IF NOT public.workspace_drive_owner_license(p_org,p_owner)
    THEN RETURN false; END IF;
  PERFORM 1 FROM public.workspace_drive_pilot_quota WHERE organization_id=p_org AND owner_user_id=p_owner AND singleton IS TRUE AND legacy_direct_upload IS TRUE FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO u FROM public.workspace_drive_pilot_uploads
    WHERE organization_id=p_org AND owner_user_id=p_owner AND id=p_file AND sha256=p_hash FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF u.status='checking' AND p_step IN ('blocked','unavailable') THEN
    UPDATE public.workspace_drive_pilot_uploads SET status=p_step WHERE id=u.id;
    UPDATE public.workspace_drive_pilot_quota SET reserved_bytes=reserved_bytes-u.size_bytes WHERE organization_id=p_org AND owner_user_id=p_owner AND singleton IS TRUE;
  ELSIF u.status='checking' AND p_step='writing' THEN
    UPDATE public.workspace_drive_pilot_uploads SET status='writing' WHERE id=u.id;
  ELSIF u.status='writing' AND p_step='ready' THEN
    INSERT INTO public.workspace_drive_pilot_files(id,organization_id,owner_user_id,filename,content_type,size_bytes,sha256,status,hold_expires_at,upload_started_at,finalized_at)
       VALUES(u.id,p_org,p_owner,u.filename,'application/pdf',u.size_bytes,u.sha256,'ready',u.created_at,u.created_at,clock_timestamp());
    UPDATE public.workspace_drive_pilot_uploads SET status='ready' WHERE id=u.id;
    UPDATE public.workspace_drive_pilot_quota SET reserved_bytes=reserved_bytes-u.size_bytes,used_bytes=used_bytes+u.size_bytes WHERE organization_id=p_org AND owner_user_id=p_owner AND singleton IS TRUE;
  ELSE RETURN false;
  END IF;
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.workspace_drive_transcript_finalize(p_org uuid, p_owner uuid, p_file uuid, p_hash text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE f public.workspace_drive_pilot_transcripts%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('drive-quota:' || p_org::text, 0));
  PERFORM 1 FROM public.workspace_drive_pilot_quota WHERE organization_id=p_org AND owner_user_id=p_owner FOR UPDATE;
  IF NOT FOUND OR NOT public.workspace_drive_transcript_owner_ok(p_org,p_owner) THEN RETURN false; END IF;
  SELECT * INTO f FROM public.workspace_drive_pilot_transcripts
    WHERE id=p_file AND organization_id=p_org AND owner_user_id=p_owner AND sha256=p_hash;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM storage.objects obj
    WHERE obj.bucket_id='setu-workspace-drive-pilot'
      AND obj.name=p_org::text||'/'||p_owner::text||'/'||f.id::text
      AND obj.metadata->>'size'=f.size_bytes::text AND obj.metadata->>'mimetype'='text/plain')
    THEN RETURN false; END IF;
  IF f.status='ready' THEN RETURN true; END IF;
  UPDATE public.workspace_drive_pilot_transcripts SET status='ready',finalized_at=clock_timestamp() WHERE id=f.id;
  UPDATE public.workspace_drive_pilot_quota SET reserved_bytes=reserved_bytes-f.size_bytes,used_bytes=used_bytes+f.size_bytes
    WHERE organization_id=p_org AND owner_user_id=p_owner;
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.workspace_drive_transcript_owner_ok(p_org uuid, p_owner uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT public.workspace_drive_owner_license(p_org,p_owner) AND EXISTS (SELECT 1 FROM public.workspace_drive_pilot_quota q
    JOIN public.organization_members m ON m.organization_id=q.organization_id AND m.user_id=q.owner_user_id AND m.is_active
    JOIN public.org_module_grants g ON g.organization_id=q.organization_id AND g.module_key='setu_mail' AND g.enabled
    JOIN public.mail_entitlements e ON e.organization_id=q.organization_id AND e.status='active'
    WHERE q.organization_id=p_org AND q.owner_user_id=p_owner);
$function$;

CREATE OR REPLACE FUNCTION public.workspace_drive_transcript_reserve(p_org uuid, p_owner uuid, p_meeting uuid, p_room text, p_run text, p_revision integer, p_key text, p_size bigint, p_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE q public.workspace_drive_pilot_quota%ROWTYPE; f public.workspace_drive_pilot_transcripts%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('drive-quota:' || p_org::text, 0));
  SELECT * INTO q FROM public.workspace_drive_pilot_quota WHERE organization_id=p_org AND owner_user_id=p_owner FOR UPDATE;
  IF NOT FOUND OR NOT public.workspace_drive_transcript_owner_ok(p_org,p_owner)
    OR p_size IS NULL OR p_size NOT BETWEEN 1 AND 131072 THEN RETURN NULL; END IF;
  SELECT * INTO f FROM public.workspace_drive_pilot_transcripts WHERE organization_id=p_org AND owner_user_id=p_owner AND artifact_key=p_key;
  IF FOUND THEN
    IF (f.meeting_id,f.room_id,f.provider_run,f.stop_revision,f.size_bytes,f.sha256)
      IS DISTINCT FROM (p_meeting,p_room,p_run,p_revision,p_size,p_hash) THEN RETURN NULL; END IF;
    RETURN pg_catalog.to_jsonb(f);
  END IF;
  IF NOT coalesce(public.workspace_drive_quota_capacity(p_org,p_owner,p_size),false) THEN RETURN NULL; END IF;
  INSERT INTO public.workspace_drive_pilot_transcripts (organization_id,owner_user_id,meeting_id,room_id,provider_run,stop_revision,artifact_key,size_bytes,sha256)
    VALUES (p_org,p_owner,p_meeting,p_room,p_run,p_revision,p_key,p_size,p_hash) RETURNING * INTO f;
  UPDATE public.workspace_drive_pilot_quota SET reserved_bytes=reserved_bytes+p_size
    WHERE organization_id=p_org AND owner_user_id=p_owner;
  RETURN pg_catalog.to_jsonb(f);
EXCEPTION WHEN unique_violation OR check_violation OR not_null_violation THEN RETURN NULL;
END;
$function$;

-- Reassert original service-role-only privilege on every replaced function.
REVOKE ALL ON FUNCTION public.workspace_drive_pilot_folder_create(uuid,uuid,text),
 public.workspace_drive_pilot_folder_move(uuid,uuid,uuid,uuid),
 public.workspace_drive_pilot_lifecycle(uuid,uuid,uuid,text,text),
 public.workspace_drive_pilot_reserve(uuid,uuid,uuid,uuid,text,text,bigint,text),
 public.workspace_drive_pilot_source_ok(uuid,uuid,uuid,uuid,bigint,text,text),
 public.workspace_drive_pilot_transition(uuid,uuid,uuid,text),
 public.workspace_drive_pilot_upload_reserve(uuid,uuid,text,bigint,text),
 public.workspace_drive_pilot_upload_step(uuid,uuid,uuid,text,text),
 public.workspace_drive_transcript_finalize(uuid,uuid,uuid,text),
 public.workspace_drive_transcript_owner_ok(uuid,uuid),
 public.workspace_drive_transcript_reserve(uuid,uuid,uuid,text,text,integer,text,bigint,text)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_drive_pilot_folder_create(uuid,uuid,text),
 public.workspace_drive_pilot_folder_move(uuid,uuid,uuid,uuid),
 public.workspace_drive_pilot_lifecycle(uuid,uuid,uuid,text,text),
 public.workspace_drive_pilot_reserve(uuid,uuid,uuid,uuid,text,text,bigint,text),
 public.workspace_drive_pilot_source_ok(uuid,uuid,uuid,uuid,bigint,text,text),
 public.workspace_drive_pilot_transition(uuid,uuid,uuid,text),
 public.workspace_drive_pilot_upload_reserve(uuid,uuid,text,bigint,text),
 public.workspace_drive_pilot_upload_step(uuid,uuid,uuid,text,text),
 public.workspace_drive_transcript_finalize(uuid,uuid,uuid,text),
 public.workspace_drive_transcript_owner_ok(uuid,uuid),
 public.workspace_drive_transcript_reserve(uuid,uuid,uuid,text,text,integer,text,bigint,text)
 TO service_role;
