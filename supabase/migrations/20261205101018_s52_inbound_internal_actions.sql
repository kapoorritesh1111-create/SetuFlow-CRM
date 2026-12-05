-- Assignment and write share the same locked row. No provider calls.
alter table public.lead_intake_staging
  add column if not exists action_review_reason text,
  add column if not exists action_review_at timestamptz;

create function public.record_stark_inbound_internal_action(
  p_organization_id uuid,
  p_intake_id uuid,
  p_actor_user_id uuid,
  p_actor_name text,
  p_action text,
  p_body text,
  p_manager boolean default false
) returns uuid
language plpgsql
set search_path = ''
as $function$
declare
  item public.lead_intake_staging%rowtype;
  action_at timestamptz := pg_catalog.now();
  body text := pg_catalog.btrim(coalesce(p_body, ''));
  event text;
  event_label text;
  event_id uuid;
begin
  if p_actor_user_id is null or p_action is null
     or p_action not in ('note','review','clear_review')
     or (p_action = 'note' and (body = '' or pg_catalog.char_length(body) > 2000))
     or (p_action = 'review' and (body = '' or pg_catalog.char_length(body) > 400))
  then raise exception 'Invalid inbound action' using errcode = '22023'; end if;

  select s.* into item from public.lead_intake_staging s
  where s.organization_id = p_organization_id and s.id = p_intake_id
    and s.source_provider in ('interakt', 'indiamart')
  for update;
  if not found then raise exception 'Inbound inquiry not found' using errcode = 'P0002'; end if;
  if not coalesce(p_manager, false)
     and item.setu_assigned_user_id is distinct from p_actor_user_id
  then raise exception 'This inbound inquiry is not assigned to you.' using errcode = '42501'; end if;

  if p_action <> 'note' and (item.qualified_lead_id is not null or item.bad_inquiry_at is not null
    or item.sales_queue_suppressed is true
    or coalesce(item.intake_status, '') not in ('new','needs_info','ready_to_qualify','reviewing','contacted','open'))
  then raise exception 'Only active inquiries can be marked for review.' using errcode = '22023'; end if;

  if p_action = 'note' then
    event := 'internal_note';
    event_label := 'Internal note';
  elsif p_action = 'review' then
    event := 'inbound_manual_review';
    event_label := 'Marked for review';
    update public.lead_intake_staging set action_review_reason = body, action_review_at = action_at where id = item.id;
  else
    if item.action_review_at is null then return null; end if;
    event := 'inbound_manual_review_cleared';
    event_label := 'Review cleared';
    body := 'Manual review cleared';
    update public.lead_intake_staging set action_review_reason = null, action_review_at = null where id = item.id;
  end if;

  insert into public.lead_intake_messages
    (organization_id,intake_id,provider,external_message_id,event_type,direction,actor_type,actor_name,message_type,message_text,message_payload,sent_at,status,updated_at)
  values
    (item.organization_id,item.id,item.source_provider,('setu-internal:' || pg_catalog.gen_random_uuid()::text),event,'system','agent',
    pg_catalog.left(p_actor_name,160),event_label,body,
    pg_catalog.jsonb_build_object('actor_user_id',p_actor_user_id,'source', case when p_action='note' then 'inbound_quick_note' else 'inbound_manual_review' end),
    action_at,'logged',action_at)
  returning id into event_id;

  if p_action = 'note' and item.qualified_lead_id is not null then
    insert into public.lead_activities (organization_id,lead_id,actor_user_id,kind,message,occurred_at)
      select l.organization_id,l.id,p_actor_user_id,'crm_note',body,action_at
      from public.leads l where l.id=item.qualified_lead_id and l.organization_id=item.organization_id;
  end if;

  return event_id;
end
$function$;

revoke all on function public.record_stark_inbound_internal_action(uuid,uuid,uuid,text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.record_stark_inbound_internal_action(uuid,uuid,uuid,text,text,text,boolean) to service_role;
