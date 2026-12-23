import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
// Optional local PostgreSQL WASM runner. CI can opt in via DRIVE_PGLITE_MODULE
// pointing to an installed @electric-sql/pglite entry point.
const path=process.env.DRIVE_PGLITE_MODULE;
test('the additive SQL candidate enforces snapshots, tenants, identity, expiry and revocation',{skip:!path},async()=>{
 const {PGlite}=await import(path);const pg=new PGlite();
 try{
  await pg.exec(`
   create role anon;create role authenticated;create role service_role bypassrls;
   create table public.organization_members(organization_id uuid,user_id uuid,is_active bool);
   create table public.org_module_grants(organization_id uuid,module_key text,enabled bool);
   create table public.mail_entitlements(organization_id uuid,status text);
   create table public.organization_member_product_access(organization_id uuid,user_id uuid,mail_enabled bool);
   create table public.workspace_drive_pilot_quota(organization_id uuid,owner_user_id uuid,singleton bool);
   create table public.workspace_drive_pilot_folders(id uuid primary key,organization_id uuid,owner_user_id uuid,name text);
   create table public.workspace_drive_pilot_files(id uuid primary key,organization_id uuid,owner_user_id uuid,folder_id uuid,filename text,content_type text,size_bytes bigint,sha256 text,status text,trashed_at timestamptz,object_backend text,share_epoch int);
  `);
  await pg.exec('grant select on all tables in schema public to service_role');
  await pg.exec(readFileSync('supabase/templates/s54_drive_member_shares.sql','utf8'));
  const u=n=>`00000000-0000-4000-8000-0000000000${String(n).padStart(2,'0')}`;
  const [org,org2,owner,member,other,support,folder,f1,f2,f3]=Array.from({length:10},(_,i)=>u(i+1));
  await pg.query('insert into public.organization_members values ($1,$2,true),($1,$3,true),($1,$4,true),($5,$6,true)',[org,owner,member,support,org2,other]);
  await pg.query("insert into public.org_module_grants values ($1,'setu_mail',true),($2,'setu_mail',true)",[org,org2]);
  await pg.query("insert into public.mail_entitlements values ($1,'active'),($2,'active')",[org,org2]);
  await pg.query('insert into public.workspace_drive_pilot_quota values ($1,$2,true)',[org,owner]);
  await pg.query("insert into public.workspace_drive_pilot_folders values ($1,$2,$3,'Contracts')",[folder,org,owner]);
  const add=async id=>await pg.query("insert into public.workspace_drive_pilot_files values ($1,$2,$3,$4,'Test.pdf','application/pdf',5,'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','ready',null,'supabase',0)",[id,org,owner,folder]);
  await add(f1);await add(f2);
  const grant=async(recipient,target=folder,kind='folder')=>(await pg.query("select public.workspace_drive_member_share($1,$2,$3,'recipient@example.test',$4,$5,7) result",[org,owner,recipient,kind,target])).rows[0].result;
  const list=async(user,o=org)=>(await pg.query('select public.workspace_drive_member_shared_list($1,$2,0) result',[o,user])).rows[0].result;
  const read=async(user,g,f,o=org)=>(await pg.query('select public.workspace_drive_member_shared_read($1,$2,$3,$4) result',[o,user,g,f])).rows[0].result;
  assert.equal((await grant(other)).status,'hidden');
  const g=await grant(member);assert.equal(g.status,'shared');assert.equal(g.files,2);
  assert.equal((await list(member)).length,2);assert.equal((await list(support)).length,0);
  assert.equal(await read(support,g.grantId,f1),null);
  assert.equal(await read(member,g.grantId,f1,org2),null);
  assert.equal((await read(member,g.grantId,f1)).id,f1);
  await pg.exec('set role service_role');
  assert.equal((await read(member,g.grantId,f1)).id,f1,'actual service role invoker works');
  await pg.exec('reset role');
  await pg.exec('set role authenticated');
  await assert.rejects(read(member,g.grantId,f1),/permission denied/);
  await pg.exec('reset role');
  await add(f3);assert.equal((await list(member)).length,2);assert.equal(await read(member,g.grantId,f3),null,'new files never shared automatically');
  await pg.query('update public.workspace_drive_pilot_files set folder_id=null where id=$1',[f1]);
  assert.equal(await read(member,g.grantId,f1),null);
  await pg.query('update public.workspace_drive_pilot_files set trashed_at=now(),share_epoch=share_epoch+1 where id=$1',[f2]);
  assert.equal(await read(member,g.grantId,f2),null);
  await pg.query('update public.workspace_drive_pilot_files set trashed_at=null where id=$1',[f2]);
  assert.equal(await read(member,g.grantId,f2),null,'trash restore must not resurrect old grants');
  const m=await grant(support,f3,'file');assert.equal((await read(support,m.grantId,f3)).id,f3,'explicit Support grant works without its own quota');
  await pg.query("insert into public.organization_member_product_access values ($1,$2,false)",[org,support]);
  assert.equal(await read(support,m.grantId,f3),null);
  await pg.query("delete from public.organization_member_product_access where organization_id=$1 and user_id=$2",[org,support]);
  await pg.query('select public.workspace_drive_member_revoke($1,$2,$3)',[org,owner,m.grantId]);
  assert.equal(await read(support,m.grantId,f3),null);
  const exp=await grant(member,f3,'file');
  await pg.query("update public.workspace_drive_member_grants set expires_at=now()-interval '1 second' where id=$1",[exp.grantId]);
  assert.equal(await read(member,exp.grantId,f3),null);
  await pg.query("update public.organization_members set is_active=false where organization_id=$1 and user_id=$2",[org,member]);
  assert.equal((await list(member)).length,0);
  const perms=await pg.query("select has_function_privilege('authenticated','public.workspace_drive_member_shared_read(uuid,uuid,uuid,uuid)','execute') as authenticated,has_function_privilege('anon','public.workspace_drive_member_share(uuid,uuid,uuid,text,text,uuid,integer)','execute') as anon,has_table_privilege('authenticated','public.workspace_drive_member_grants','select') as direct,has_function_privilege('service_role','public.workspace_drive_member_shared_read(uuid,uuid,uuid,uuid)','execute') as server");
  assert.deepEqual(perms.rows[0],{authenticated:false,anon:false,direct:false,server:true});
 }finally{await pg.close();}
});
