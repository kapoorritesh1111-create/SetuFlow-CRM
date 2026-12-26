const STARK_ORG = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const INBOUND_VIEWERS = new Set(['4898db58-98ec-487f-a11f-15e2ed30d102', 'f5f75158-493a-4827-8b6c-721d440ebd85']);
type PendingWorkspace = {
  organization: { id: string } | null;
  user: { id: string } | null;
  membership: { is_active: boolean | null; is_internal_support?: boolean | null } | null;
  currentRoles: readonly string[];
};
export function canReadPendingInteraktAssignment(workspace: PendingWorkspace): boolean {
  if (workspace.organization?.id !== STARK_ORG || !workspace.user || !workspace.membership?.is_active) return false;
  const roles = new Set(workspace.currentRoles.map(role => role.toLowerCase()));
  if (['owner', 'admin', 'manager'].some(role => roles.has(role))) return true;
  return roles.has('sales') && workspace.membership.is_internal_support !== true && INBOUND_VIEWERS.has(workspace.user.id);
}

/** Only the two active Stark inbound Sales staff get shared inquiry access. */
export function canReadSharedStarkInbound(workspace: PendingWorkspace): boolean {
  return workspace.organization?.id === STARK_ORG && Boolean(workspace.user && workspace.membership?.is_active
    && workspace.membership.is_internal_support !== true && INBOUND_VIEWERS.has(workspace.user.id)
    && workspace.currentRoles.some(role => role.toLowerCase() === 'sales')
    && !workspace.currentRoles.some(role => role.toLowerCase() === 'field_sales'));
}
