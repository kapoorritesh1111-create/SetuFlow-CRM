-- Candidate: authenticated list-only read; no table or policy changes.
CREATE FUNCTION public.crm_read_current_quote_version_page_v1(
  p_organization_id uuid,
  p_version_ids uuid[],
  p_after_line_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE payload jsonb;
BEGIN
  IF p_organization_id IS NULL OR p_version_ids IS NULL
     OR cardinality(p_version_ids) > 256 THEN
    RAISE EXCEPTION 'Invalid quote version batch' USING ERRCODE = '22023';
  END IF;

  -- The app supplies only the current-version IDs from its authenticated
  -- visible quote list. Re-check each version's quote and visible lead in the
  -- tenant. Do not require current_version_id to still match: the list read
  -- captures a pointer and another transaction may publish a newer version.
  -- Existing RLS remains active on all four base tables.
  WITH scoped_versions AS MATERIALIZED (
    SELECT v.id, v.quote_id, v.version_no, v.status, v.created_at,
           v.approved_at, v.sent_at, v.pdf_document_id
    FROM public.quote_versions v
    JOIN public.quotes q ON q.id = v.quote_id
    JOIN public.leads l ON l.id = q.lead_id AND l.organization_id = q.organization_id
    WHERE q.organization_id = p_organization_id
      AND v.id = ANY(p_version_ids)
  ), candidate_lines AS MATERIALIZED (
    SELECT li.id, li.quote_version_id, li.product_id, li.product_variant_id,
           li.moq, li.final_unit_price, li.display_currency, li.is_overridden,
           li.override_reason, li.overridden_by, li.overridden_at, li.line_notes,
           li.sort_order
    FROM public.quote_version_line_items li
    JOIN scoped_versions sv ON sv.id = li.quote_version_id
    WHERE (p_after_line_id IS NULL OR li.id > p_after_line_id)
    ORDER BY li.id
    LIMIT 501
  ), page_lines AS MATERIALIZED (
    SELECT * FROM candidate_lines ORDER BY id LIMIT 500
  )
  SELECT jsonb_build_object(
    'versions', CASE WHEN p_after_line_id IS NULL THEN
      COALESCE((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.id) FROM scoped_versions v), '[]'::jsonb)
      ELSE '[]'::jsonb END,
    'lines', COALESCE((SELECT jsonb_agg(to_jsonb(li) ORDER BY li.id) FROM page_lines li), '[]'::jsonb),
    'next_after_id', CASE WHEN (SELECT count(*) FROM candidate_lines) > 500 THEN
      (SELECT id FROM page_lines ORDER BY id DESC LIMIT 1) ELSE NULL END
  ) INTO payload;
  RETURN payload;
END;
$$;
REVOKE ALL ON FUNCTION public.crm_read_current_quote_version_page_v1(uuid,uuid[],uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.crm_read_current_quote_version_page_v1(uuid,uuid[],uuid) TO authenticated;
