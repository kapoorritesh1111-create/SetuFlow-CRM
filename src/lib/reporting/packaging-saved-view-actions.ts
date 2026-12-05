'use server';

import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { getOrganizationVerticals } from '@/lib/verticals/capability';
import { getWorkspaceAccess } from '@/lib/workspace/auth';
import type { Database } from '@/types/database';
import { resolvePackagingVisibility } from './packaging-record-scope';
import {
  PACKAGING_SAVED_VIEW_LABELS, canUsePackagingSavedView, displayPackagingSavedView, parseNewPackagingSavedView,
  type CreatePackagingSavedViewResult, type DeletePackagingSavedViewResult, type ListPackagingSavedViewsResult,
  type PackagingSavedViewAccess, type PackagingSavedViewConfig, type PackagingSavedViewRow,
} from './packaging-saved-views';

const table = 'packaging_report_saved_views' as const;
const viewColumns = 'id,route,period_key,comparison_key,custom_start,custom_end,prior_start,prior_end,metric_key,section_key,evidence_key,label_key,visibility,provider_key,report_status_key';
const maxVisibleRows = 2 * Object.keys(PACKAGING_SAVED_VIEW_LABELS).length;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Row = PackagingSavedViewRow & { organization_id: string; owner_user_id: string | null; created_at: string };
type Insert = PackagingSavedViewConfig & { organization_id: string; owner_user_id: string | null };
type SavedViewDatabase = { public: Omit<Database['public'], 'Tables'> & {
  Tables: Database['public']['Tables'] & {
    packaging_report_saved_views: { Row: Row; Insert: Insert; Update: never; Relationships: [] };
  };
} };

async function savedViewScope(): Promise<{ organizationId: string; userId: string; db: SupabaseClient<SavedViewDatabase>; access: PackagingSavedViewAccess } | null> {
  const { organization, user, membership, currentRoles } = await getWorkspaceAccess();
  const visibility = resolvePackagingVisibility({
    organizationId: organization?.id, userId: user?.id, membership, roles: currentRoles,
    configuredOrganizationIds: (process.env.SETU_PACKAGING_BI_ORGANIZATIONS ?? '').split(',').map(id => id.trim()).filter(Boolean),
  });
  if (!visibility) return null;
  const db = await createClient();
  const organizationId = visibility.organizationId;
  const grants = db.from('org_module_grants').select('module_key,enabled').eq('organization_id', organizationId)
    .in('module_key', ['analytics', 'full_crm', 'orders_compliance', 'trade_show']) as unknown as PromiseLike<{ data: { module_key: string; enabled: boolean }[] | null; error: unknown }>;
  const [vertical, grant] = await Promise.all([getOrganizationVerticals(organizationId, db), grants]);
  const enabled = (key: string) => grant.data?.some(row => row.module_key === key && row.enabled === true);
  if (!vertical.packagingEnabled || grant.error || !enabled('analytics') || !enabled('full_crm')) return null;
  return { organizationId, userId: visibility.userId, db: db as unknown as SupabaseClient<SavedViewDatabase>, access: {
    tier: visibility.tier,
    canViewOperations: visibility.tier === 'corporate' && Boolean(enabled('orders_compliance') || enabled('trade_show')),
  } };
}

export async function listPackagingSavedViews(): Promise<ListPackagingSavedViewsResult> {
  try {
    const scope = await savedViewScope();
    if (!scope) return { ok: false, reason: 'forbidden' };
    const { data, error } = await scope.db.from(table).select(viewColumns).eq('organization_id', scope.organizationId)
      .order('created_at', { ascending: false }).order('id', { ascending: true }).limit(maxVisibleRows);
    if (error || !Array.isArray(data)) return { ok: false, reason: 'unavailable' };
    // The SQL policy already limits private rows to their owner, and shared rows to corporate members.
    return { ok: true, canShare: scope.access.tier === 'corporate',
      views: data.filter(row => canUsePackagingSavedView(row, scope.access)).map(displayPackagingSavedView) };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

export async function createPackagingSavedView(input: unknown): Promise<CreatePackagingSavedViewResult> {
  const filters = parseNewPackagingSavedView(input);
  if (!filters) return { ok: false, reason: 'invalid' };
  try {
    const scope = await savedViewScope();
    if (!scope || !canUsePackagingSavedView(filters, scope.access)) return { ok: false, reason: 'forbidden' };
    const { data, error } = await scope.db.from(table).insert({ ...filters, organization_id: scope.organizationId, owner_user_id: filters.visibility === 'private' ? scope.userId : null })
      .select(viewColumns).single();
    if (error) return { ok: false, reason: error.code === '23505' ? 'duplicate' : 'unavailable' };
    if (!data) return { ok: false, reason: 'unavailable' };
    return { ok: true, view: displayPackagingSavedView(data) };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

export async function deletePackagingSavedView(id: unknown): Promise<DeletePackagingSavedViewResult> {
  if (typeof id !== 'string' || !uuid.test(id)) return { ok: false, reason: 'invalid' };
  try {
    const scope = await savedViewScope();
    if (!scope) return { ok: false, reason: 'forbidden' };
    const { data, error } = await scope.db.from(table).delete().eq('organization_id', scope.organizationId).eq('id', id).select('id');
    if (error || !Array.isArray(data)) return { ok: false, reason: 'unavailable' };
    return data.length === 1 ? { ok: true } : { ok: false, reason: 'not_found' };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}
