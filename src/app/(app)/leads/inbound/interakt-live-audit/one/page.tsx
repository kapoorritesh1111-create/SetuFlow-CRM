import { requireWorkspace } from '@/lib/workspace/auth';
import { isVerifiedPlatformSupport } from '@/lib/workspace/platform-support';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { fetchInteraktContacts } from '@/features/integrations/interakt/client';
import { authorizeOneLookup, runOneContactLookup, intakeId, orgId } from '@/features/integrations/interakt/one-contact-lookup';
import { notFound } from 'next/navigation';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export default async function Page() {
  const workspace = await requireWorkspace();
  if (!await authorizeOneLookup(workspace, isVerifiedPlatformSupport)) notFound();
  const db = createAdminSupabaseClient() as any;
  if (!db) return <main>Database unavailable. No changes made.</main>;
  const { data, error } = await db.from('lead_intake_staging')
    .select('id,external_contact_id,source_created_at,interakt_assignee_name,setu_assigned_name,setu_assigned_email,setu_assignment_origin')
    .eq('id', intakeId).eq('organization_id', orgId).eq('source_provider','interakt').is('setu_assigned_user_id',null).is('setu_assigned_invitation_id',null).is('qualified_lead_id',null).maybeSingle();
  if (error) return <main>Lookup unavailable. No changes made.</main>;
  const result = await runOneContactLookup(data, fetchInteraktContacts);
  const labels = {
    'owner-present': 'Interakt returned a usable chat assignee email for the exact inquiry.',
    'owner-name-only': 'Interakt returned an assignee name without a verified email. Do not automatically reassign.',
    'owner-not-returned': 'Interakt returned the exact inquiry, but no usable chat assignee field. Current inbox ownership is unknown.',
    'contact-not-returned': 'The exact inquiry was not returned in the bounded window; current ownership is unknown.',
    'incomplete': 'Lookup could not be completed safely; current ownership is unknown.',
    'not-pending': 'Inquiry is no longer the verified pending record; lookup skipped.',
    'unavailable': 'Lookup unavailable; current ownership is unknown.',
  } as const;
  return <main><h1>Single pending inquiry check</h1><p>{labels[result]}</p><p>Checked: {new Date().toISOString()}. Read-only. No records changed.</p></main>;
}
