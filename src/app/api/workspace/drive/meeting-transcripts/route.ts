import { getAiProvider } from '@/lib/ai/provider';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { verifyPilotSession } from '@/lib/workspace/transcript/owner-session';
import { getCurrentWorkspace } from '@/lib/workspace/auth';
import { makeWorkspaceTranscriptOwnerPost } from '@/lib/workspace/transcript/owner-route-runtime.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = makeWorkspaceTranscriptOwnerPost({
  getCurrentWorkspace, createAdminSupabaseClient, getAiProvider, verifyPilotSession, env: process.env,
});
