'use server';

import { randomUUID } from 'crypto';
import { revalidateInboundWork } from './inbound-work-cache';

import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { requireWorkspace } from '@/lib/workspace/auth';

const STARK_PACKMATE_ORG_ID = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const STARK_PACKMATE_SLUG = 'starkpackmate';
const SUPPORTED_PROVIDERS = ['interakt', 'indiamart'];
const WRITE_ROLES = new Set(['owner', 'admin', 'manager', 'sales', 'field_sales']);
const MANAGER_ROLES = new Set(['owner', 'admin', 'manager']);
const CALL_OUTCOMES = new Set(['Connected', 'No answer', 'Call back requested', 'Wrong number']);
const ACTIVE_EXCLUSIONS = new Set(['qualified', 'converted', 'duplicate', 'existing_customer', 'not_relevant', 'ignored', 'archived', 'closed']);

function clean(value: unknown) {
  return String(value ?? '').trim();
}

async function requireStarkPackmateSalesAccess() {
  const workspace = await requireWorkspace();
  const organization = workspace.organization;
  const user = workspace.user;
  const isStark = organization?.id === STARK_PACKMATE_ORG_ID
    || String(organization?.slug ?? '').toLowerCase() === STARK_PACKMATE_SLUG;
  if (!isStark || !user || !organization) throw new Error('This inbound connector is restricted to Stark Packmate.');
  if (!workspace.currentRoles.some((role) => WRITE_ROLES.has(String(role)))) throw new Error('Sales, Field Sales, Manager, Admin or Owner permission is required.');
  return { workspace, organization, user };
}

export async function logStarkInteraktCall(formData: FormData): Promise<void> {
  const { workspace, organization, user } = await requireStarkPackmateSalesAccess();
  const db = createAdminSupabaseClient() as any;
  if (!db) throw new Error('Database admin client unavailable.');

  const rowId = clean(formData.get('rowId'));
  const disposition = clean(formData.get('disposition'));
  const duration = clean(formData.get('duration'));
  const notes = clean(formData.get('notes'));
  if (!rowId) throw new Error('Inbound inquiry is required.');
  if (!CALL_OUTCOMES.has(disposition)) throw new Error('Choose a recorded call outcome.');
  if (duration.length > 80 || notes.length > 2000) throw new Error('Call notes or duration exceed the allowed length.');
  const intake = await requireOwnedInboundRow(db, organization.id, user.id, workspace, rowId);

  const now = new Date().toISOString();
  const summary = [disposition, duration ? `Duration: ${duration}` : null, notes || null].filter(Boolean).join('\n');
  const actorName = workspace.profile?.full_name ?? user.email ?? 'Setu Flow user';
  const provider = clean(intake.source_provider).toLowerCase() || 'interakt';

  const { error } = await db.from('lead_intake_messages').insert({
    organization_id: organization.id,
    intake_id: intake.id,
    provider,
    external_message_id: `setu-call:${randomUUID()}`,
    event_type: 'call_logged',
    direction: 'system',
    actor_type: 'agent',
    actor_name: actorName,
    message_type: 'Call',
    message_text: summary,
    message_payload: {
      disposition,
      duration: duration || null,
      notes: notes || null,
      actor_user_id: user.id,
      source_provider: provider,
    },
    sent_at: now,
    status: 'logged',
    updated_at: now,
  });
  if (error) throw new Error(`Unable to log call: ${String(error.message ?? 'unknown database error')}`);

  await db.from('lead_intake_staging')
    .update({ source_modified_at: now, updated_at: now })
    .eq('id', rowId)
    .eq('organization_id', organization.id)
    .in('source_provider', SUPPORTED_PROVIDERS);

  revalidateInboundWork(organization.id);
}


function canManageInboundFollowUps(workspace: Awaited<ReturnType<typeof requireWorkspace>>) {
  return workspace.currentRoles.some(role => MANAGER_ROLES.has(clean(role).toLowerCase()));
}

async function requireOwnedInboundRow(db: any, organizationId: string, userId: string, workspace: Awaited<ReturnType<typeof requireWorkspace>>, rowId: string) {
  const { data: intake, error } = await db.from('lead_intake_staging')
    .select('id,setu_assigned_user_id,person_name,contact_name,company_name,source_provider,qualified_lead_id,bad_inquiry_at,sales_queue_suppressed,intake_status')
    .eq('id', rowId)
    .eq('organization_id', organizationId)
    .in('source_provider', SUPPORTED_PROVIDERS)
    .maybeSingle();
  if (error || !intake?.id) throw new Error('Inbound inquiry not found.');
  if (!canManageInboundFollowUps(workspace) && clean(intake.setu_assigned_user_id) !== userId) throw new Error('This inbound inquiry is assigned to another Sales user.');
  if (intake.qualified_lead_id || intake.bad_inquiry_at || intake.sales_queue_suppressed === true || ACTIVE_EXCLUSIONS.has(clean(intake.intake_status).toLowerCase())) {
    throw new Error('This inquiry is no longer active. Use the linked CRM lead if available.');
  }
  return intake;
}

async function logFollowUpEvent(db: any, organizationId: string, intake: any, user: any, workspace: any, eventType: string, text: string) {
  const now = new Date().toISOString();
  const actorName = workspace.profile?.full_name ?? user.email ?? 'Setu Flow user';
  await db.from('lead_intake_messages').insert({
    organization_id: organizationId,
    intake_id: intake.id,
    provider: clean(intake.source_provider).toLowerCase() || 'interakt',
    external_message_id: `setu-follow-up:${randomUUID()}`,
    event_type: eventType,
    direction: 'system',
    actor_type: 'agent',
    actor_name: actorName,
    message_type: 'Follow-up',
    message_text: text,
    message_payload: { actor_user_id: user.id },
    sent_at: now,
    status: 'logged',
    updated_at: now,
  });
}

export async function createOrRescheduleInboundFollowUp(formData: FormData): Promise<void> {
  const { workspace, organization, user } = await requireStarkPackmateSalesAccess();
  const db = createAdminSupabaseClient() as any;
  if (!db) throw new Error('Database admin client unavailable.');

  const rowId = clean(formData.get('rowId'));
  const scheduledAtRaw = clean(formData.get('scheduledAt'));
  const followUpId = clean(formData.get('followUpId'));
  const previousScheduledAt = clean(formData.get('previousScheduledAt'));
  const reason = clean(formData.get('reason'));
  const notesRaw = clean(formData.get('notes'));
  if (!rowId || !scheduledAtRaw) throw new Error('Follow-up date and time are required.');

  const scheduledAt = new Date(scheduledAtRaw);
  if (Number.isNaN(scheduledAt.getTime())) throw new Error('Choose a valid follow-up date and time.');
  if (scheduledAt.getTime() <= Date.now() + 60 * 1000) throw new Error('Follow-up must be scheduled at least 1 minute in the future.');

  const intake = await requireOwnedInboundRow(db, organization.id, user.id, workspace, rowId);
  const notes = [reason, notesRaw].filter(Boolean).join(' — ') || 'Follow up with customer';

  const nextDate = scheduledAt.toISOString();
  const updatedAt = new Date().toISOString();
  if (followUpId) {
    // The selected task belongs to its current assignee, even when an owner
    // reschedules it. Never cancel the original before the new time is saved.
    if (!previousScheduledAt || !Number.isFinite(Date.parse(previousScheduledAt))) throw new Error('Refresh this inquiry before rescheduling.');
    let query = db.from('inbound_follow_ups')
      .update({ scheduled_at: nextDate, notes, updated_at: updatedAt,
        ...(Date.parse(previousScheduledAt) === scheduledAt.getTime() ? {} : { reminder_sent_at: null }) })
      .eq('id', followUpId).eq('organization_id', organization.id).eq('inbound_staging_id', rowId)
      .eq('status', 'scheduled').eq('scheduled_at', previousScheduledAt);
    if (!canManageInboundFollowUps(workspace)) query = query.eq('assigned_user_id', user.id);
    const { data, error } = await query.select('id').maybeSingle();
    if (error || !data?.id) throw new Error('This follow-up could not be rescheduled. Refresh the inquiry before retrying.');
  } else {
    // Keep one self-owned scheduled task per inquiry, enforced by the
    // existing database index. A stale Create form must not overwrite it.
    const { error } = await db.from('inbound_follow_ups').insert({
      organization_id: organization.id, inbound_staging_id: rowId, assigned_user_id: user.id,
      scheduled_at: nextDate, status: 'scheduled', notes, created_by: user.id, updated_at: updatedAt,
    });
    if (error?.code === '23505') throw new Error('A follow-up is already scheduled. Refresh the inquiry to reschedule it.');
    if (error) throw new Error(`Unable to schedule follow-up: ${String(error.message ?? 'unknown database error')}`);
  }

  await logFollowUpEvent(
    db,
    organization.id,
    intake,
    user,
    workspace,
    followUpId ? 'follow_up_rescheduled' : 'follow_up_scheduled',
    `Follow-up ${followUpId ? 'rescheduled' : 'scheduled'} for ${nextDate}: ${notes}`,
  );

  revalidateInboundWork(organization.id);
}

export async function completeInboundFollowUp(formData: FormData): Promise<void> {
  const { workspace, organization, user } = await requireStarkPackmateSalesAccess();
  const db = createAdminSupabaseClient() as any;
  if (!db) throw new Error('Database admin client unavailable.');

  const rowId = clean(formData.get('rowId'));
  const followUpId = clean(formData.get('followUpId'));
  const previousScheduledAt = clean(formData.get('previousScheduledAt'));
  if (!rowId || !followUpId || !Number.isFinite(Date.parse(previousScheduledAt))) throw new Error('Refresh this inquiry before completing the follow-up.');

  const intake = await requireOwnedInboundRow(db, organization.id, user.id, workspace, rowId);
  const now = new Date().toISOString();
  let query = db.from('inbound_follow_ups')
    .update({ status: 'completed', completed_at: now, updated_at: now })
    .eq('id', followUpId).eq('organization_id', organization.id).eq('inbound_staging_id', rowId)
    .eq('status', 'scheduled').eq('scheduled_at', previousScheduledAt);
  if (!canManageInboundFollowUps(workspace)) query = query.eq('assigned_user_id', user.id);
  const { data, error } = await query.select('id').maybeSingle();
  if (error || !data?.id) throw new Error('This follow-up could not be completed. Refresh the inquiry before retrying.');

  await logFollowUpEvent(db, organization.id, intake, user, workspace, 'follow_up_completed', 'Follow-up marked completed.');
  revalidateInboundWork(organization.id);
}
