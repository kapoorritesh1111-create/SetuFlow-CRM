begin;
alter table public.setu_chat_push_subscriptions
  add column message_alerts boolean not null default false;

-- A retry of an already-saved pricing request must never buzz devices again.
create table public.setu_chat_pricing_push_claims (
  message_id uuid primary key references public.chat_messages(id) on delete cascade
);
alter table public.setu_chat_pricing_push_claims enable row level security;
revoke all on table public.setu_chat_pricing_push_claims from public, anon, authenticated;
grant select, insert on table public.setu_chat_pricing_push_claims to service_role;
commit;
