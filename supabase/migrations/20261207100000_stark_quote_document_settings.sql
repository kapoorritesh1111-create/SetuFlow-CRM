-- Opt-in quotation settings. Deliberately no seed or additional access for logged-in clients.
create table public.stark_quote_document_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  config jsonb not null check (jsonb_typeof(config) = 'object' and octet_length(config::text) <= 12000),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  constraint stark_quote_document_settings_organization_only
    check (organization_id = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a'::uuid)
);

alter table public.stark_quote_document_settings enable row level security;
alter table public.stark_quote_document_settings force row level security;

revoke all on table public.stark_quote_document_settings from public, anon, authenticated, service_role;
grant select, insert, update on table public.stark_quote_document_settings to service_role;
