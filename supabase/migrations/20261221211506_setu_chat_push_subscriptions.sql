-- Preview-only device registrations. No change to CRM/Mail tables or subscriptions.
create table if not exists public.setu_chat_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  origin text not null check (origin ~ '^https://[a-z0-9][a-z0-9-]*[.]vercel[.]app$'),
  endpoint text not null unique check (length(endpoint) between 8 and 2048),
  auth_key text not null check (auth_key ~ '^[A-Za-z0-9_-]{22}$'),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  last_seen_at timestamptz not null default now()
);
create index if not exists setu_chat_push_recipient_idx on public.setu_chat_push_subscriptions
  (organization_id, user_id, origin, last_seen_at desc);

alter table public.setu_chat_push_subscriptions enable row level security;
revoke all on table public.setu_chat_push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on table public.setu_chat_push_subscriptions to service_role;
