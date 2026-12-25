-- Stark Interakt: provider-owned assignment, no fallback guessing.
CREATE OR REPLACE FUNCTION public.assign_stark_inbound_sales_owner()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare v_choice record; v_provider text := lower(coalesce(new.source_provider,'')); v_interakt_name text;
begin
 if new.organization_id <> 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid or v_provider not in ('interakt','indiamart') then return new; end if;
 if new.setu_assigned_user_id is not null or new.setu_assigned_invitation_id is not null or nullif(btrim(new.setu_assigned_email),'') is not null then return new; end if;
 if v_provider='indiamart' then
  select om.user_id,lower(p.email) email,coalesce(nullif(p.full_name,''),p.email) display_name into v_choice
  from public.organization_members om join public.profiles p on p.id=om.user_id
  join public.user_roles ur on ur.organization_member_id=om.id join public.roles r on r.id=ur.role_id
  where om.organization_id=new.organization_id and om.is_active
    and om.is_internal_support is not true
    and lower(btrim(coalesce(p.full_name,''))) not like 'support@%'
    and lower(p.email)='anita.singh@starkpackmate.com'
   and lower(r.name) in ('sales','field_sales') and (r.organization_id is null or r.organization_id=new.organization_id) limit 1;
  if v_choice.user_id is null then return new; end if;
  new.setu_assignment_origin:='indiamart';
 else
  v_interakt_name:=lower(regexp_replace(btrim(coalesce(new.interakt_assignee_name,'')),'[[:space:]]+',' ','g'));
  if v_interakt_name<>'' then
   select om.user_id,lower(p.email) email,coalesce(nullif(p.full_name,''),p.email) display_name into v_choice
   from public.organization_members om join public.profiles p on p.id=om.user_id
   join public.user_roles ur on ur.organization_member_id=om.id join public.roles r on r.id=ur.role_id
   where om.organization_id=new.organization_id and om.is_active and lower(r.name) in ('sales','field_sales') and (r.organization_id is null or r.organization_id=new.organization_id)
    and lower(btrim(p.email)) not like 'support@%'
    and om.is_internal_support is not true
    and lower(btrim(coalesce(p.full_name,''))) not like 'support@%'
    and (v_interakt_name=lower(regexp_replace(btrim(coalesce(p.full_name,'')),'[[:space:]]+',' ','g'))
      or v_interakt_name=lower(p.email)
      or (v_interakt_name='simran simran' and lower(p.email)='cse@starkpackmate.com'))
   order by p.full_name limit 1;
   if v_choice.user_id is null then return new; end if;
   new.setu_assignment_origin:='interakt';
  else
   -- Missing provider evidence is pending, never a personal allocation.
   return new;
  end if;
 end if;
 new.setu_assigned_user_id:=v_choice.user_id;
 new.setu_assigned_invitation_id:=null;
 new.setu_assigned_email:=v_choice.email;
 new.setu_assigned_name:=v_choice.display_name;
 new.setu_assigned_at:=coalesce(new.setu_assigned_at,now());
 return new;
end;
$function$;
