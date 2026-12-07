begin;

create table public.stark_packaging_item_codes (
  organization_id uuid not null references public.organizations(id) on delete restrict
    check (organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid),
  identity_key text not null check (identity_key ~ '^[a-f0-9]{64}$'),
  code_prefix text not null check (code_prefix ~ '^[A-Z0-9]{2,4}-[0-9XGPD-]{1,32}$'),
  item_number bigint generated always as identity,
  created_at timestamptz not null default now(),
  primary key (organization_id,identity_key),
  unique (item_number)
);
alter table public.stark_packaging_item_codes enable row level security;
alter table public.stark_packaging_item_codes force row level security;
revoke all on public.stark_packaging_item_codes from public,anon,authenticated,service_role;

-- The unique key ensures simultaneous drafts reuse the same allocated number.
-- No allocation for saved catalog codes or rows that lack a verified size.
create function public.app_stark_allocate_packaging_item_codes(p_items jsonb)
returns table(identity_key text,item_code text)
language plpgsql security definer set search_path=pg_catalog,public
as $$
declare stark constant uuid := 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
begin
  if jsonb_typeof(p_items) is distinct from 'object' or octet_length(p_items::text)>30000
    or exists(select 1 from jsonb_each_text(p_items) kv
      where kv.key !~ '^[a-f0-9]{64}$' or kv.value is null or kv.value !~ '^[A-Z0-9]{2,4}-[0-9XGPD-]{1,32}$')
  then raise exception 'Invalid item identity or dimensions.' using errcode='22023'; end if;
  insert into public.stark_packaging_item_codes(organization_id,identity_key,code_prefix)
  select stark,kv.key,kv.value from jsonb_each_text(p_items) kv
  where not exists(select 1 from public.stark_packaging_item_codes s where s.organization_id=stark and s.identity_key=kv.key)
  order by kv.key on conflict on constraint stark_packaging_item_codes_pkey do nothing;
  return query select s.identity_key,s.code_prefix||'-'||
    lpad(s.item_number::text,greatest(2,length(s.item_number::text)),'0')
  from public.stark_packaging_item_codes s
  where s.organization_id=stark and p_items?s.identity_key;
end;
$$;
revoke all on function public.app_stark_allocate_packaging_item_codes(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.app_stark_allocate_packaging_item_codes(jsonb) to service_role;

commit;
