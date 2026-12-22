import { STARK_PACKMATE_ID } from '../quotes/stark-label-gst';

/** S52-PBI-016. Authorization preparation for server-owned packaging report queries. */
export type PackagingScopeMembership = {
  organization_id: string | null;
  user_id: string | null;
  is_active: boolean | null;
  is_internal_support?: boolean | null;
};

export type PackagingVisibilityInput = {
  organizationId?: string | null;
  userId?: string | null;
  configuredOrganizationIds?: readonly string[] | null;
  roles?: readonly string[] | null;
  membership?: PackagingScopeMembership | null;
  /** Server-verified platform Support, for the Stark Owner dashboard read only. */
  verifiedStarkOwnerDashboardSupport?: boolean;
};

export type PackagingVisibility = {
  tier: 'corporate' | 'assigned';
  organizationId: string;
  userId: string;
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function validId(input: unknown): input is string {
  return typeof input === 'string' && uuidPattern.test(input);
}

/** The application derives every input from its authenticated server workspace and rollout configuration. */
export function resolvePackagingVisibility({
  organizationId, userId, configuredOrganizationIds, roles, membership, verifiedStarkOwnerDashboardSupport,
}: PackagingVisibilityInput): PackagingVisibility | null {
  if (!validId(organizationId) || !validId(userId) || !Array.isArray(configuredOrganizationIds) || !configuredOrganizationIds.includes(organizationId)) return null;
  if (membership?.is_active !== true || membership.organization_id !== organizationId || membership.user_id !== userId) return null;
  if (organizationId === STARK_PACKMATE_ID && membership.is_internal_support === true && verifiedStarkOwnerDashboardSupport === true) {
    return { tier: 'corporate', organizationId, userId };
  }
  if (Array.isArray(roles) && roles.some(role => role === 'owner' || role === 'admin')) return { tier: 'corporate', organizationId, userId };
  if (membership.is_internal_support === true) return { tier: 'assigned', organizationId, userId };
  return null;
}

export type PackagingAssignedScope = PackagingVisibility & {
  /** Selected from the same organization with setu_assigned_user_id equal to userId. */
  intakeIds?: readonly string[] | null;
  /** Selected from the same organization and proven assigned to userId. */
  leadIds?: readonly string[] | null;
};

type InColumn = 'id' | 'intake_id' | 'lead_id' | 'inbound_staging_id';
type FilterTarget = { column: InColumn; source: 'intakeIds' | 'leadIds' };

const assignedTargets = new Map<string, FilterTarget>([
  ['lead_intake_inquiries', { column: 'intake_id', source: 'intakeIds' }],
  ['lead_intake_staging', { column: 'id', source: 'intakeIds' }],
  ['lead_intake_messages', { column: 'intake_id', source: 'intakeIds' }],
  ['inbound_follow_ups', { column: 'inbound_staging_id', source: 'intakeIds' }],
  ['leads', { column: 'id', source: 'leadIds' }],
  ['quotes', { column: 'lead_id', source: 'leadIds' }],
  ['lead_stage_history', { column: 'lead_id', source: 'leadIds' }],
  ['lead_follow_ups', { column: 'lead_id', source: 'leadIds' }],
]);

export type AssignedPackagingRestriction =
  | { kind: 'deny'; reason: 'invalid_scope' | 'unsupported_table' | 'missing_scope' | 'no_assigned_records' }
  | { kind: 'in'; organizationId: string; column: InColumn; values: readonly string[] }
  | { kind: 'eq'; organizationId: string; column: 'owner_user_id'; value: string };

/**
 * Map a tenant-scoped record read to the additional assignment predicate.
 * A valid descriptor always includes its org ID; the query adapter must apply
 * both org and assignment. An unavailable or empty scope never means all rows.
 */
export function assignedPackagingRestriction(
  table: string,
  scope: PackagingAssignedScope | null | undefined,
): AssignedPackagingRestriction {
  if (scope?.tier !== 'assigned' || !validId(scope.organizationId) || !validId(scope.userId)) {
    return { kind: 'deny', reason: 'invalid_scope' };
  }
  if (table === 'calendar_events') {
    return { kind: 'eq', organizationId: scope.organizationId, column: 'owner_user_id', value: scope.userId };
  }
  const target = assignedTargets.get(table);
  if (!target) return { kind: 'deny', reason: 'unsupported_table' };

  const ids = scope[target.source];
  if (!Array.isArray(ids)) return { kind: 'deny', reason: 'missing_scope' };
  if (ids.length === 0) return { kind: 'deny', reason: 'no_assigned_records' };
  const values = new Set<string>();
  for (const id of ids) {
    if (!validId(id)) return { kind: 'deny', reason: 'missing_scope' };
    values.add(id);
  }
  return { kind: 'in', organizationId: scope.organizationId, column: target.column, values: [...values] };
}
