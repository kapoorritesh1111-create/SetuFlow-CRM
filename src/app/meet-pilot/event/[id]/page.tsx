import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { loadCrmOrganizerEvent } from '@/lib/workspace/meet-recovery/crm-organizer-event';
import { crmTranscriptEnabled } from '@/lib/workspace/meet-recovery/external-guest-organizer-handler';
import { ExternalMeetingOrganizerMount } from '@/components/workspace/external-meeting-organizer-mount';

export const dynamic='force-dynamic';
export const metadata:Metadata={title:'SETU Meet',referrer:'no-referrer',robots:{index:false,follow:false}};

export default async function CalendarOrganizerMeeting({params}:{params:{id:string}}) {
  const scope=await loadCrmOrganizerEvent(headers().get('host'),params.id);
  if(!scope)notFound();
  if(Date.now()<scope.startsAt-15*60_000)return (
    <main className="mx-auto max-w-xl space-y-3 p-6">
      <h1 className="text-2xl font-semibold">{scope.title}</h1>
      <p>The meeting opens 15 minutes before the scheduled start.</p>
    </main>
  );
  return (
    <main className="mx-auto max-w-6xl px-3 py-4">
      <h1 className="px-2 text-xl font-semibold">{scope.title}</h1>
      <ExternalMeetingOrganizerMount eventId={scope.eventId} guestOrigin={scope.guestOrigin}
        providerOrigin={scope.providerOrigin} expiresAt={scope.expiresAt} transcriptPilot={crmTranscriptEnabled(process.env)}/>
    </main>
  );
}
