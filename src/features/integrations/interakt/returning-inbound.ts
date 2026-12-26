import 'server-only';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { getWorkspaceRenderAccess } from '@/lib/workspace/render-access';
import { canReadSharedStarkInbound } from './pending-assignment-access';

const STARK_ORG = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
type Workspace = Awaited<ReturnType<typeof getWorkspaceRenderAccess>>;

export type ReturningInquiry = {
  inquiry_id: string;
  started_at: string;
  last_activity_at: string;
  status: string;
  contact_name: string;
  phone: string | null;
  crm_owner: string;
  crm_lead_id: string | null;
  preview: string | null;
  messages: Array<{ id: string; at: string; text: string | null; type: string | null }>;
};
export type ReturningPage = { allowed: boolean; total: number; rows: ReturningInquiry[]; unavailable?: boolean };

export function canReadReturningInquiries(workspace: Workspace): boolean {
  if (workspace.organization?.id !== STARK_ORG || !workspace.user || !workspace.membership?.is_active) return false;
  const roles = workspace.currentRoles.map(role => String(role).toLowerCase());
  return roles.some(role => ['owner','admin','manager'].includes(role)) || canReadSharedStarkInbound(workspace);
}

export async function readReturningInboundPage(input: {
  q?: string; inbox?: string; owner?: string; page?: number; pageSize?: number; inquiryId?: string;
} = {}, verified?: Workspace): Promise<ReturningPage> {
  const workspace = verified ?? await getWorkspaceRenderAccess();
  if (!canReadReturningInquiries(workspace)) return { allowed: false, total: 0, rows: [] };
  if (input.inquiryId && !ID.test(input.inquiryId)) return { allowed: true, total: 0, rows: [] };
  const pageSize = Math.max(1, Math.min(Number(input.pageSize) || 15, 30));
  const page = Math.max(1, Math.min(Number(input.page) || 1, 10000));
  const scope = ['mine','team','unassigned','owner'].includes(input.inbox ?? '') ? input.inbox : 'team';
  const db: any = createAdminSupabaseClient();
  if (!db) return { allowed: true, total: 0, rows: [], unavailable: true };
  const { data, error } = await db.rpc('stark_returning_inquiry_page', {
    p_organization_id: workspace.organization!.id,
    p_viewer_id: workspace.user!.id,
    p_q: String(input.q ?? '').trim().slice(0,80) || null,
    p_inbox: scope,
    p_owner: String(input.owner ?? '').trim().slice(0,160) || null,
    p_limit: input.inquiryId ? 1 : pageSize,
    p_offset: input.inquiryId ? 0 : (page - 1) * pageSize,
    p_inquiry_id: input.inquiryId ?? null,
  });
  if (error || !data || typeof data.allowed !== 'boolean' || !Number.isSafeInteger(data.total) || !Array.isArray(data.rows))
    return { allowed: true, total: 0, rows: [], unavailable: true };
  return { allowed: data.allowed, total: data.total, rows: data.rows };
}
