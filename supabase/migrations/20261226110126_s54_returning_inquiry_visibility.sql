-- Read-only projection of a NEW inquiry on an already-converted contact.
-- No parent staging/CRM RLS widening, reassignment, duplicate Lead or data mutation.
create or replace function public.stark_returning_inquiry_page(
  p_organization_id uuid,
  p_viewer_id uuid,
  p_q text default null,
  p_inbox text default 'team',
  p_owner text default null,
  p_limit integer default 15,
  p_offset integer default 0,
  p_inquiry_id uuid default null
) returns jsonb
language sql stable security invoker set search_path = ''
as $$
with permissions as (
  select
    coalesce(bool_or(lower(r.name) in ('owner','admin','manager')),false) is_manager,
    coalesce(bool_or(lower(r.name)='sales' and om.is_internal_support is not true),false) is_sales,
    coalesce(bool_or(lower(r.name)='field_sales'),false) is_field
  from public.organization_members om
  join public.user_roles ur on ur.organization_member_id=om.id
  join public.roles r on r.id=ur.role_id and (r.organization_id is null or r.organization_id=om.organization_id)
  where om.organization_id=p_organization_id
    and om.user_id=p_viewer_id and om.is_active is true
    and p_organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid
), access as (
  select is_manager, (is_manager or (is_sales and not is_field and p_viewer_id in (
    '4898db58-98ec-487f-a11f-15e2ed30d102'::uuid,'f5f75158-493a-4827-8b6c-721d440ebd85'::uuid))) allowed
  from permissions
), query_text as (
  select lower(btrim(left(coalesce(p_q,''),80))) q,
         regexp_replace(left(coalesce(p_q,''),80),'[^0-9]','','g') digits
), eligible as materialized (
  select i.id inquiry_id, i.intake_id, i.started_at, i.last_activity_at, i.status,
    coalesce(nullif(btrim(s.contact_name),''),nullif(btrim(s.person_name),''),'Unnamed contact') contact_name,
    coalesce(nullif(btrim(s.full_phone_number),''),nullif(btrim(s.phone_number),'')) phone,
    case when l.owner_user_id is null then 'Unassigned CRM lead'
      else coalesce(nullif(btrim(p.full_name),''),'Assigned CRM owner') end crm_owner,
    case when a.is_manager or l.owner_user_id=p_viewer_id then l.id else null end crm_lead_id,
    l.owner_user_id
  from public.lead_intake_inquiries i
  join public.lead_intake_staging s on s.id=i.intake_id and s.organization_id=i.organization_id
  join public.leads l on l.id=s.qualified_lead_id and l.organization_id=i.organization_id
  left join public.profiles p on p.id=l.owner_user_id
  cross join access a
  cross join query_text q
  where a.allowed
    and i.organization_id=p_organization_id and i.provider='interakt'
    and s.source_provider='interakt' and i.source_kind='live'
    and i.qualified_lead_id is null and i.ended_at is null
    and lower(i.status) in ('new','reviewing','open')
    and s.qualified_at is not null and i.started_at>s.qualified_at
    and exists (select 1 from public.lead_intake_messages m
      where m.organization_id=i.organization_id and m.intake_id=i.intake_id and m.inquiry_id=i.id
        and m.provider='interakt' and m.direction='inbound' and m.actor_type='customer' and m.event_type='message_received')
    and (p_inquiry_id is null or i.id=p_inquiry_id)
    and (p_inquiry_id is not null or q.q='' or strpos(lower(coalesce(s.contact_name,'')||' '||coalesce(s.person_name,'')),q.q)>0
      or (length(q.digits)>=3 and strpos(regexp_replace(coalesce(s.full_phone_number,s.phone_number,''),'[^0-9]','','g'),q.digits)>0))
    and (p_inquiry_id is not null or case coalesce(p_inbox,'team')
      when 'mine' then l.owner_user_id=p_viewer_id
      when 'unassigned' then l.owner_user_id is null
      when 'team' then true
      when 'owner' then true
      else false end)
    and (p_inquiry_id is not null or nullif(btrim(coalesce(p_owner,'')),'') is null
      or lower(btrim(p_owner)) in (lower(l.owner_user_id::text),lower(coalesce(p.full_name,'')),lower(coalesce(p.email,''))))
), limited as (
  select * from eligible
  order by last_activity_at desc,inquiry_id desc
  limit greatest(1,least(coalesce(p_limit,15),30))
  offset greatest(0,least(coalesce(p_offset,0),100000))
), projected as (
  select l.inquiry_id,l.started_at,l.last_activity_at,l.status,l.contact_name,l.phone,l.crm_owner,l.crm_lead_id,
    latest.preview,
    case when p_inquiry_id is not null then
      (select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'at',m.at,'text',m.body,'type',m.message_type)
             order by m.at asc,m.id asc),'[]'::jsonb)
       from (select m.id,coalesce(m.received_at,m.created_at) at,left(m.message_text,4000) body,m.message_type
         from public.lead_intake_messages m
         where m.organization_id=p_organization_id and m.intake_id=l.intake_id and m.inquiry_id=l.inquiry_id
           and m.provider='interakt' and m.direction='inbound' and m.actor_type='customer' and m.event_type='message_received'
         order by coalesce(m.received_at,m.created_at) desc,m.id desc limit 50) m)
      else '[]'::jsonb end messages
  from limited l
  left join lateral (
    select left(m.message_text,160) preview from public.lead_intake_messages m
    where m.organization_id=p_organization_id and m.intake_id=l.intake_id and m.inquiry_id=l.inquiry_id
      and m.provider='interakt' and m.direction='inbound' and m.actor_type='customer' and m.event_type='message_received'
    order by coalesce(m.received_at,m.created_at) desc,m.id desc limit 1
  ) latest on true
)
select jsonb_build_object(
  'allowed',(select allowed from access),
  'total',(select count(*) from eligible),
  'rows',(select coalesce(jsonb_agg(to_jsonb(projected) order by last_activity_at desc,inquiry_id desc),'[]'::jsonb) from projected)
);
$$;
revoke all on function public.stark_returning_inquiry_page(uuid,uuid,text,text,text,integer,integer,uuid) from public,anon,authenticated;
grant execute on function public.stark_returning_inquiry_page(uuid,uuid,text,text,text,integer,integer,uuid) to service_role;
