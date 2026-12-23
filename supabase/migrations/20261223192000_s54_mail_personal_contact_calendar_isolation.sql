-- Sprint 54: isolated address book, calendar owner-only boundary. No historical copy/backfill.
begin;
create table public.mail_personal_contacts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  first_name text not null default '', last_name text not null default '',
  company text, job_title text, department text, contact_role text, email text,
  phone text, whatsapp_number text, relationship_type text not null default 'other',
  archived_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (first_name <> '' or last_name <> '' or coalesce(company,'') <> ''),
  check (coalesce(email,'') <> '' or coalesce(phone,'') <> '' or coalesce(whatsapp_number,'') <> '')
);
create unique index mail_personal_contacts_email_idx on public.mail_personal_contacts(organization_id,created_by,lower(email)) where email is not null and archived_at is null;
create index mail_personal_contacts_owner_idx on public.mail_personal_contacts(organization_id,created_by,last_name,first_name);
alter table public.mail_personal_contacts enable row level security;
revoke all on public.mail_personal_contacts from public,anon,authenticated;
grant select,insert,update on public.mail_personal_contacts to authenticated;
-- Authorization requires an active readable mailbox plus current membership and Mail grant.
create policy mail_personal_contacts_own on public.mail_personal_contacts
for all to authenticated
using (
  created_by=(select auth.uid())
  and exists(select 1 from public.organization_members m where m.organization_id=mail_personal_contacts.organization_id and m.user_id=(select auth.uid()) and m.is_active)
  and exists(select 1 from public.org_module_grants g where g.organization_id=mail_personal_contacts.organization_id and g.module_key='setu_mail' and g.enabled)
  and not exists(select 1 from public.organization_member_product_access p where p.organization_id=mail_personal_contacts.organization_id and p.user_id=(select auth.uid()) and not p.mail_enabled)
  and exists(select 1 from public.mail_mailbox_access a join public.mail_mailboxes b on b.id=a.mailbox_id and b.organization_id=a.organization_id and b.status='active' where a.organization_id=mail_personal_contacts.organization_id and a.user_id=(select auth.uid()) and a.can_read)
)
with check (
  created_by=(select auth.uid())
  and exists(select 1 from public.organization_members m where m.organization_id=mail_personal_contacts.organization_id and m.user_id=(select auth.uid()) and m.is_active)
  and exists(select 1 from public.org_module_grants g where g.organization_id=mail_personal_contacts.organization_id and g.module_key='setu_mail' and g.enabled)
  and not exists(select 1 from public.organization_member_product_access p where p.organization_id=mail_personal_contacts.organization_id and p.user_id=(select auth.uid()) and not p.mail_enabled)
  and exists(select 1 from public.mail_mailbox_access a join public.mail_mailboxes b on b.id=a.mailbox_id and b.organization_id=a.organization_id and b.status='active' where a.organization_id=mail_personal_contacts.organization_id and a.user_id=(select auth.uid()) and a.can_read)
);
-- Neither the owner nor a CRM application can change the ownership of an existing address book row.
create function public.mail_personal_contact_guard() returns trigger language plpgsql set search_path='' as $$
begin
  if new.organization_id is distinct from old.organization_id or new.created_by is distinct from old.created_by then
    raise exception 'Personal contact ownership cannot change';
  end if;
  new.updated_at=now();
  return new;
end $$;
create trigger mail_personal_contact_guard before update on public.mail_personal_contacts for each row execute function public.mail_personal_contact_guard();
-- Existing CRM rows are unchanged. New mail events carry an immutable owner-only marker.
alter table public.calendar_events add column mail_private boolean not null default false;
alter table public.calendar_events add constraint calendar_mail_private_visibility check (not mail_private or visibility='private');
create function public.calendar_mail_private_guard() returns trigger language plpgsql set search_path='' as $$
begin
  if new.mail_private is distinct from old.mail_private or (old.mail_private and (new.owner_user_id is distinct from old.owner_user_id or new.organization_id is distinct from old.organization_id)) then
    raise exception 'Private Mail calendar ownership cannot change';
  end if;
  return new;
end $$;
create trigger calendar_mail_private_guard before update on public.calendar_events for each row execute function public.calendar_mail_private_guard();
create policy calendar_mail_private_owner_boundary on public.calendar_events
as restrictive for all to authenticated
using (not mail_private or owner_user_id=(select auth.uid()))
with check (not mail_private or owner_user_id=(select auth.uid()));
-- Owner-only parent policy also protects attendee response tokens and metadata read through child APIs.
create policy calendar_mail_private_attendees_boundary on public.calendar_attendees as restrictive for all to authenticated
using (exists(select 1 from public.calendar_events e where e.id=event_id and e.organization_id=calendar_attendees.organization_id))
with check (exists(select 1 from public.calendar_events e where e.id=event_id and e.organization_id=calendar_attendees.organization_id));
create policy calendar_mail_private_reminders_boundary on public.calendar_reminders as restrictive for all to authenticated
using (exists(select 1 from public.calendar_events e where e.id=event_id and e.organization_id=calendar_reminders.organization_id))
with check (exists(select 1 from public.calendar_events e where e.id=event_id and e.organization_id=calendar_reminders.organization_id));
create policy calendar_mail_private_links_boundary on public.calendar_event_links as restrictive for all to authenticated
using (exists(select 1 from public.calendar_events e where e.id=event_id and e.organization_id=calendar_event_links.organization_id))
with check (exists(select 1 from public.calendar_events e where e.id=event_id and e.organization_id=calendar_event_links.organization_id and not e.mail_private));
commit;
