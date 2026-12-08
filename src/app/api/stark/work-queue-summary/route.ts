import { NextRequest, NextResponse } from 'next/server';
import { readInboundWorkCounts } from '@/features/integrations/interakt/inbound-workspace';
import { safeWorkQueueCount } from '@/features/sales-meetings/stark-work-queue-counts';
import { starkCrmFollowUpQuery, starkMeetingQuery } from '@/features/sales-meetings/stark-work-queue';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/lib/workspace/auth';

export const dynamic = 'force-dynamic';
const STARK = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const noStore = { 'Cache-Control': 'private, no-store' };

function exactCount(result: PromiseSettledResult<{ count: unknown; error: unknown }>) {
  return result.status === 'fulfilled' && !result.value.error ? safeWorkQueueCount(result.value.count) : null;
}

export async function GET(req: NextRequest) {
  const w = await requireWorkspace();
  if (!w.membership || w.organization?.id !== STARK || !w.user) {
    return NextResponse.json({ error: 'Stark workspace required.' }, { status: 403, headers: noStore });
  }
  const db = createAdminSupabaseClient();
  if (!db) return NextResponse.json({ error: 'Database unavailable.' }, { status: 503, headers: noStore });
  const access = { orgId: w.organization.id, userId: w.user.id, roles: w.currentRoles };
  const now = new Date();
  const inboundSurface = req.nextUrl.searchParams.get('surface') === 'inbound';
  async function readCrmCounts() {
    const client = await createClient();
    const [today, overdue] = await Promise.allSettled([
      starkCrmFollowUpQuery(client, access, 'due_today', now, true),
      starkCrmFollowUpQuery(client, access, 'overdue', now, true),
    ]);
    return { followUpsToday: exactCount(today), overdue: exactCount(overdue) };
  }
  const [followUps, today, upcoming] = await Promise.allSettled([
    inboundSurface ? readInboundWorkCounts(w) : readCrmCounts(),
    starkMeetingQuery(db, access, 'today', now, 'id', true),
    starkMeetingQuery(db, access, 'upcoming', now, 'id', true),
  ]);
  const inbound = followUps.status === 'fulfilled' ? followUps.value : null;
  const counts = {
    followUpsToday: safeWorkQueueCount(inbound?.followUpsToday),
    overdue: safeWorkQueueCount(inbound?.overdue),
    meetingsToday: exactCount(today),
    upcomingMeetings: exactCount(upcoming),
  };
  const missing = Object.entries(counts).flatMap(([key, value]) => value === null ? [key] : []);
  if (missing.length) {
    // Keep diagnostics free of record, member and credential details.
    console.warn('[stark-work-queue-summary] counts unavailable', { surface: inboundSurface ? 'inbound' : 'leads', missing });
  }
  return NextResponse.json(counts, { headers: noStore });
}
