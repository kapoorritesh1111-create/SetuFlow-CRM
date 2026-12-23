-- Additive release candidate. Apply only as an explicitly approved migration;
-- no existing files, quota, privileges, or storage policies are changed.
-- Roll back application by disabling Drive; retain access/audit rows for review.
create table public.workspace_drive_member_grants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  owner_user_id uuid not null,
  recipient_user_id uuid not null,
  recipient_email text not null,
  target_kind text not null check (target_kind in ('file','folder')),
  target_id uuid not null,
  target_name text not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (owner_user_id <> recipient_user_id),
  check (length(recipient_email) between 3 and 254)
);
create index workspace_drive_member_grants_owner_idx on public.workspace_drive_member_grants(organization_id,owner_user_id,created_at desc);
create index workspace_drive_member_grants_recipient_idx on public.workspace_drive_member_grants(organization_id,recipient_user_id,expires_at) where revoked_at is null;
create table public.workspace_drive_member_grant_files (
  grant_id uuid not null references public.workspace_drive_member_grants(id) on delete restrict,
  file_id uuid not null references public.workspace_drive_pilot_files(id) on delete restrict,
  share_epoch integer not null check (share_epoch >= 0),
  primary key(grant_id,file_id)
);
alter table public.workspace_drive_member_grants enable row level security;
alter table public.workspace_drive_member_grant_files enable row level security;
revoke all on public.workspace_drive_member_grants,public.workspace_drive_member_grant_files from public,anon,authenticated;
grant select,insert,update on public.workspace_drive_member_grants to service_role;
grant select,insert on public.workspace_drive_member_grant_files to service_role;
-- Only service_role executes these invoker functions. Actor scope must come
-- from a verified app session; independently recheck membership/entitlement.
create function public.workspace_drive_member_gate(p_org uuid,p_user uuid) returns boolean
language sql stable set search_path='' as $$
select exists(select 1 from public.organization_members where organization_id=p_org and user_id=p_user and is_active)
  and exists(select 1 from public.org_module_grants where organization_id=p_org and module_key='setu_mail' and enabled)
  and exists(select 1 from public.mail_entitlements where organization_id=p_org and status='active' and storage_limit_bytes>0)
  and not exists(select 1 from public.organization_member_product_access where organization_id=p_org and user_id=p_user and mail_enabled=false)
  and (exists(select 1 from public.organization_member_product_access where organization_id=p_org and user_id=p_user and mail_enabled=true)
  or exists(select 1 from public.mail_mailbox_access a join public.mail_mailboxes b on b.id=a.mailbox_id and b.organization_id=a.organization_id and b.status='active'
    where a.organization_id=p_org and a.user_id=p_user and a.can_read));
$$;
create function public.workspace_drive_member_share(p_org uuid,p_owner uuid,p_recipient uuid,p_email text,p_kind text,p_target uuid,p_days integer) returns jsonb
language plpgsql set search_path='' as $$
declare g public.workspace_drive_member_grants%rowtype; label text; filecount int;
begin
  if p_owner=p_recipient or p_days is null or p_days not in (1,7,30) or p_kind is null or p_kind not in ('file','folder')
     or p_email is null or length(p_email)>254 then return jsonb_build_object('status','invalid'); end if;
  if not public.workspace_drive_member_gate(p_org,p_owner) or not public.workspace_drive_member_gate(p_org,p_recipient)
     or not exists(select 1 from public.workspace_drive_pilot_quota where organization_id=p_org and owner_user_id=p_owner and singleton) then
    return jsonb_build_object('status','hidden'); end if;
  -- Avoid duplicate concurrent grants and bound recipient enumeration cost.
  perform pg_advisory_xact_lock(hashtextextended('drive-member-share:'||p_org::text||':'||p_owner::text,0));
  if (select count(*) from public.workspace_drive_member_grants where organization_id=p_org and owner_user_id=p_owner
    and revoked_at is null and expires_at>now()) >= 100 then return jsonb_build_object('status','limit'); end if;
  if p_kind='folder' then
    select name into label from public.workspace_drive_pilot_folders where id=p_target and organization_id=p_org and owner_user_id=p_owner;
  else
    select filename into label from public.workspace_drive_pilot_files where id=p_target and organization_id=p_org and owner_user_id=p_owner
      and status='ready' and trashed_at is null and object_backend='supabase';
  end if;
  if label is null then return jsonb_build_object('status','hidden'); end if;
  insert into public.workspace_drive_member_grants(organization_id,owner_user_id,recipient_user_id,recipient_email,target_kind,target_id,target_name,expires_at)
    values(p_org,p_owner,p_recipient,p_email,p_kind,p_target,label,now()+make_interval(days=>p_days)) returning * into g;
  -- Folder share is a snapshot of files currently present: a future file is never automatically shared.
  insert into public.workspace_drive_member_grant_files(grant_id,file_id,share_epoch)
    select g.id,f.id,f.share_epoch from public.workspace_drive_pilot_files f
    where f.organization_id=p_org and f.owner_user_id=p_owner and f.status='ready' and f.trashed_at is null and f.object_backend='supabase'
      and ((p_kind='file' and f.id=p_target) or (p_kind='folder' and f.folder_id=p_target))
    order by f.id limit 201;
  get diagnostics filecount=row_count;
  if filecount=0 or filecount>200 then
    -- Undo only the just-created grant (nothing exposed); service role doesn't have DELETE.
    -- Raising rolls back this entire invocation.
    raise exception 'Share requires between 1 and 200 ready files';
  end if;
  return jsonb_build_object('status','shared','grantId',g.id,'files',filecount,'expiresAt',g.expires_at);
end; $$;
create function public.workspace_drive_member_revoke(p_org uuid,p_owner uuid,p_grant uuid) returns boolean
language plpgsql set search_path='' as $$
begin
  if not public.workspace_drive_member_gate(p_org,p_owner) then return false; end if;
  update public.workspace_drive_member_grants set revoked_at=coalesce(revoked_at,now())
    where id=p_grant and organization_id=p_org and owner_user_id=p_owner;
  return found;
end; $$;
-- Live grant-to-file authorization joined with snapshot epoch, current ownership, tenant,
-- current folder presence and active Mail access of both parties.
create function public.workspace_drive_member_shared_read(p_org uuid,p_recipient uuid,p_grant uuid,p_file uuid) returns jsonb
language sql stable set search_path='' as $$
select jsonb_build_object('id',f.id,'owner_user_id',f.owner_user_id,'organization_id',f.organization_id,
 'filename',f.filename,'content_type',f.content_type,'size_bytes',f.size_bytes,'sha256',f.sha256,
 'status',f.status,'trashed_at',f.trashed_at,'object_backend',f.object_backend,'share_epoch',f.share_epoch)
from public.workspace_drive_member_grants g join public.workspace_drive_member_grant_files gf on gf.grant_id=g.id
join public.workspace_drive_pilot_files f on f.id=gf.file_id and f.organization_id=g.organization_id and f.owner_user_id=g.owner_user_id
where g.organization_id=p_org and g.recipient_user_id=p_recipient and g.id=p_grant and f.id=p_file
and g.revoked_at is null and g.expires_at>now() and f.status='ready' and f.trashed_at is null and f.object_backend='supabase'
and f.share_epoch=gf.share_epoch and (g.target_kind='file' or f.folder_id=g.target_id)
and public.workspace_drive_member_gate(p_org,p_recipient) and public.workspace_drive_member_gate(p_org,g.owner_user_id)
and exists(select 1 from public.workspace_drive_pilot_quota where organization_id=p_org and owner_user_id=g.owner_user_id and singleton);
$$;
create function public.workspace_drive_member_shared_list(p_org uuid,p_recipient uuid,p_offset integer) returns jsonb
language sql stable set search_path='' as $$
select coalesce(jsonb_agg(rowobj),'[]'::jsonb) from (
 select jsonb_build_object('grantId',g.id,'fileId',f.id,'filename',f.filename,'sizeBytes',f.size_bytes,
 'folderName',case when g.target_kind='folder' then g.target_name else null end,'expiresAt',g.expires_at) rowobj
 from public.workspace_drive_member_grants g join public.workspace_drive_member_grant_files gf on gf.grant_id=g.id
 join public.workspace_drive_pilot_files f on f.id=gf.file_id and f.organization_id=g.organization_id and f.owner_user_id=g.owner_user_id
 where g.organization_id=p_org and g.recipient_user_id=p_recipient and g.revoked_at is null and g.expires_at>now()
 and f.status='ready' and f.trashed_at is null and f.object_backend='supabase' and f.share_epoch=gf.share_epoch
 and (g.target_kind='file' or f.folder_id=g.target_id)
 and public.workspace_drive_member_gate(p_org,p_recipient) and public.workspace_drive_member_gate(p_org,g.owner_user_id)
 and exists(select 1 from public.workspace_drive_pilot_quota where organization_id=p_org and owner_user_id=g.owner_user_id and singleton)
 order by g.created_at desc,f.id limit 25 offset greatest(0,least(p_offset,12000))
) x;
$$;
create function public.workspace_drive_member_outgoing_list(p_org uuid,p_owner uuid,p_offset integer) returns jsonb
language sql stable set search_path='' as $$
select coalesce(jsonb_agg(rowobj),'[]'::jsonb) from (
select jsonb_build_object('grantId',id,'recipientEmail',recipient_email,'name',target_name,'target',target_kind,'expiresAt',expires_at,'revokedAt',revoked_at) rowobj
from public.workspace_drive_member_grants where organization_id=p_org and owner_user_id=p_owner
and public.workspace_drive_member_gate(p_org,p_owner)
order by created_at desc,id limit 25 offset greatest(0,least(p_offset,12000))
) x;
$$;
revoke all on function public.workspace_drive_member_gate(uuid,uuid),public.workspace_drive_member_share(uuid,uuid,uuid,text,text,uuid,integer),
public.workspace_drive_member_revoke(uuid,uuid,uuid),public.workspace_drive_member_shared_read(uuid,uuid,uuid,uuid),
public.workspace_drive_member_shared_list(uuid,uuid,integer),public.workspace_drive_member_outgoing_list(uuid,uuid,integer)
from public,anon,authenticated;
grant execute on function public.workspace_drive_member_gate(uuid,uuid),public.workspace_drive_member_share(uuid,uuid,uuid,text,text,uuid,integer),
public.workspace_drive_member_revoke(uuid,uuid,uuid),public.workspace_drive_member_shared_read(uuid,uuid,uuid,uuid),
public.workspace_drive_member_shared_list(uuid,uuid,integer),public.workspace_drive_member_outgoing_list(uuid,uuid,integer)
to service_role;
