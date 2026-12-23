import {createTranscriptOwnerRoute} from './transcript-owner-http.mjs';
import {createSupabaseTranscriptDrive} from './supabase-transcript-files.mjs';
import {createTranscriptGuru} from './drive-guru.mjs';
import {productionMultiMeetEnabled} from '../meet-recovery/multi-meet-route.mjs';
const close=()=>new Response(null,{status:404,headers:{'Cache-Control':'private,no-store','X-Robots-Tag':'noindex'}});
const uid=x=>typeof x==='string'&&/^[a-f0-9-]{36}$/.test(x);
export function makeMultiMeetOwnerPost({env,getCurrentWorkspace,verifyPilotSession,createAdminSupabaseClient,getAiProvider}){
 return async request=>{
  try{
   const url=new URL(request.url),active=()=>productionMultiMeetEnabled(env,url)&&env.SETU_WORKSPACE_TRANSCRIBE_V3_ENABLED==='true'&&env.SETU_WORKSPACE_TRANSCRIBE_V3_WORKER_VERIFIED==='true'&&env.SETU_WORKSPACE_DRIVE_MULTIUSER_ENABLED==='true';
   if(!active()||request.method!=='POST'||url.search||request.headers.get('origin')!==url.origin||request.headers.get('sec-fetch-site')!=='same-origin')return close();
   const w=await getCurrentWorkspace(),organizationId=w.organization?.id,userId=w.user?.id;
   if(!uid(organizationId)||!uid(userId)||w.membership?.is_active!==true||w.membership.user_id!==userId||w.membership.organization_id!==organizationId||!await verifyPilotSession(userId))return close();
   const admin=createAdminSupabaseClient();if(!admin)return close();
   const entitled=async()=>{
    if(!active())return false;
    const [member,access,grant]=await Promise.all([
     admin.from('organization_members').select('is_active').eq('organization_id',organizationId).eq('user_id',userId).maybeSingle(),
     admin.from('organization_member_product_access').select('mail_enabled').eq('organization_id',organizationId).eq('user_id',userId).maybeSingle(),
     admin.from('org_module_grants').select('enabled').eq('organization_id',organizationId).eq('module_key','setu_mail').maybeSingle()
    ]);
    return active()&&!member.error&&!access.error&&!grant.error&&member.data?.is_active===true&&access.data?.mail_enabled===true&&grant.data?.enabled===true;
   };
   if(!await entitled())return close();
   const drive=createSupabaseTranscriptDrive({admin,gate:{productionMeetVerified:true,organizationId,ownerId:userId}});
   if(!drive)return close();
   const guru=createTranscriptGuru({drive,getProvider:getAiProvider,providerApproved:async(org,provider)=>org===organizationId&&env.SETU_WORKSPACE_TRANSCRIPT_GURU_PROVIDER===provider&&await entitled()});
   const post=createTranscriptOwnerRoute({expectedOrigin:url.origin,loadOwner:async()=>await entitled()?{userId,organizationId,guest:false}:null,drive,guru});
   const result=await post(request);return await entitled()?result:close();
  }catch{return close();}
 };
}
