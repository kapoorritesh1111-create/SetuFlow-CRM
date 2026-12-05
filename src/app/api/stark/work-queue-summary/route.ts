import { NextRequest, NextResponse } from 'next/server';
import { readInboundWorkCounts } from '@/features/integrations/interakt/inbound-workspace';
import { starkCrmFollowUpQuery, starkMeetingQuery } from '@/features/sales-meetings/stark-work-queue';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/lib/workspace/auth';

export const dynamic = 'force-dynamic';
const STARK = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';

export async function GET(req: NextRequest) {
  const w = await requireWorkspace();
  if (!w.membership || w.organization?.id !== STARK || !w.user) {
    return NextResponse.json({ error: 'Stark workspace required.' }, { status: 403 });
  }
  const db = createAdminSupabaseClient();
  if (!db) return NextResponse.json({ error: 'Database unavailable.' }, { status: 503 });
  const access = { orgId: w.organization.id, userId: w.user.id, roles: w.currentRoles };
  const now = new Date();
  const inboundSurface = req.nextUrl.searchParams.get('surface') === 'inbound';
  async function readCrmCounts() {
    const client = await createClient();
    const [today, overdue] = await Promise.all([
      starkCrmFollowUpQuery(client, access, 'due_today', now, true),
      starkCrmFollowUpQuery(client, access, 'overdue', now, true),
    ]);
    return { followUpsToday: today.error ? null : today.count, overdue: overdue.error ? null : overdue.count };
  }
  const [followUps, today, upcoming] = await Promise.allSettled([
    inboundSurface ? readInboundWorkCounts() : readCrmCounts(),
    starkMeetingQuery(db, access, 'today', now, 'id', true),
    starkMeetingQuery(db, access, 'upcoming', now, 'id', true),
  ]);
  const safeCount = (r: typeof today) => r.status === 'fulfilled' && !r.value.error ? (r.value.count ?? null) : null;
  const inbound = followUps.status === 'fulfilled' ? followUps.value : null;
  return NextResponse.json({
    followUpsToday: inbound?.followUpsToday ?? null,
    overdue: inbound?.overdue ?? null,
    meetingsToday: safeCount(today),
    upcomingMeetings: safeCount(upcoming),
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
