import {createMultiMeetScheduler} from '@/lib/calendar/multi-meet-scheduler';
import {getCurrentWorkspace} from '@/lib/workspace/auth';
import {createAdminSupabaseClient} from '@/lib/supabase/admin';
import {createClient} from '@/lib/supabase/server';
import {verifyPilotSession} from '@/lib/workspace/transcript/owner-session';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export const POST=createMultiMeetScheduler({env:process.env,loadWorkspace:getCurrentWorkspace,loadCalendarDb:createClient,loadAdminDb:createAdminSupabaseClient,verifySession:verifyPilotSession});
