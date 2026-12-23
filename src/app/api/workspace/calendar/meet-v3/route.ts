import {createMultiMeetScheduler} from '@/lib/calendar/multi-meet-scheduler';
import {getCurrentWorkspace} from '@/lib/workspace/auth';
import {createClient} from '@/lib/supabase/server';
import {verifyPilotSession} from '@/lib/workspace/transcript/owner-session';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export const POST=createMultiMeetScheduler({env:process.env,loadWorkspace:getCurrentWorkspace,loadCalendarDb:createClient,verifySession:verifyPilotSession});
