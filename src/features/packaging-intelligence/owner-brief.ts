const STARK_PACKMATE_ID = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';

export const OWNER_BRIEF_HREF = '/dashboard/owner-brief';

export function canOpenStarkOwnerBrief(organizationId: string | undefined, canAccessAdmin: boolean, internalSupportCandidate = false) {
  return organizationId === STARK_PACKMATE_ID && (canAccessAdmin || internalSupportCandidate);
}

export function ownerBriefPeriod(value: string | string[] | undefined): 'today' | 'yesterday' | 'last_week' {
  return value === 'today' || value === 'yesterday' ? value : 'last_week';
}
