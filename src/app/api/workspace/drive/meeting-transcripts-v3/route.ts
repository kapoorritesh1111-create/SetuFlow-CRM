import {getExplicitAiProvider} from '@/lib/ai/provider';
import {createAdminSupabaseClient} from '@/lib/supabase/admin';
import {verifyPilotSession} from '@/lib/workspace/transcript/owner-session';
import {getCurrentWorkspace} from '@/lib/workspace/auth';
import {makeMultiMeetOwnerPost} from '@/lib/workspace/transcript/multi-meet-owner-route.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const POST=makeMultiMeetOwnerPost({env:process.env,getCurrentWorkspace,verifyPilotSession,createAdminSupabaseClient,getAiProvider:()=>getExplicitAiProvider(process.env.SETU_WORKSPACE_TRANSCRIPT_GURU_PROVIDER)});
