-- This isolated bucket is not used by the legacy SMC attachment uploader.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('smc-s52-quote-reference', 'smc-s52-quote-reference', false, 1048576, array['image/png']);

create table public.smc_s52_quote_reference (
  issue_id uuid primary key references public.sprint_issues(id) on delete restrict,
  organization_id uuid not null references public.organizations(id) on delete restrict
    check (organization_id = '3327b9a7-aadb-44b0-9793-30c4045d3c92'::uuid),
  issue_ref text not null unique check (issue_ref = 'S52-PBI-024'),
  object_id uuid not null unique,
  size_bytes integer not null check (size_bytes between 45 and 1048576),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.smc_s52_quote_reference enable row level security;
alter table public.smc_s52_quote_reference force row level security;
revoke all on table public.smc_s52_quote_reference from public, anon, authenticated, service_role;
grant select, insert on table public.smc_s52_quote_reference to service_role;
-- No new storage.objects policies. Only the server service-role client can access
-- this private bucket; existing SMC and client attachment access is unchanged.
