-- Classify all eligible evidence; skip ranking only provably unique raw keys.
DO $verify$ BEGIN IF NOT EXISTS (
  SELECT 1 FROM pg_catalog.pg_proc
  WHERE oid='public.stark_inbound_workspace_action_page(uuid,uuid,text,text,text,text,text,text,integer,integer,text,text,boolean)'::regprocedure
    AND md5(prosrc)='1b33709ee335c3824650830aacf4e1aa'
    AND NOT prosecdef
    AND NOT has_function_privilege('authenticated',oid,'EXECUTE')
    AND NOT has_function_privilege('anon',oid,'EXECUTE')
    AND has_function_privilege('service_role',oid,'EXECUTE')
) THEN RAISE EXCEPTION 'Unexpected inbound action page definition or grants; aborted'; END IF; END $verify$;

CREATE OR REPLACE FUNCTION public.stark_inbound_workspace_action_page(p_organization_id uuid, p_assigned_user_id uuid DEFAULT NULL::uuid, p_q text DEFAULT NULL::text, p_status text DEFAULT 'all'::text, p_guru text DEFAULT 'all'::text, p_source text DEFAULT 'all'::text, p_owner text DEFAULT NULL::text, p_sort text DEFAULT 'recent'::text, p_limit integer DEFAULT 15, p_offset integer DEFAULT 0, p_provider text DEFAULT 'all'::text, p_action_queue text DEFAULT NULL, p_count_only boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
 SET enable_nestloop TO off
 SET jit TO off
AS $function$
  with base as materialized (
    select
      s.id, s.source_provider, s.intake_status, s.sales_queue_suppressed,
      s.last_inbound_at, s.last_outbound_at, s.bad_inquiry_at, s.source_created_at, s.source_modified_at,
      s.contact_name, s.person_name, s.company_name, s.brand_name,
      s.full_phone_number, s.guru_evaluation_status, s.needs_reply,
      s.acquisition_type, s.ad_platform, s.channel_source,
      s.setu_assigned_name, s.setu_assigned_user_id, s.setu_assigned_invitation_id, s.interakt_assignee_name, s.qualification_score,
      s.qualified_lead_id, s.browsing_only, s.action_review_at, s.action_review_reason
    from public.lead_intake_staging s
    where s.organization_id = p_organization_id
      and p_organization_id = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
      and s.source_provider in ('interakt', 'indiamart')
      and (
        (coalesce(p_provider, 'all') in ('interakt','indiamart') and s.source_provider = p_provider)
        or (
          coalesce(p_provider, 'all') = 'all'
          and (
            coalesce(p_source, 'all') not in ('interakt','indiamart')
            or s.source_provider = p_source
          )
        )
      )
      and (p_assigned_user_id is null or s.setu_assigned_user_id = p_assigned_user_id)
  ),
  active as materialized (
    select * from base b
    where b.sales_queue_suppressed = false
      and b.bad_inquiry_at is null
      and b.qualified_lead_id is null
      and public.stark_s52_action_key(b.intake_status) not in ('qualified','converted','duplicate','existing_customer','not_relevant','ignored','archived','closed')
  ),
  owner_scoped as materialized (
    select * from active a
    where nullif(trim(coalesce(p_owner, '')), '') is null
       or (p_owner = '@unassigned' and a.setu_assigned_user_id is null and a.setu_assigned_invitation_id is null and nullif(btrim(a.interakt_assignee_name),'') is null)
       or (p_owner <> '@unassigned' and coalesce(a.setu_assigned_name, '') ilike '%' || p_owner || '%')
  ),
  filtered as materialized (
    select * from owner_scoped a
    where (
      nullif(trim(coalesce(p_q, '')), '') is null
      or coalesce(a.contact_name, '') ilike '%' || p_q || '%'
      or coalesce(a.person_name, '') ilike '%' || p_q || '%'
      or coalesce(a.company_name, '') ilike '%' || p_q || '%'
      or coalesce(a.brand_name, '') ilike '%' || p_q || '%'
      or coalesce(a.full_phone_number, '') ilike '%' || p_q || '%'
      or (
        p_q ~ '^\+?[0-9[:space:].()-]{6,}$'
        and length(regexp_replace(p_q,'[^0-9]','','g')) >= 6
        and regexp_replace(coalesce(a.full_phone_number,''),'[^0-9]','','g') like '%' || regexp_replace(p_q,'[^0-9]','','g') || '%'
      )
    )
    and (
      coalesce(p_status, 'all') = 'all'
      or (p_status = 'new' and a.intake_status = 'new')
      or (p_status = 'inquiries' and a.last_inbound_at is not null and a.last_outbound_at is not null and a.last_outbound_at >= a.last_inbound_at and a.needs_reply = false)
      or (p_status = 'needs_info' and a.intake_status = 'needs_info')
      or (p_status = 'ready' and a.intake_status = 'ready_to_qualify')
      or (p_status = 'needs_reply' and a.needs_reply = true)
      or (p_status = 'history_pending' and a.last_inbound_at is null)
      or (
        p_status = 'follow_up'
        and exists (
          select 1 from public.inbound_follow_ups f
          where f.organization_id = p_organization_id
            and f.inbound_staging_id = a.id
            and f.status = 'scheduled'
        )
      )
      or (
        p_status = 'overdue'
        and exists (
          select 1 from public.inbound_follow_ups f
          where f.organization_id = p_organization_id
            and f.inbound_staging_id = a.id
            and f.status = 'scheduled'
            and f.scheduled_at < now()
        )
      )
      or (
        p_status = 'due_today'
        and exists (
          select 1 from public.inbound_follow_ups f
          where f.organization_id = p_organization_id
            and f.inbound_staging_id = a.id
            and f.status = 'scheduled'
            and timezone('Asia/Kolkata', f.scheduled_at)::date = timezone('Asia/Kolkata', now())::date
        )
      )
      or (
        p_status = 'upcoming'
        and exists (
          select 1 from public.inbound_follow_ups f
          where f.organization_id = p_organization_id
            and f.inbound_staging_id = a.id
            and f.status = 'scheduled'
            and f.scheduled_at > now()
        )
      )
    )
    and (coalesce(p_guru, 'all') = 'all' or a.guru_evaluation_status = p_guru)
    and (
      coalesce(p_source, 'all') in ('all','interakt','indiamart')
      or (p_source = 'ctwa' and a.acquisition_type = 'ctwa')
      or (p_source = 'instagram' and a.ad_platform = 'instagram')
      or (p_source = 'whatsapp' and a.channel_source = 'whatsapp')
    )
  ),
  canonical_constraint as materialized (
    -- The fast lane is allowed only while the exact, not-deferrable identity
    -- constraint holds. If schema changes remove it, rank every external key.
    select exists (
      select 1 from pg_catalog.pg_constraint c
      where c.conrelid='public.lead_intake_messages'::regclass
        and c.conname='lead_intake_messages_organization_id_provider_external_mess_key'
        and c.contype='u' and c.convalidated and not c.condeferrable
        and pg_catalog.pg_get_constraintdef(c.oid)='UNIQUE (organization_id, provider, external_message_id)'
    ) as present
  ),
  scoped_messages as (
    select m.intake_id, m.id,
      case when m.provider in ('interakt','indiamart') then m.provider
        else public.stark_s52_action_key(m.provider) end provider,
      case when m.event_type in ('message_received','indiamart_enquiry','workflow_prompt','workflow_response','workflow_answer','workflow_answer_received','message_api_send_requested','message_api_sent','message_api_delivered','message_api_read','message_api_failed','interakt_manual_outbound_gap','message_campaign_sent','message_campaign_delivered','message_campaign_read','message_campaign_failed') then m.event_type
        else public.stark_s52_action_key(m.event_type) end event,
      m.direction direction,
      case when m.actor_type in ('customer','agent','bot') then m.actor_type
        else public.stark_s52_action_key(m.actor_type) end actor,
      case when m.message_type in ('text','image','document','audio','video','voice','voice_note','interactive','interactivebuttonreply','interactivelistreply','interactiveflowreply','workflowprompt') then m.message_type
        else public.stark_s52_action_key(m.message_type) end media,
      case when m.status in ('received','sent','delivered','read','failed','error','cancelled','queued','draft') then m.status
        else public.stark_s52_action_key(m.status) end status,
      coalesce(btrim(m.external_message_id), '') external_id,
      coalesce(m.provider in ('interakt','indiamart')
        and m.external_message_id = btrim(m.external_message_id),false) as canonical_input,
      case when m.direction = 'inbound' then m.received_at else m.sent_at end as at,
      coalesce(m.updated_at, '-infinity'::timestamptz) revision,
      m.callback_data
    from filtered f
    join public.lead_intake_messages m
      on m.organization_id = p_organization_id and m.intake_id = f.id
     and m.direction in ('inbound','outbound')
  ),
  receipts as (
    select m.*,
      (direction = 'inbound' and provider = 'interakt' and event = 'message_received'
        and actor = 'customer' and status = 'received' and external_id <> '') as whatsapp_receipt,
      (direction = 'inbound' and provider = 'indiamart' and event = 'indiamart_enquiry'
        and actor = 'customer' and status = 'received') as marketplace_receipt,
      case when external_id <> '' then provider || ':provider-id:' || external_id else 'internal-id:' || id end evidence_id
    from scoped_messages m
  ),
  message_facts as materialized (
    select intake_id,evidence_id,revision,at,
      external_id <> '' and (not canonical_input or not (select present from canonical_constraint)) as may_alias,
      case
        when status in ('failed','error','cancelled','queued','draft') then 'ignored'
        when actor = 'bot' or event in ('workflow_prompt','workflow_response','workflow_answer','workflow_answer_received')
          or (whatsapp_receipt and media in ('interactive','interactivebuttonreply','interactivelistreply','interactiveflowreply','workflowprompt')) then 'automation'
        when marketplace_receipt then 'marketplace'
        when whatsapp_receipt and media in ('text','image','document','audio','video','voice','voice_note') then 'whatsapp'
        when direction = 'inbound' then 'unknown_customer'
        when actor = 'agent' and provider = 'interakt' and status in ('sent','delivered','read')
          and external_id <> '' and event in ('message_api_send_requested','message_api_sent','message_api_delivered','message_api_read')
          and callback_data is not null
          and public.stark_s52_action_operator_callback(callback_data,intake_id) then 'human_outbound'
        else 'unknown_outbound'
      end as kind,
      whatsapp_receipt and status not in ('failed','error','cancelled','queued','draft') as opens_window
    from receipts
  ),
  aliased_keys as materialized (
    -- Normalization can make an irregular input collide with a canonical one.
    -- Both go through the original revision and conflict rules.
    select distinct intake_id,evidence_id from message_facts where may_alias
  ),
  ranked as (
    select m.*, dense_rank() over (partition by m.intake_id,m.evidence_id order by revision desc) as revision_rank
    from aliased_keys k join message_facts m using (intake_id,evidence_id)
  ),
  deduped as (
    select m.intake_id,m.kind,m.at,m.opens_window,false as conflicting
    from message_facts m
    where not exists (select 1 from aliased_keys k where k.intake_id=m.intake_id and k.evidence_id=m.evidence_id)
    union all
    select intake_id,min(kind) kind,min(at) at,bool_or(opens_window) opens_window,
      count(distinct (kind,at,opens_window)) > 1 as conflicting
    from ranked where revision_rank = 1 group by intake_id,evidence_id
  ),
  facts as (
    select intake_id,
      bool_or(conflicting) as conflicting,
      max(at) filter (where kind = 'whatsapp' and at <= now()) as latest_whatsapp,
      max(at) filter (where kind = 'marketplace' and at <= now()) as latest_marketplace,
      max(at) filter (where kind = 'human_outbound' and at <= now()) as latest_human,
      max(at) filter (where opens_window and at <= now()) as latest_window,
      max(at) filter (where kind = 'unknown_customer' and at <= now()) as uncertain_customer,
      max(at) filter (where kind = 'unknown_outbound' and at <= now()) as uncertain_outbound,
      bool_or(at is null and kind in ('whatsapp','marketplace','unknown_customer')) as undated_customer,
      bool_or(at is null and kind in ('human_outbound','unknown_outbound')) as undated_outbound,
      bool_or(kind = 'automation' and (at is null or at <= now())) as automation
    from deduped group by intake_id
  ),
  next_follow_up as materialized (
    select distinct on (fup.inbound_staging_id) fup.inbound_staging_id, fup.id,
      fup.scheduled_at, fup.notes, fup.status, fup.assigned_user_id
    from public.inbound_follow_ups fup
    join filtered i on i.id = fup.inbound_staging_id
    where fup.organization_id = p_organization_id and fup.status = 'scheduled'
    order by fup.inbound_staging_id, fup.scheduled_at asc nulls last, fup.id
  ),
  signals as (
    select f.*, x.conflicting,x.latest_whatsapp,x.latest_marketplace,x.latest_human,x.latest_window,
      greatest(x.latest_whatsapp,x.latest_marketplace) as latest_customer,
      greatest(x.uncertain_customer,case when x.latest_whatsapp=x.latest_marketplace then x.latest_whatsapp end) as uncertain_customer,
      x.uncertain_outbound,x.undated_customer,x.undated_outbound,x.automation,
      fu.id as follow_up_id, fu.scheduled_at as follow_up_scheduled_at,
      fu.notes as follow_up_notes, fu.status as follow_up_status, fu.assigned_user_id as follow_up_assigned_user_id,
      public.stark_s52_action_key(f.intake_status) as intake_key
    from filtered f
    left join facts x on x.intake_id = f.id
    left join next_follow_up fu on fu.inbound_staging_id = f.id
  ),
  classified_reason as (
    select s.*,
      case
        when intake_key not in ('new','needs_info','ready_to_qualify','reviewing','contacted','open') then 'unknown_intake_state'
        when action_review_at is not null then
          case when nullif(btrim(action_review_reason),'') is not null and action_review_at <= now()
            then 'manual_review' else 'manual_review_evidence_missing' end
        when conflicting then 'chronology_uncertain'
        when follow_up_status='scheduled' and follow_up_scheduled_at is null then 'follow_up_evidence_missing'
        when undated_customer or (uncertain_customer is not null
          and (latest_customer is null or uncertain_customer >= latest_customer)
          and (latest_human is null or uncertain_customer >= latest_human)) then 'unknown_message_evidence'
        when latest_customer=latest_human then 'chronology_uncertain'
        when latest_customer is not null and (latest_human is null or latest_customer>latest_human) then
          case
            when undated_outbound or uncertain_outbound>=latest_customer then 'outbound_provenance_unknown'
            when browsing_only then 'browsing_only_conflict'
            when latest_customer=latest_marketplace then 'marketplace_enquiry'
            when latest_window > now() - interval '24 hours' then 'customer_waiting_open_window'
            else 'customer_waiting_closed_window'
          end
        when follow_up_status='scheduled' then
          case when follow_up_scheduled_at<=now() then 'follow_up_due' else 'follow_up_scheduled' end
        when browsing_only then 'browsing_only'
        when latest_human is not null then 'human_reply_already_sent'
        when uncertain_outbound is not null or undated_outbound then 'outbound_provenance_unknown'
        when automation then 'workflow_or_automation_only'
        else 'no_customer_message'
      end as action_reason
    from signals s
  ),
  classified as materialized (
    select r.*, (intake_key in ('new','needs_info','ready_to_qualify','reviewing','contacted','open')
        and action_review_at is null and not coalesce(conflicting,false)) as has_signals,
      case
        when action_reason='customer_waiting_open_window' then 'reply_now'
        when action_reason in ('marketplace_enquiry','customer_waiting_closed_window','follow_up_due','follow_up_scheduled') then 'follow_up'
        when action_reason in ('browsing_only','human_reply_already_sent','workflow_or_automation_only','no_customer_message') then 'waiting'
        else 'review'
      end as action_queue
    from classified_reason r
  ),
  queue_counts as (
    select count(*) as total, count(*) filter (where action_queue='reply_now') as reply_now,
      count(*) filter (where action_queue='waiting') as waiting, count(*) filter (where action_queue='follow_up') as follow_up,
      count(*) filter (where action_queue='review') as review,
      count(*) filter (where action_reason='customer_waiting_closed_window') as reconnect,
      count(*) filter (where action_queue='follow_up' and action_reason<>'customer_waiting_closed_window') as follow_up_work
    from classified
  ),
  queue_workload as (
    select setu_assigned_user_id, count(*) as assigned,
      count(*) filter (where action_queue in ('reply_now','follow_up','review')) as pending
    from classified
    where p_count_only
    group by setu_assigned_user_id
  ),
  action_filtered as (
    select * from classified where p_action_queue is null or action_queue=p_action_queue
      or (p_action_queue='reconnect' and action_reason='customer_waiting_closed_window')
      or (p_action_queue='follow_up_work' and action_queue='follow_up' and action_reason<>'customer_waiting_closed_window')
  ),
  page_ids as materialized (
    select f.* from action_filtered f where not p_count_only
    order by
      case when p_sort = 'oldest' then f.last_inbound_at end asc nulls last,
      case when p_sort = 'oldest' then f.source_created_at end asc nulls last,
      case when p_sort = 'score' then f.qualification_score end desc nulls last,
      case when p_sort = 'score' then f.last_inbound_at end desc nulls last,
      case when p_sort = 'name' then f.contact_name end asc nulls last,
      case when coalesce(p_sort, 'recent') not in ('oldest','score','name') then f.last_inbound_at end desc nulls last,
      case when coalesce(p_sort, 'recent') not in ('oldest','score','name') then f.source_modified_at end desc nulls last,
      f.id
    limit greatest(1, least(coalesce(p_limit, 15), 50))
    offset greatest(coalesce(p_offset, 0), 0)
  ),
  page_rows as (
    select
      s.*,
      preview.inbox_message_preview,
      p.follow_up_id, p.follow_up_scheduled_at, p.follow_up_notes, p.follow_up_status, p.follow_up_assigned_user_id,
      jsonb_build_object(
        'queue',p.action_queue,
        'reason',case when p.action_reason='browsing_only_conflict' then 'browsing_only' else p.action_reason end,
        'whatsappReplyWindowOpen',coalesce(p.has_signals and p.latest_window>now()-interval '24 hours',false),
        'latestCustomerMessageAt',case when p.has_signals then p.latest_customer end,
        'latestHumanReplyAt',case when p.has_signals then p.latest_human end,
        'followUpDue',coalesce(p.follow_up_status='scheduled' and p.follow_up_scheduled_at<=now()
          and p.has_signals,false)
      ) as next_action
    from page_ids p
    join public.lead_intake_staging s on s.id=p.id and s.organization_id=p_organization_id
    left join lateral (
      select left(btrim(m.message_text), 180) as inbox_message_preview
      from public.lead_intake_messages m
      where m.organization_id=p_organization_id and m.intake_id=p.id
        and m.direction='inbound' and lower(m.message_type)='text'
        and m.status='received' and nullif(btrim(m.message_text),'') is not null
        and left(btrim(m.message_text),1) not in ('{','[')
      order by coalesce(m.received_at,m.sent_at,m.created_at) desc
      limit 1
    ) preview on true
    order by
      case when p_sort = 'oldest' then s.last_inbound_at end asc nulls last,
      case when p_sort = 'oldest' then s.source_created_at end asc nulls last,
      case when p_sort = 'score' then s.qualification_score end desc nulls last,
      case when p_sort = 'score' then s.last_inbound_at end desc nulls last,
      case when p_sort = 'name' then s.contact_name end asc nulls last,
      case when coalesce(p_sort, 'recent') not in ('oldest','score','name') then s.last_inbound_at end desc nulls last,
      case when coalesce(p_sort, 'recent') not in ('oldest','score','name') then s.source_modified_at end desc nulls last,
      s.id
  ),
  stats as (
    select
      count(*) as active,
      count(*) filter (where needs_reply = true) as needs_reply,
      count(*) filter (where intake_status = 'needs_info') as needs_info,
      count(*) filter (where intake_status = 'ready_to_qualify') as ready,
      count(*) filter (where guru_evaluation_status = 'evaluated') as evaluated,
      count(*) filter (where guru_evaluation_status in ('pending','partial_history')) as pending,
      count(*) filter (where guru_evaluation_status = 'new_evidence') as new_evidence,
      count(*) filter (where last_inbound_at is not null and last_outbound_at is not null and last_outbound_at >= last_inbound_at and needs_reply = false) as inquiries
    from owner_scoped
  ),
  follow_up_stats as (
    select
      count(distinct a.id) filter (where f.status = 'scheduled') as follow_ups,
      count(distinct a.id) filter (where f.status = 'scheduled' and f.scheduled_at < now()) as overdue,
      count(distinct a.id) filter (
        where f.status = 'scheduled'
          and timezone('Asia/Kolkata', f.scheduled_at)::date = timezone('Asia/Kolkata', now())::date
      ) as due_today
    from owner_scoped a
    left join public.inbound_follow_ups f
      on f.organization_id = p_organization_id
     and f.inbound_staging_id = a.id
     and f.status = 'scheduled'
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(to_jsonb(r)) from page_rows r), '[]'::jsonb),
    'stats', jsonb_build_object(
      'filteredCount', (select count(*) from action_filtered),
      'actionCounts', (select jsonb_build_object('reply_now',reply_now,'follow_up',follow_up,'waiting',waiting,'review',review) from queue_counts),
      'inboxFacets', (select jsonb_build_object('reconnect',reconnect,'follow_up_work',follow_up_work) from queue_counts),
      'actionTotal', (select total from queue_counts),
      'actionWorkload', coalesce((
        select jsonb_agg(jsonb_build_object('userId',setu_assigned_user_id,'assigned',assigned,'pending',pending)
          order by pending desc, setu_assigned_user_id nulls last) from queue_workload
      ), '[]'::jsonb),
      'active', coalesce((select active from stats), 0),
      'needsReply', coalesce((select needs_reply from stats), 0),
      'needsInfo', coalesce((select needs_info from stats), 0),
      'ready', coalesce((select ready from stats), 0),
      'evaluated', coalesce((select evaluated from stats), 0),
      'pending', coalesce((select pending from stats), 0),
      'newEvidence', coalesce((select new_evidence from stats), 0),
      'inquiries', coalesce((select inquiries from stats), 0),
      'followUps', coalesce((select follow_ups from follow_up_stats), 0),
      'overdue', coalesce((select overdue from follow_up_stats), 0),
      'dueToday', coalesce((select due_today from follow_up_stats), 0),
      'browsingHidden', (select count(*) from base where sales_queue_suppressed = true)
    )
  );
$function$;
DO $verify$ BEGIN IF NOT EXISTS (
  SELECT 1 FROM pg_catalog.pg_proc
  WHERE oid='public.stark_inbound_workspace_action_page(uuid,uuid,text,text,text,text,text,text,integer,integer,text,text,boolean)'::regprocedure
    AND md5(prosrc)='7d0a7effc8b4ad72414a145b2e751825'
    AND NOT prosecdef
    AND NOT has_function_privilege('authenticated',oid,'EXECUTE')
    AND NOT has_function_privilege('anon',oid,'EXECUTE')
    AND has_function_privilege('service_role',oid,'EXECUTE')
) THEN RAISE EXCEPTION 'Unexpected inbound action page definition or grants; aborted'; END IF; END $verify$;
