-- Preserve the existing Preview-only origins and permit only the canonical
-- production SETU Chat host. RLS and existing service-role grants are unchanged.
alter table public.setu_chat_push_subscriptions
  drop constraint if exists setu_chat_push_subscriptions_origin_check,
  add constraint setu_chat_push_subscriptions_origin_check
    check (origin = 'https://www.setuflowcrm.com' or origin ~ '^https://[a-z0-9][a-z0-9-]*[.]vercel[.]app$');
