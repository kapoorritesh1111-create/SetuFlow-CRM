-- Stark Packmate: a committed accepted-version order is proof of a CRM win.
-- The deferred order hook participates in the same transaction as the handoff.
-- Drafts, cancellations, and unlinked/mismatched records are not conversions.
create or replace function public.stark_record_order_lead_win(p_order_id uuid, p_history boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  evidence record;
  buyer record;
  win_stage uuid;
  n_stages integer;
  effective_at timestamptz;
  actor uuid;
  already_counted boolean;
  already_won boolean;
begin
  select o.id, o.organization_id, o.lead_id, o.created_at as order_created_at,
         o.created_by as order_creator, c.commercial_handoff_at
    into evidence
  from public.orders o
  join public.contracts c on c.id = o.legacy_contract_id
    and c.organization_id = o.organization_id
    and c.lead_id = o.lead_id
    and c.quote_id = o.source_quote_id
    and c.accepted_quote_version_id = o.source_quote_version_id
  join public.quotes q on q.id = o.source_quote_id
    and q.organization_id = o.organization_id
    and q.lead_id = o.lead_id
    and q.accepted_version_id = o.source_quote_version_id
  where o.id = p_order_id
    and o.organization_id = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
    and o.status in ('active', 'completed')
    and o.cancelled_at is null and o.order_lifecycle_status <> 'cancelled'
    and q.status = 'accepted' and c.status = 'signed'
    and c.commercial_handoff_at is not null;
  if not found then return false; end if;

  select l.id, l.pipeline_id, l.stage_id, l.created_at, s.is_won, s.is_lost
    into buyer
  from public.leads l
  join public.pipelines p on p.id = l.pipeline_id and p.organization_id = l.organization_id
    and p.lead_type in ('buyer', 'both')
  left join public.pipeline_stages s on s.id = l.stage_id and s.pipeline_id = p.id
  where l.id = evidence.lead_id and l.organization_id = evidence.organization_id
    and l.lead_type = 'buyer' and (l.stage_id is null or s.id is not null)
  for update of l;
  if not found then return false; end if;

  select count(*), (array_agg(s.id))[1] into n_stages, win_stage
  from public.pipeline_stages s
  where s.pipeline_id = buyer.pipeline_id and s.is_closed and s.is_won and not s.is_lost;
  if n_stages <> 1 then return false; end if;

  already_won := coalesce(buyer.is_won and not buyer.is_lost, false);
  select exists(
    select 1 from public.lead_stage_history h
    join public.pipeline_stages dst on dst.id = h.to_stage_id and dst.is_won and not dst.is_lost
    left join public.pipeline_stages src on src.id = h.from_stage_id
    where h.organization_id = evidence.organization_id and h.lead_id = buyer.id
      and not coalesce(src.is_won, false)
  ) into already_counted;
  if already_won and already_counted then return false; end if;

  if p_history then
    -- A pre-handoff order row can be a draft first. Do not guess its activation
    -- date or override a subsequent explicit CRM decision in a historical pass.
    if evidence.order_created_at < evidence.commercial_handoff_at
      or coalesce(buyer.is_lost, false) then return false; end if;
    effective_at := evidence.order_created_at;
    if not already_won and exists(
      select 1 from public.lead_stage_history h
      where h.organization_id = evidence.organization_id and h.lead_id = buyer.id
        and h.changed_at > effective_at
    ) then return false; end if;
    actor := evidence.order_creator;
  else
    effective_at := statement_timestamp();
    actor := auth.uid();
    if actor is null and evidence.order_created_at >= evidence.commercial_handoff_at then
      actor := evidence.order_creator;
    end if;
  end if;
  if effective_at < buyer.created_at or effective_at > clock_timestamp() then return false; end if;
  -- Leave system attribution empty rather than assigning the win to a guessed user.
  if actor is not null and not exists(
    select 1 from public.organization_members m
    where m.organization_id = evidence.organization_id and m.user_id = actor
  ) then actor := null; end if;

  if not already_won then
    update public.leads set stage_id = win_stage
    where id = buyer.id and organization_id = evidence.organization_id;
  end if;
  insert into public.lead_stage_history
    (organization_id, lead_id, from_stage_id, to_stage_id, changed_at, changed_by, note)
  values (evidence.organization_id, buyer.id,
    case when p_history or already_won then null else buyer.stage_id end,
    win_stage, effective_at, actor,
    'Won from confirmed order ' || evidence.id::text ||
      case when p_history then ' (historical order evidence).' else '.' end);
  return true;
end
$function$;

revoke all on function public.stark_record_order_lead_win(uuid, boolean) from public, anon, authenticated;
grant execute on function public.stark_record_order_lead_win(uuid, boolean) to service_role;

create or replace function public.stark_order_lead_win_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform public.stark_record_order_lead_win(new.id, false);
  return null;
end
$function$;

revoke all on function public.stark_order_lead_win_trigger() from public, anon, authenticated;

create constraint trigger trg_stark_record_order_lead_win
after insert or update of status, order_lifecycle_status, cancelled_at, organization_id,
  legacy_contract_id, lead_id, source_quote_id, source_quote_version_id on public.orders
deferrable initially deferred for each row
when (new.organization_id = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
  and new.status in ('active','completed') and new.cancelled_at is null)
execute function public.stark_order_lead_win_trigger();

-- Run only for the one client. Existing recorded wins are not duplicated or
-- rewritten. A qualifying historical order without a win uses its original date.
do $backfill$
declare order_id uuid;
begin
  for order_id in
    select o.id from public.orders o
    where o.organization_id = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
      and o.status in ('active','completed') and o.cancelled_at is null
    order by o.created_at, o.id
  loop
    perform public.stark_record_order_lead_win(order_id, true);
  end loop;
end
$backfill$;
