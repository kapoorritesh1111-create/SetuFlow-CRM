import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
const path=process.env.DRIVE_PGLITE_MODULE;
const sql=readFileSync('supabase/templates/s54_drive_multiuser_quota.sql','utf8');
const writers=['workspace_drive_pilot_reserve','workspace_drive_pilot_transition','workspace_drive_pilot_upload_reserve','workspace_drive_pilot_upload_step','workspace_drive_transcript_reserve','workspace_drive_transcript_finalize'];
test('every audited quota writer takes the same organization lock before owner row locking',()=>{
 for(const fn of writers){
  const body=sql.split('FUNCTION public.'+fn+'(')[1].split('$function$;')[0];
  assert.match(body,/pg_advisory_xact_lock\(hashtextextended\('drive-quota:'/);
  assert.ok(body.indexOf('pg_advisory_xact_lock')<body.indexOf('FOR UPDATE'));
  for(const match of body.matchAll(/UPDATE public\.workspace_drive_pilot_quota[\s\S]*?WHERE ([\s\S]*?)(?:;|RETURNING)/g)){
   assert.match(match[1],/organization_id=p_org AND owner_user_id=p_owner/);
  }
 }
});
test('multiuser quota migration preserves owner data, denies org-only accounts, and accounts per owner within shared pool',{skip:!path},async()=>{
 const {PGlite}=await import(path);const pg=new PGlite();
 const id=n=>`00000000-0000-4000-8000-00000000${String(n).padStart(4,'0')}`;
 const [org,org2,a,b,c,unlicensed,outsider,denied,legacy,boxA,boxB,boxLegacy,attA,attB,oldHeld,folder,meeting]=Array.from({length:17},(_,i)=>id(i+1));
 const h='a'.repeat(64);
 const one=async(q,p=[])=> (await pg.query(q,p)).rows[0].v;
 const ensure=(o,u)=>one('select public.workspace_drive_ensure_owner_quota($1,$2) v',[o,u]);
 const quota=async(u,o=org)=>(await pg.query('select used_bytes::text as used,reserved_bytes::text as reserved,limit_bytes::text as capacity,legacy_direct_upload from public.workspace_drive_pilot_quota where organization_id=$1 and owner_user_id=$2',[o,u])).rows[0];
 const reserve=(o,u,m,att,size)=>one("select public.workspace_drive_pilot_reserve($1,$2,$3,$4,'Fixture.pdf','application/pdf',$5,$6) v",[o,u,m,att,size,h]);
 const transition=(o,u,file,step)=>one('select public.workspace_drive_pilot_transition($1,$2,$3,$4) v',[o,u,file,step]);
 try{
  await pg.exec(`
    create role anon;create role authenticated;create role service_role bypassrls;
    create schema storage;
    create table storage.objects(bucket_id text,name text,metadata jsonb);
    create table public.organization_members(organization_id uuid,user_id uuid,is_active bool);
    create table public.org_module_grants(organization_id uuid,module_key text,enabled bool);
    create table public.mail_entitlements(organization_id uuid,status text,storage_limit_bytes bigint);
    create table public.organization_member_product_access(organization_id uuid,user_id uuid,mail_enabled bool);
    create table public.mail_mailboxes(id uuid primary key,organization_id uuid,status text);
    create table public.mail_mailbox_access(mailbox_id uuid,organization_id uuid,user_id uuid,can_read bool);
    create table public.mail_attachments(id uuid primary key,organization_id uuid,mailbox_id uuid,security_status text,scan_provider text,scanned_at timestamptz,size_bytes bigint,content_type text,content_sha256 text,storage_path text);
    create table public.workspace_drive_pilot_quota(organization_id uuid primary key,owner_user_id uuid not null,singleton boolean not null default true unique check(singleton),limit_bytes bigint not null check(limit_bytes=1000000000),reserved_bytes bigint not null default 0 check(reserved_bytes>=0),used_bytes bigint not null default 0 check(used_bytes>=0),check(used_bytes<=limit_bytes and reserved_bytes<=limit_bytes-used_bytes),unique(organization_id,owner_user_id));
    create table public.workspace_drive_pilot_folders(id uuid primary key default gen_random_uuid(),organization_id uuid,owner_user_id uuid,name text,created_at timestamptz default now(),unique(organization_id,owner_user_id,name),unique(organization_id,owner_user_id,id));
    create table public.workspace_drive_pilot_files(id uuid primary key default gen_random_uuid(),organization_id uuid,owner_user_id uuid,source_mailbox_id uuid,source_attachment_id uuid,filename text,content_type text,size_bytes bigint,sha256 text,status text default 'held',hold_expires_at timestamptz default now()+interval '5 minutes',created_at timestamptz default now(),upload_started_at timestamptz,finalized_at timestamptz,folder_id uuid,trashed_at timestamptz,share_epoch int default 0,object_backend text default 'supabase',foreign key(organization_id,owner_user_id) references public.workspace_drive_pilot_quota(organization_id,owner_user_id),unique(organization_id,owner_user_id,source_mailbox_id,source_attachment_id));
    create table public.workspace_drive_pilot_folder_audit(id uuid primary key default gen_random_uuid(),organization_id uuid,owner_user_id uuid,action text,file_id uuid,from_folder_id uuid,to_folder_id uuid);
    create table public.workspace_drive_pilot_lifecycle_audit(file_id uuid,organization_id uuid,owner_user_id uuid,action text,created_at timestamptz default now());
    create table public.workspace_drive_pilot_uploads(id uuid primary key default gen_random_uuid(),organization_id uuid,owner_user_id uuid,filename text,size_bytes bigint,sha256 text,status text default 'checking',created_at timestamptz default now());
    create table public.workspace_drive_pilot_transcripts(id uuid primary key default gen_random_uuid(),organization_id uuid,owner_user_id uuid,meeting_id uuid,room_id text,provider_run text,stop_revision int,artifact_key text,size_bytes bigint,sha256 text,status text default 'uploading',created_at timestamptz default now(),finalized_at timestamptz,foreign key(organization_id,owner_user_id) references public.workspace_drive_pilot_quota(organization_id,owner_user_id),unique(organization_id,owner_user_id,artifact_key));
    grant usage on schema storage to service_role;
    grant select,insert,update,delete on all tables in schema public,storage to service_role;
  `);
  for(const u of [a,b,c,unlicensed,denied,legacy])await pg.query('insert into public.organization_members values($1,$2,true)',[org,u]);
  await pg.query('insert into public.organization_members values($1,$2,true)',[org2,outsider]);
  for(const o of [org,org2]){await pg.query("insert into public.org_module_grants values($1,'setu_mail',true)",[o]);await pg.query("insert into public.mail_entitlements values($1,'active',10737418240)",[o]);}
  for(const u of [a,b,c])await pg.query('insert into public.organization_member_product_access values($1,$2,true)',[org,u]);
  await pg.query('insert into public.organization_member_product_access values($1,$2,true)',[org2,outsider]);
  await pg.query('insert into public.organization_member_product_access values($1,$2,false)',[org,denied]);
  for(const [box,u] of [[boxA,a],[boxB,b],[boxLegacy,legacy],[boxLegacy,denied]]){
    await pg.query("insert into public.mail_mailboxes values($1,$2,'active') on conflict do nothing",[box,org]);
    await pg.query('insert into public.mail_mailbox_access values($1,$2,$3,true)',[box,org,u]);
  }
  for(const [att,box,bytes] of [[attA,boxA,20],[attB,boxB,80]])await pg.query("insert into public.mail_attachments values($1,$2,$3,'clean','cloudmersive',now(),$4,'application/pdf',$5,$6)",[att,org,box,bytes,h,org+'/'+box+'/file']);
  // Synthetic near-cap totals and expired hold emulate a live owner with
  // committed storage. Existing numeric accounting must survive migration.
  await pg.query('insert into public.workspace_drive_pilot_quota values($1,$2,true,1000000000,10,999999800)',[org,a]);
  await pg.query("insert into public.workspace_drive_pilot_files(id,organization_id,owner_user_id,filename,content_type,size_bytes,sha256,status,hold_expires_at) values($1,$2,$3,'Old.pdf','application/pdf',10,$4,'held',now()-interval '1 second')",[oldHeld,org,a,h]);
  await pg.query("insert into public.workspace_drive_pilot_folders(id,organization_id,owner_user_id,name) values($1,$2,$3,'Existing')",[folder,org,a]);
  await pg.exec(sql);
  assert.deepEqual(await quota(a),{used:'999999800',reserved:'10',capacity:'1000000000',legacy_direct_upload:true});
  // Provision under actual service role (not superuser).
  await pg.exec('set role service_role');
  assert.equal(await ensure(org,b),true);assert.equal(await ensure(org,b),true,'idempotent');
  assert.equal(await ensure(org,c),true);
  assert.equal(await ensure(org,legacy),true,'read-assigned legacy Mail account');
  assert.equal(await ensure(org,unlicensed),false,'org membership only');
  assert.equal(await ensure(org,denied),false,'explicit Mail disabled overrides mailbox assignment');
  assert.equal(await ensure(org,outsider),false,'wrong tenant');
  assert.equal(await ensure(org2,outsider),true,'separate eligible tenant');
  assert.deepEqual(await quota(b),{used:'0',reserved:'0',capacity:'1000000000',legacy_direct_upload:false});
  const r=await reserve(org,b,boxB,attB,80);
  assert.equal(r.status,'held');assert.equal((await quota(a)).reserved,'10','another owner does not release the expired hold');
  assert.equal((await quota(b)).reserved,'80');
  assert.equal(await transition(org,a,r.record.id,'release_held'),false,'cannot change another owner file');
  assert.equal(await transition(org2,outsider,r.record.id,'release_held'),false,'wrong tenant cannot change file');
  assert.equal(await transition(org,b,r.record.id,'begin'),true);
  await pg.query("insert into storage.objects values ('setu-workspace-drive-pilot',$1,$2::jsonb)",[org+'/'+b+'/'+r.record.id,JSON.stringify({size:80,mimetype:'application/pdf'})]);
  assert.equal(await transition(org,b,r.record.id,'finalize'),true);
  assert.deepEqual(await quota(b),{used:'80',reserved:'0',capacity:'1000000000',legacy_direct_upload:false});
  assert.equal((await quota(a)).used,'999999800','finalize never touches another owner counter');
  assert.equal(await one('select public.workspace_drive_quota_capacity($1,$2,111) v',[org,c]),false,'aggregate blocks excess across owners');
  assert.equal(await one('select public.workspace_drive_quota_capacity($1,$2,1000000000) v',[org2,outsider]),true,'other org isolated');
  assert.equal((await one("select public.workspace_drive_pilot_upload_reserve($1,$2,'Raw.pdf',10,$3) v",[org,b,h])).status,'quota','new users cannot use retired direct upload');
  const tr=await one("select public.workspace_drive_transcript_reserve($1,$2,$3,'room','run',1,'fixture-key',70,$4) v",[org,c,meeting,h]);
  assert.ok(tr?.id);assert.equal((await quota(c)).reserved,'70');assert.equal((await quota(b)).used,'80');
  assert.equal(await one("select public.workspace_drive_transcript_reserve($1,$2,$3,'room','run',1,'too-big',100,$4) v",[org,b,meeting,h]),null);
  await pg.query("insert into storage.objects values ('setu-workspace-drive-pilot',$1,$2::jsonb)",[org+'/'+c+'/'+tr.id,JSON.stringify({size:70,mimetype:'text/plain'})]);
  assert.equal(await one('select public.workspace_drive_transcript_finalize($1,$2,$3,$4) v',[org,c,tr.id,h]),true);
  assert.equal((await quota(c)).used,'70');assert.equal((await quota(c)).reserved,'0');
  const ar=await reserve(org,a,boxA,attA,20);assert.equal(ar.status,'held');
  assert.equal((await quota(a)).reserved,'20','only owner releases its expired pre-I/O hold');
  assert.equal(await one('select count(*)::int v from public.workspace_drive_pilot_files where id=$1',[oldHeld]),0);
  assert.equal((await quota(b)).reserved,'0');assert.equal((await quota(c)).used,'70');
  assert.equal(await transition(org,a,ar.record.id,'release_held'),true);
  assert.equal((await quota(a)).reserved,'0');
  const created=await one("select public.workspace_drive_pilot_folder_create($1,$2,'Contracts') v",[org,b]);
  assert.equal(created.status,'created');
  assert.equal((await one("select public.workspace_drive_pilot_folder_move($1,$2,$3,$4) v",[org,b,r.record.id,folder])).status,'hidden','cannot move into other owner folder');
  assert.equal((await one("select public.workspace_drive_pilot_folder_move($1,$2,$3,$4) v",[org,b,r.record.id,created.folder.id])).status,'moved');
  await pg.exec('reset role');
  await pg.exec(readFileSync('supabase/templates/s54_drive_member_shares.sql','utf8'));
  await pg.exec('set role service_role');
  assert.equal((await one("select public.workspace_drive_member_share($1,$2,$3,'not@licensed.test','file',$4,7) v",[org,b,unlicensed,r.record.id])).status,'hidden');
  const g=await one("select public.workspace_drive_member_share($1,$2,$3,'eligible@example.test','folder',$4,7) v",[org,b,c,created.folder.id]);
  assert.equal(g.status,'shared');assert.equal((await one('select public.workspace_drive_member_shared_read($1,$2,$3,$4) v',[org,c,g.grantId,r.record.id])).id,r.record.id);
  assert.equal(await one('select public.workspace_drive_member_shared_read($1,$2,$3,$4) v',[org2,outsider,g.grantId,r.record.id]),null);
  assert.equal(await one('select public.workspace_drive_member_revoke($1,$2,$3) v',[org,b,g.grantId]),true);
  assert.equal(await one('select public.workspace_drive_member_shared_read($1,$2,$3,$4) v',[org,c,g.grantId,r.record.id]),null);
  await pg.exec('reset role');
  await pg.query('update public.organization_member_product_access set mail_enabled=false where organization_id=$1 and user_id=$2',[org,b]);
  await pg.exec('set role service_role');
  assert.equal(await ensure(org,b),false);assert.equal(await one('select public.workspace_drive_transcript_owner_ok($1,$2) v',[org,b]),false);
  assert.equal((await one("select public.workspace_drive_pilot_folder_create($1,$2,'Blocked') v",[org,b])).status,'hidden');
  await pg.exec('reset role');await pg.exec('set role authenticated');
  await assert.rejects(ensure(org,unlicensed),/permission denied/);
 }finally{await pg.close();}
});
