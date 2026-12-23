import { getDriveAccess } from '@/lib/workspace/drive/access.server';
import { copyDriveAttachment, driveDownload, listDrive, ownerRpc, revokeDrive, shareDrive, shareList } from '@/lib/workspace/drive/library-store.server';
import { parseDriveRequest, sameOriginDriveRequest, driveResponseHeaders } from '@/lib/workspace/drive/library-http';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:driveResponseHeaders});
const hidden=()=>json({error:'Drive item or access unavailable.'},404);
function result(value:any){
  const ok=['created','changed','unchanged','moved','saved','existing','shared'];
  const status=value?.status;
  if(ok.includes(status))return json(value);
  if(status==='hidden'||status==='disabled')return hidden();
  if(status==='invalid')return json({error:'Choose a valid file or folder.'},400);
  if(status==='unverified'||status==='integrity')return json({error:'This file has not passed required safety and integrity checks.'},423);
  if(status==='quota'||status==='limit'||status==='busy'||status==='duplicate')return json({error:status==='duplicate'?'That folder already exists.':'Storage, item or in-progress operation limit reached.'},409);
  return json({error:'Drive is unavailable. Please retry.'},503);
}
export async function POST(request:Request){
  try{
    if(!sameOriginDriveRequest(request))return hidden();
    const body=await request.text();if(body.length>4096)return json({error:'Request too large.'},413);
    let input:unknown;try{input=JSON.parse(body);}catch{return json({error:'Invalid Drive request.'},400);}
    const parsed=parseDriveRequest(input);if(!parsed)return json({error:'Invalid Drive request.'},400);
    const c=await getDriveAccess(new URL(request.url).host,{provision:true});if(!c)return hidden();
    switch(parsed.action){
      case 'capabilities':return json({canOwn:c.canOwn,sharingEnabled:process.env.SETU_WORKSPACE_DRIVE_MEMBER_SHARES_ENABLED==='true'});
      case 'list':{const data=await listDrive(c,parsed.query);return data?json(data):hidden();}
      case 'create-folder':if(parsed.name.toLowerCase()==='meetings')return json({error:'Meetings is reserved for your private transcripts.'},400);return result(await ownerRpc(c,'workspace_drive_pilot_folder_create',{p_name:parsed.name}));
      case 'move':return result(await ownerRpc(c,'workspace_drive_pilot_folder_move',{p_file:parsed.fileId,p_folder:parsed.folderId}));
      case 'rename':case 'trash':case 'restore':return result(await ownerRpc(c,'workspace_drive_pilot_lifecycle',{p_file:parsed.fileId,p_action:parsed.action,p_name:parsed.action==='rename'?parsed.name:null}));
      case 'copy-mail':return result(await copyDriveAttachment(c,parsed.attachmentId,parsed.mailboxId));
      case 'share':if(process.env.SETU_WORKSPACE_DRIVE_MEMBER_SHARES_ENABLED!=='true')return hidden();return result(await shareDrive(c,parsed.target,parsed.targetId,parsed.email,parsed.days));
      case 'shared-list':case 'outgoing-list':{
        if(process.env.SETU_WORKSPACE_DRIVE_MEMBER_SHARES_ENABLED!=='true')return hidden();
        const data=await shareList(c,parsed.action==='shared-list',parsed.page);return data?json(data):json({error:'Sharing is not ready.'},503);
      }
      case 'revoke':if(process.env.SETU_WORKSPACE_DRIVE_MEMBER_SHARES_ENABLED!=='true')return hidden();return await revokeDrive(c,parsed.grantId)?json({ok:true}):hidden();
      case 'shared-download':case 'download':{
        if(parsed.action==='shared-download'&&process.env.SETU_WORKSPACE_DRIVE_MEMBER_SHARES_ENABLED!=='true')return hidden();
        const out=await driveDownload(c,parsed.fileId,parsed.action==='shared-download'?parsed.grantId:undefined);
        if(!out)return hidden();
        const filename=encodeURIComponent(out.file.filename.replace(/[\x00-\x1f\x7f/\\]/g,'_')).replace(/['()*]/g,x=>'%'+x.charCodeAt(0).toString(16));
        return new Response(new ReadableStream({start(controller){controller.enqueue(out.bytes);controller.close();}}),{headers:{...driveResponseHeaders,'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''"+filename}});
      }
    }
  }catch{return json({error:'Drive is unavailable. Please retry.'},503);}
}
