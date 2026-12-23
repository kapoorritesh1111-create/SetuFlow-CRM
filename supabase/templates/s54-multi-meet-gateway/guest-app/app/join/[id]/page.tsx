import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
// Shared exact source copied to standalone guest project by build helper.
import {MultiMeetRoom} from '@/components/workspace/multi-meet-room';
export const dynamic='force-dynamic';
export const metadata:Metadata={title:'SETU Meet',referrer:'no-referrer',robots:{index:false,follow:false}};
export default function GuestRoom({params}:{params:{id:string}}){
 const provider=process.env.LIVEKIT_URL?.replace(/\/$/,'')??'';
 if(process.env.VERCEL_ENV!=='production'||process.env.SETU_WORKSPACE_MEET_GUEST_ENABLED!=='true'||!(/^[a-f0-9-]{36}$/).test(params.id)||!/^wss:\/\/[a-z0-9-]+\.livekit\.cloud$/.test(provider))notFound();
 return <MultiMeetRoom eventId={params.id} role="guest" providerOrigin={provider} endsAt={Date.now()+4*60*60_000}
  transcriptionEnabled={process.env.SETU_WORKSPACE_TRANSCRIBE_V3_ENABLED==='true'&&process.env.SETU_WORKSPACE_TRANSCRIBE_V3_WORKER_VERIFIED==='true'}/>;
}
