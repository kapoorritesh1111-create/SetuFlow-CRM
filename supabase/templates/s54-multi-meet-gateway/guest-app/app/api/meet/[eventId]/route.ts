// Copy into the reviewed setu-meet-guest Next app with the shared handler.
// No CRM session, keys or public DB access.
import {multiMeetGuestHttp} from '../../../../lib/multi-meet-guest-http.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(req:Request,{params}:{params:{eventId:string}}){
 return multiMeetGuestHttp({env:process.env,gateway:async(request:Request,args:object)=>{
  const token=request.headers.get('x-vercel-oidc-token');if(!token||!(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/).test(token))return null;
  const r=await fetch('https://sjzfzloggabsmcuxktnl.supabase.co/functions/v1/setu-workspace-meet-v3',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},cache:'no-store',redirect:'error',body:JSON.stringify(args),signal:AbortSignal.timeout(8000)});
  return r.ok?await r.json():null;
 }})(req,params.eventId);
}
