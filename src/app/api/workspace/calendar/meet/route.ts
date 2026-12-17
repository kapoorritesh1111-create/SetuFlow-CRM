import { createCrmScheduledGuestMeeting } from '@/lib/calendar/crm-guest-meeting';
import { createClient } from '@/lib/supabase/server';
import { getCurrentWorkspace } from '@/lib/workspace/auth';
import { verifyPilotSession } from '@/lib/workspace/transcript/owner-session';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const POST=createCrmScheduledGuestMeeting({
  env:process.env,
  loadWorkspace:getCurrentWorkspace,
  verifySession:verifyPilotSession,
  loadCalendarDb:createClient,
});
