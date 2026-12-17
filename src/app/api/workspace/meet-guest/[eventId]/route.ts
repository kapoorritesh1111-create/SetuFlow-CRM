import { loadCrmOrganizerEvent } from '@/lib/workspace/meet-recovery/crm-organizer-event';
import { handleExternalMeetingOrganizer } from '@/lib/workspace/meet-recovery/external-guest-organizer-handler';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const missing=()=>new Response(null,{status:404,headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex'}});

export async function POST(request:Request,{params}:{params:{eventId:string}}) {
  const url=new URL(request.url);
  if(url.search||request.headers.get('origin')!==url.origin||request.headers.get('sec-fetch-site')!=='same-origin')return missing();
  const host=request.headers.get('host');
  const scope=await loadCrmOrganizerEvent(host,params.eventId);
  if(!scope||scope.workspaceOrigin!==url.origin||Date.now()<scope.startsAt-15*60_000)return missing();
  return handleExternalMeetingOrganizer(request,scope,{
    verify:async()=>{
      const fresh=await loadCrmOrganizerEvent(host,params.eventId);
      if(!fresh||fresh.expiresAt!==scope.expiresAt||fresh.startsAt!==scope.startsAt||fresh.guestOrigin!==scope.guestOrigin)return null;
      return {...fresh,userId:fresh.ownerId};
    }
  });
}
