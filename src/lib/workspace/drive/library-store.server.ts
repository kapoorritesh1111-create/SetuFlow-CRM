import 'server-only';
import { createHash } from 'node:crypto';
import { activeDriveMember, type DriveAccess } from './access.server';
import { copyVerifiedMailAttachment, DRIVE_ATTACHMENT_LIMIT, isDriveUuid, personalDriveObjectPath, type DriveMailPorts, type DriveRecord } from './mail-copy';
import { driveLibraryFilenamePattern, driveLibraryRange, DRIVE_LIBRARY_PAGE_SIZE, type DriveLibraryQuery } from './library';

export const DRIVE_BUCKET = 'setu-workspace-drive-pilot';
const MAIL_BUCKET = 'setu-mail-attachments';
const FILE_COLUMNS = 'id,organization_id,owner_user_id,filename,content_type,size_bytes,sha256,status,trashed_at,object_backend,share_epoch,folder_id,created_at';
const SAFE_PUBLIC_FILE_COLUMNS = 'id,filename,content_type,size_bytes,folder_id,created_at,trashed_at';
const record = (v: any, org: string, owner: string, id?: string): DriveRecord | null => {
  if (!v || !isDriveUuid(v.id) || (id && v.id !== id) || v.organization_id!==org || v.owner_user_id!==owner ||
     v.object_backend!=='supabase' || v.trashed_at || !Number.isSafeInteger(Number(v.size_bytes)) ||
     Number(v.size_bytes)<1 || Number(v.size_bytes)>DRIVE_ATTACHMENT_LIMIT || !/^[a-f0-9]{64}$/.test(v.sha256??'') ||
     typeof v.filename!=='string' || v.filename.length>160 || typeof v.content_type!=='string') return null;
  return {id:v.id,filename:v.filename,contentType:v.content_type,sizeBytes:Number(v.size_bytes),sha256:v.sha256,
    objectPath:personalDriveObjectPath({organizationId:org,userId:owner},v.id)};
};
const scope = (c: DriveAccess) => ({p_org:c.organizationId,p_owner:c.userId});
const ownerFiles = (c: DriveAccess) => c.db.from('workspace_drive_pilot_files').select(FILE_COLUMNS)
  .eq('organization_id',c.organizationId).eq('owner_user_id',c.userId);
const ownedFolders = (c: DriveAccess) => c.db.from('workspace_drive_pilot_folders').select('id,name,created_at')
  .eq('organization_id',c.organizationId).eq('owner_user_id',c.userId);

export async function listDrive(c: DriveAccess, q: DriveLibraryQuery) {
  if (!c.canOwn) return null;
  const [folders, quota] = await Promise.all([
    ownedFolders(c).order('name').limit(100),
    c.db.from('workspace_drive_pilot_quota').select('limit_bytes,used_bytes,reserved_bytes')
      .eq('organization_id',c.organizationId).eq('owner_user_id',c.userId).eq('singleton',true).maybeSingle(),
  ]);
  if (folders.error || quota.error || !quota.data) throw Error('Drive unavailable');
  if (q.folderId && !folders.data.some((f: any)=>f.id===q.folderId)) return null;
  let files = c.db.from('workspace_drive_pilot_files').select(SAFE_PUBLIC_FILE_COLUMNS).eq('organization_id',c.organizationId)
    .eq('owner_user_id',c.userId).eq('status','ready').eq('object_backend','supabase');
  files = q.trash ? files.not('trashed_at','is',null) : files.is('trashed_at',null);
  if (q.folderId!==undefined) files = q.folderId ? files.eq('folder_id',q.folderId) : files.is('folder_id',null);
  if (q.query) files = files.filter('filename','imatch',driveLibraryFilenamePattern(q.query));
  files = files.order(q.sort==='name'?'filename':'created_at',{ascending:q.sort!=='newest'}).order('id');
  const range = driveLibraryRange(q.page);
  const result=await files.range(range.from,range.to);
  if (result.error) throw Error('Drive unavailable');
  return {folders:folders.data,quota:quota.data,sharedOrganizationPool:process.env.SETU_WORKSPACE_DRIVE_MULTIUSER_ENABLED==='true',files:result.data.slice(0,DRIVE_LIBRARY_PAGE_SIZE),hasMore:result.data.length>DRIVE_LIBRARY_PAGE_SIZE};
}
export async function ownerRpc(c: DriveAccess, fn: 'workspace_drive_pilot_folder_create'|'workspace_drive_pilot_folder_move'|'workspace_drive_pilot_lifecycle', params: {p_file?: string; p_name?: string | null; p_folder?: string | null; p_action?: string}) {
  if (!c.canOwn || !await activeDriveMember(c.db,c.organizationId,c.userId)) return {status:'hidden'};
  if(fn!=='workspace_drive_pilot_folder_create'){
    if(!isDriveUuid(params.p_file))return {status:'hidden'};
    const check=await c.db.from('workspace_drive_pilot_files').select('id').eq('organization_id',c.organizationId).eq('owner_user_id',c.userId).eq('id',params.p_file).eq('status','ready').eq('object_backend','supabase').maybeSingle();
    if(check.error)throw Error('Drive unavailable');
    if(!check.data)return {status:'hidden'};
  }
  const {data,error}=await c.db.rpc(fn,{...scope(c),...params});
  if(error) throw Error('Drive unavailable');
  return typeof data==='string'?{status:data}:data;
}

async function downloadBytes(db:any,bucket:string,path:string,limit=DRIVE_ATTACHMENT_LIMIT):Promise<Uint8Array|null>{
  const {data,error}=await db.storage.from(bucket).download(path,{}, {cache:'no-store',signal:AbortSignal.timeout(15000)}).asStream();
  if(error||!data)return null;
  const reader=data.getReader();const chunks:Uint8Array[]=[];let total=0;
  try{
    while(true){const {value,done}=await reader.read();if(done)break;
      if(!(value instanceof Uint8Array)||value.byteLength>limit-total){await reader.cancel();return null;}
      chunks.push(value);total+=value.byteLength;
    }
    return Buffer.concat(chunks,total);
  }catch{return null;}finally{reader.releaseLock();}
}
export async function ownFile(c: DriveAccess, id:string) {
  if(!c.canOwn) return null;
  const {data,error}=await ownerFiles(c).eq('id',id).eq('status','ready').is('trashed_at',null).maybeSingle();
  if(error) throw Error('Drive unavailable');
  return record(data,c.organizationId,c.userId,id);
}
export async function driveDownload(c:DriveAccess,fileId:string,grantId?:string){
  async function read(){
    if(!await activeDriveMember(c.db,c.organizationId,c.userId))return null;
    if(!grantId)return ownFile(c,fileId);
    const {data,error}=await c.db.rpc('workspace_drive_member_shared_read',{p_org:c.organizationId,p_recipient:c.userId,p_grant:grantId,p_file:fileId});
    if(error)throw Error('Sharing unavailable');
    return data?.status==='ready'&&isDriveUuid(data?.owner_user_id)?record(data,c.organizationId,data.owner_user_id,fileId):null;
  }
  const before=await read();if(!before)return null;
  const bytes=await downloadBytes(c.db,DRIVE_BUCKET,before.objectPath,before.sizeBytes);
  if(!bytes||bytes.byteLength!==before.sizeBytes||createHash('sha256').update(bytes).digest('hex')!==before.sha256)throw Error('File not verified');
  const after=await read();
  if(!after||after.objectPath!==before.objectPath||after.sha256!==before.sha256||after.sizeBytes!==before.sizeBytes) return null;
  return {file:after,bytes};
}

export async function shareDrive(c: DriveAccess,target:'folder'|'file',targetId:string,email:string,days:number){
  if(!c.canOwn||!await activeDriveMember(c.db,c.organizationId,c.userId))return {status:'hidden'};
  // Resolve exact email to auth identity, then verify this current organization.
  // Escape LIKE special characters; PostgREST eq is case-sensitive, use escaped ILIKE.
  const p=await c.db.from('organization_members').select('user_id,profiles!inner(email)').eq('organization_id',c.organizationId).eq('is_active',true).ilike('profiles.email',email.replace(/[\\%_]/g,'\\$&')).limit(2);
  if(p.error)throw Error('Sharing unavailable');
  const member=p.data?.length===1?p.data[0]:null;
  const profile=Array.isArray(member?.profiles)?member.profiles[0]:member?.profiles;
  if(!member||profile?.email?.toLowerCase()!==email)return {status:'hidden'};
  const recipient=member.user_id;
  if(!isDriveUuid(recipient)||recipient===c.userId||!await activeDriveMember(c.db,c.organizationId,recipient))return {status:'hidden'};
  const auth=await c.db.auth.admin.getUserById(recipient);
  if(auth.error||auth.data.user?.email?.toLowerCase()!==email||!Number.isFinite(Date.parse(auth.data.user?.email_confirmed_at??'')))return {status:'hidden'};
  const {data,error}=await c.db.rpc('workspace_drive_member_share',{...scope(c),p_recipient:recipient,p_email:email,p_kind:target,p_target:targetId,p_days:days});
  if(error)throw Error('Unable to share this item');
  return data;
}
export async function shareList(c: DriveAccess,incoming:boolean,page:number){
  if(!incoming&&!c.canOwn)return {items:[],hasMore:false};
  const {data,error}=await c.db.rpc(incoming?'workspace_drive_member_shared_list':'workspace_drive_member_outgoing_list',{
    ...(incoming?{p_org:c.organizationId,p_recipient:c.userId}:scope(c)),p_offset:(page-1)*24,
  });
  if(error||!Array.isArray(data))return null;
  return {items:data.slice(0,24),hasMore:data.length>24};
}
export async function revokeDrive(c:DriveAccess,grantId:string){
  // Allow owners to revoke previously given access even if quota is withdrawn.
  if(!await activeDriveMember(c.db,c.organizationId,c.userId))return false;
  const {data,error}=await c.db.rpc('workspace_drive_member_revoke',{...scope(c),p_grant:grantId});
  if(error)throw Error('Sharing unavailable');
  return data===true;
}

export async function copyDriveAttachment(c:DriveAccess,attachmentId:string,mailboxId:string){
  if(!c.canOwn)return {status:'hidden'};
  const sc={organizationId:c.organizationId,userId:c.userId};
  const transition=async (id:string,action:string)=>{
    if(action!=='release_held'&&!await activeDriveMember(c.db,c.organizationId,c.userId))return false;
    const {data,error}=await c.db.rpc('workspace_drive_pilot_transition',{...scope(c),p_file:id,p_action:action});
    return !error&&data===true;
  };
  const ports:DriveMailPorts={
    async readAuthorizedSource(_,ref){
      if(!await activeDriveMember(c.db,c.organizationId,c.userId))return null;
      const [access,mailbox,attachment]=await Promise.all([
        c.db.from('mail_mailbox_access').select('can_read').eq('organization_id',c.organizationId).eq('user_id',c.userId).eq('mailbox_id',ref.mailboxId).maybeSingle(),
        c.db.from('mail_mailboxes').select('id').eq('organization_id',c.organizationId).eq('id',ref.mailboxId).eq('status','active').maybeSingle(),
        c.db.from('mail_attachments').select('id,organization_id,mailbox_id,filename,content_type,size_bytes,storage_path,security_status,scan_provider,scanned_at,content_sha256')
          .eq('organization_id',c.organizationId).eq('mailbox_id',ref.mailboxId).eq('id',ref.attachmentId).maybeSingle(),
      ]);
      if(access.error||mailbox.error||attachment.error||access.data?.can_read!==true||!mailbox.data||!attachment.data)return null;
      const a=attachment.data;
      return {attachmentId:a.id,mailboxId:a.mailbox_id,organizationId:a.organization_id,filename:a.filename,
        contentType:a.content_type,sizeBytes:Number(a.size_bytes),sourcePath:a.storage_path,securityStatus:a.security_status,
        scanProvider:a.scan_provider,scannedAt:a.scanned_at,sha256:a.content_sha256};
    },
    downloadMailSource:path=>downloadBytes(c.db,MAIL_BUCKET,path),
    async reserve(_,ref,meta){
      const {data,error}=await c.db.rpc('workspace_drive_pilot_reserve',{...scope(c),p_mailbox:ref.mailboxId,p_attachment:ref.attachmentId,
        p_filename:meta.filename,p_type:meta.contentType,p_size:meta.sizeBytes,p_hash:meta.sha256});
      if(error||!data)return {status:'disabled'};
      if(data.status==='ready'||data.status==='held'){
        if(data.record?.status!==data.status)return {status:'disabled'};
        const r=record(data.record,c.organizationId,c.userId);
        return r?{status:data.status,record:r}:{status:'disabled'};
      }
      return ['quota','busy','disabled'].includes(data.status)?{status:data.status}:{status:'disabled'};
    },
    begin:(_,id)=>transition(id,'begin'),releaseHeld:async(_,id)=>{await transition(id,'release_held');},
    async putNewDriveObject(path,bytes,type){const {error}=await c.db.storage.from(DRIVE_BUCKET).upload(path,bytes,{contentType:type,upsert:false,cacheControl:'0'});if(error)throw Error('Upload unavailable');},
    finalize:(_,id)=>transition(id,'finalize'),readOwnReady:(_,id)=>ownFile(c,id),downloadDriveObject:path=>downloadBytes(c.db,DRIVE_BUCKET,path),
  };
  return copyVerifiedMailAttachment(ports,sc,{attachmentId,mailboxId});
}
