import 'server-only';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { getCurrentWorkspace } from '@/lib/workspace/auth';
import { isDriveUuid } from './mail-copy';
import { isWorkspaceDriveHost } from './host';
import { verifyPilotSession } from '@/lib/workspace/transcript/owner-session';

export type DriveActor = { organizationId: string; userId: string; canOwn: boolean };
export type DriveAccess = DriveActor & { db: any };

/** Verify the actual member and product scope, not a CRM role or client input. */
export async function activeDriveMember(db: any, organizationId: string, userId: string): Promise<boolean> {
  const [member, grant, product, entitlement] = await Promise.all([
    db.from('organization_members').select('user_id').eq('organization_id', organizationId).eq('user_id', userId).eq('is_active', true).maybeSingle(),
    db.from('org_module_grants').select('enabled').eq('organization_id', organizationId).eq('module_key', 'setu_mail').maybeSingle(),
    db.from('organization_member_product_access').select('mail_enabled').eq('organization_id', organizationId).eq('user_id', userId).maybeSingle(),
    db.from('mail_entitlements').select('status,storage_limit_bytes').eq('organization_id', organizationId).maybeSingle(),
  ]);
  if ([member, grant, product, entitlement].some(r => r.error) || !member.data ||
      grant.data?.enabled !== true || product.data?.mail_enabled === false ||
      entitlement.data?.status !== 'active' || !(Number(entitlement.data.storage_limit_bytes) > 0)) return false;
  if (product.data?.mail_enabled === true) return true;
  // Legacy users without a product row must prove a current readable Mail
  // assignment. Org membership alone is never a Mail license.
  const assignments = await db.from('mail_mailbox_access').select('mailbox_id').eq('organization_id', organizationId)
    .eq('user_id', userId).eq('can_read', true).limit(1000);
  if (assignments.error || !Array.isArray(assignments.data)) return false;
  const ids = assignments.data.map((a: {mailbox_id: string}) => a.mailbox_id).filter(isDriveUuid);
  if (!ids.length) return false;
  const mailboxes = await db.from('mail_mailboxes').select('id').eq('organization_id', organizationId)
    .eq('status','active').in('id', ids).limit(1);
  return !mailboxes.error && Array.isArray(mailboxes.data) && mailboxes.data.length > 0;
}

/**
 * Called only by a previously verified organizer/Drive request. Server-only
 * and double-checked inside the service-role-only SQL RPC. No quota allocation
 * is attempted when the separately approved multiuser rollout flag is off.
 */
export async function ensureEligibleDriveOwnerQuota(db: any, organizationId: string, userId: string): Promise<boolean> {
  if(process.env.SETU_WORKSPACE_DRIVE_MULTIUSER_ENABLED!=='true' ||
    !isDriveUuid(organizationId) || !isDriveUuid(userId) ||
    !await activeDriveMember(db,organizationId,userId)) return false;
  const {data,error}=await db.rpc('workspace_drive_ensure_owner_quota',{p_org:organizationId,p_owner:userId});
  return !error && data===true;
}

export async function getDriveAccess(host: string | null, opts?: {provision?: boolean}): Promise<DriveAccess | null> {
  if (!isWorkspaceDriveHost(host)) return null;
  try {
  const w = await getCurrentWorkspace();
  const organizationId = w.organization?.id, userId = w.user?.id;
  if (w.missingEnv || !isDriveUuid(organizationId) || !isDriveUuid(userId) || !w.membership?.is_active ||
      w.membership.organization_id !== organizationId || w.membership.user_id !== userId ||
      !await verifyPilotSession(userId)) return null;
  const db = createAdminSupabaseClient() as any;
  if (!db || !await activeDriveMember(db, organizationId, userId)) return null;
  const quota = await db.from('workspace_drive_pilot_quota').select('singleton').eq('organization_id', organizationId).eq('owner_user_id', userId).eq('singleton', true).maybeSingle();
  if (quota.error) return null;
  let canOwn=quota.data?.singleton===true;
  if(!canOwn && process.env.SETU_WORKSPACE_DRIVE_MULTIUSER_ENABLED==='true'){
    // Navigation/page rendering is read-only. Verify the migration's policy
    // before showing Drive; create a zero-used quota row on explicit POST only.
    const eligible=await db.rpc('workspace_drive_owner_license',{p_org:organizationId,p_owner:userId});
    if(!eligible.error&&eligible.data===true){
      canOwn=opts?.provision ? await ensureEligibleDriveOwnerQuota(db,organizationId,userId) : true;
    }
  }
  if(!canOwn){
    if(process.env.SETU_WORKSPACE_DRIVE_MEMBER_SHARES_ENABLED!=='true')return null;
    const shared=await db.rpc('workspace_drive_member_shared_list',{p_org:organizationId,p_recipient:userId,p_offset:0});
    if(shared.error||!Array.isArray(shared.data)||shared.data.length===0)return null;
  }
  return { db, organizationId, userId, canOwn };
  } catch { return null; }
}
