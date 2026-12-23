import { standaloneCalendarEditable } from '@/lib/mail/standalone-calendar';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { isStandaloneCommunications, standaloneCommunicationsAccess,privateJson } from '@/lib/mail/standalone-communications';
import { getCurrentWorkspace } from '@/lib/workspace/auth';
import { deliverCalendarInvitations, type InviteAction } from '@/lib/calendar/invite-delivery';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const workspace = await getCurrentWorkspace();
  if (!workspace.user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  if (!workspace.organization || !workspace.membership) return NextResponse.json({ error: 'Active workspace required.' }, { status: 403 });

  const scope = isStandaloneCommunications(req) ? await standaloneCommunicationsAccess(req,true) : null;
  if (scope && 'error'in scope) return scope.error;
  const standalone=scope?.access ?? null;
  if (standalone && (standalone.organizationId !== workspace.organization.id || standalone.userId !== workspace.user.id)) return privateJson({error:'Workspace changed.'},403);
  const body = await req.json().catch(() => ({}));
  const eventId = String(body.eventId || '').trim();
  const action = (['request', 'update', 'cancel'].includes(body.action) ? body.action : 'request') as InviteAction;
  if (!eventId) return NextResponse.json({ error: 'Event id required.' }, { status: 400 });

  const db = (await createClient()) as any;
  const { data: event, error } = await db
    .from('calendar_events')
    .select('*,calendar_attendees(*),calendar_event_links(*)')
    .eq('id', eventId)
    .eq('organization_id', workspace.organization.id)
    .single();
  if (error || !event || (standalone && event.owner_user_id !== workspace.user.id)) return NextResponse.json({ error: 'Event not found.' }, { status: 404 });

  if (event.meeting_metadata?.setu_meet_v3 === true) return privateJson({error:'Manage SETU Meet guest invitations from the meeting service.'},409);
  if (standalone && !standaloneCalendarEditable(event)) return privateJson({error:'Manage this event in its original invitation or CRM.'},403);
  const organizerEmail = standalone?.mailbox.address || String(workspace.profile?.email ?? workspace.user.email ?? '').trim();
  const organizerName = String(workspace.profile?.full_name ?? workspace.profile?.username ?? 'Setu Flow').trim();
  if (!organizerEmail) return NextResponse.json({ error: 'Organizer email is unavailable.' }, { status: 400 });

  const result = await deliverCalendarInvitations({
    db,
    event,
    organizerEmail,
    organizerName,
    origin: standalone ? 'https://www.setuflowcrm.com' : req.nextUrl.origin,
    ...(standalone?{standaloneSender:{mailboxId:standalone.mailbox.id,address:standalone.mailbox.address}}:{}),
    action,
    force: body.force === true,
  });
  if (!result.ok && !result.partial) return NextResponse.json({ error: result.error || 'Unable to send calendar invitations.', ...result }, { status: result.error?.includes('Zoom') ? 409 : 502 });
  return NextResponse.json(result, { status: result.partial ? 207 : 200 });
}
