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
    db.from('mail_entitlements').select('status').eq('organization_id', organizationId).maybeSingle(),
  ]);
  return ![member, grant, product, entitlement].some(r => r.error) && Boolean(member.data) &&
    grant.data?.enabled === true && product.data?.mail_enabled !== false && entitlement.data?.status === 'active';
}

export async function getDriveAccess(host: string | null): Promise<DriveAccess | null> {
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
  const canOwn=quota.data?.singleton===true;
  if(!canOwn){
    if(process.env.SETU_WORKSPACE_DRIVE_MEMBER_SHARES_ENABLED!=='true')return null;
    const shared=await db.rpc('workspace_drive_member_shared_list',{p_org:organizationId,p_recipient:userId,p_offset:0});
    if(shared.error||!Array.isArray(shared.data)||shared.data.length===0)return null;
  }
  return { db, organizationId, userId, canOwn };
  } catch { return null; }
}
