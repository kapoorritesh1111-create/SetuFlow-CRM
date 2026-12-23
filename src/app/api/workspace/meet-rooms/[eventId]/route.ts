import {getCurrentWorkspace} from '@/lib/workspace/auth';
import {createAdminSupabaseClient} from '@/lib/supabase/admin';
import {verifyPilotSession} from '@/lib/workspace/transcript/owner-session';
import {multiMeetHostRoute} from '@/lib/workspace/meet-recovery/multi-meet-route.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(request:Request,{params}:{params:{eventId:string}}){
 return multiMeetHostRoute({
   env:process.env,
   gateway:async (req:Request,args:object)=>{
     const token=req.headers.get('x-vercel-oidc-token');
     if(!token||!(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/).test(token))return null;
     const r=await fetch('https://sjzfzloggabsmcuxktnl.supabase.co/functions/v1/setu-workspace-meet-v3',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(args),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
     return r.ok?await r.json():null;
   },loadWorkspace:getCurrentWorkspace,verifySession:verifyPilotSession,
   rpc: async (args:{ev:string;org:string;actor:string;op:string;data:object})=>{
     const client=createAdminSupabaseClient();
     if(!client)return null;
     const {data,error}=await (client as any).rpc('setu_workspace_meet_host_v3',args);
     return error?null:data;
   }
 })(request,params.eventId);
}
