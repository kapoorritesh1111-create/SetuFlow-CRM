/**
 * S52-PBI-005 — deterministic reporting dimensions. The caller must fetch
 * records using authorized organization scope; these helpers are not an
 * authorization layer. Do not pass a contact's current acquisition values as
 * a historical inquiry snapshot when event-level evidence is missing.
 */
export type PackagingChannelEvidence = {
  source_provider?: string | null;
  acquisition_type?: string | null;
  channel_source?: string | null;
  ad_platform?: string | null;
  ad_network?: string | null;
};

type Dimension = Readonly<{ key: string; label: string }>;
const UNKNOWN: Dimension = Object.freeze({ key: 'unknown', label: 'Unknown' });
const OTHER: Dimension = Object.freeze({ key: 'other', label: 'Other' });

function clean(value?: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function dimension(value: string | null | undefined, labels: Record<string, string>, aliases: Record<string, string> = {}): Dimension {
  const raw = clean(value)?.toLowerCase().replace(/[\s-]+/g, '_');
  if (!raw || /^(?:unknown|unspecified|unavailable|null|none|n\/a|not_recorded)$/.test(raw)) return UNKNOWN;
  const key = Object.hasOwn(aliases, raw) ? aliases[raw] : raw;
  // Source columns are historically free text. Do not show unrecognized raw values in reports.
  return Object.hasOwn(labels, key) ? { key, label: labels[key] } : OTHER;
}

export function normalizePackagingChannel(evidence: PackagingChannelEvidence) {
  return {
    provider: dimension(evidence.source_provider, { interakt: 'Interakt', indiamart: 'IndiaMART' }, { india_mart: 'indiamart' }),
    acquisition: dimension(evidence.acquisition_type, {
      ctwa: 'Click to WhatsApp (CTWA)', organic: 'Organic', marketplace_inbound: 'Marketplace inbound',
      referral: 'Referral', outbound: 'Outbound', trade_event: 'Trade event', direct: 'Direct',
    }, { click_to_whatsapp: 'ctwa', marketplace: 'marketplace_inbound' }),
    channel: dimension(evidence.channel_source, {
      whatsapp: 'WhatsApp', indiamart: 'IndiaMART', web: 'Website', instagram: 'Instagram',
      facebook: 'Facebook', email: 'Email', phone: 'Phone', marketplace: 'Marketplace',
    }, { whats_app: 'whatsapp', india_mart: 'indiamart', website: 'web' }),
    platform: dimension(evidence.ad_platform, { facebook: 'Facebook', instagram: 'Instagram' }),
    network: dimension(evidence.ad_network, { meta: 'Meta', google: 'Google' }),
  };
}

export type PackagingMemberIdentity = {
  organization_id: string;
  user_id: string;
  display_name?: string | null;
  is_active?: boolean | null;
};
export type PackagingProfileIdentity = { id: string; full_name?: string | null };
export type PackagingIdentity = {
  userId: string | null;
  label: string;
  labelSource: 'member' | 'profile' | 'unknown';
  memberActive: boolean | null;
};

type ResolveIdentity = (userId?: string | null) => PackagingIdentity;
function safeDisplayName(name?: string | null): string | null {
  const value = clean(name)?.replace(/\s+/g, ' ');
  // Never use email/login/phone values as a fallback display name.
  if (!value || value.length > 100 || /@|https?:\/\/|^\+?[\d().\s-]+$/i.test(value)) return null;
  return value;
}

/** Only a membership in this organization permits resolving profile names. */
export function createPackagingIdentityLookup(
  organizationId: string,
  memberships: readonly PackagingMemberIdentity[],
  profiles: readonly PackagingProfileIdentity[] = [],
): ResolveIdentity {
  const readers = new Map<string, PackagingMemberIdentity>();
  for (const member of memberships) {
    if (!organizationId || member.organization_id !== organizationId || !clean(member.user_id)) continue;
    const existing = readers.get(member.user_id);
    if (!existing || (!safeDisplayName(existing.display_name) && safeDisplayName(member.display_name))) {
      readers.set(member.user_id, member);
    }
  }
  const profileNames = new Map<string, string>();
  for (const profile of profiles) {
    const name = safeDisplayName(profile.full_name);
    if (name && readers.has(profile.id)) profileNames.set(profile.id, name);
  }
  return (userId) => {
    const key = clean(userId);
    const member = key ? readers.get(key) : undefined;
    if (!key || !member) return { userId: null, label: 'Unknown user', labelSource: 'unknown', memberActive: null };
    const label = safeDisplayName(member.display_name);
    const profileLabel = profileNames.get(key);
    const memberActive = member.is_active ?? null;
    if (label) return { userId: key, label, labelSource: 'member', memberActive };
    if (profileLabel) return { userId: key, label: profileLabel, labelSource: 'profile', memberActive };
    return { userId: key, label: 'Unnamed user', labelSource: 'unknown', memberActive };
  };
}

export type PackagingAttributionInput = {
  ownerUserId?: string | null;
  coordinatorUserId?: string | null;
  creatorUserId?: string | null;
  converterUserId?: string | null;
  closerUserId?: string | null;
  historicalOwner?: PackagingOwnerAttribution;
};
export type PackagingOwnerAttribution =
  | { evidence: 'assignment_history'; userId: string | null }
  | { evidence: 'unknown'; userId: null };

export function resolvePackagingAttribution(resolveIdentity: ResolveIdentity, input: PackagingAttributionInput) {
  const recorded = (
    id: string | null | undefined,
    evidence: 'current_only' | 'event_actor',
  ): PackagingIdentity & { evidence: 'current_only' | 'event_actor' | 'unknown' } => ({
    ...resolveIdentity(id),
    evidence: clean(id) ? evidence : 'unknown',
  });
  const historical = input.historicalOwner ?? { evidence: 'unknown', userId: null };
  return {
    owner: recorded(input.ownerUserId, 'current_only'),
    coordinator: recorded(input.coordinatorUserId, 'current_only'),
    creator: recorded(input.creatorUserId, 'event_actor'),
    converter: recorded(input.converterUserId, 'event_actor'),
    closer: recorded(input.closerUserId, 'event_actor'),
    historicalOwner: { ...resolveIdentity(historical.userId), evidence: historical.evidence },
  };
}

export type PackagingAssignmentEvent = {
  /** Derived by the caller from the scoped lead join; not a column on lead_assignment_history. */
  organization_id: string;
  lead_id: string;
  assigned_at: string;
  to_user_id: string | null;
};

function parseTimestamp(value: string): number {
  // Reject timestamps without an offset so browser/server locale never changes outcomes.
  if (!/T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return NaN;
  return Date.parse(value);
}

/**
 * Only attribute assignments at or before the event using recorded history.
 * A later reassignment, current owner, or conflicting same-time writes cannot
 * supply missing historical credit.
 */
export function selectPackagingAssignmentAsOf(
  organizationId: string,
  leadId: string,
  at: string,
  history: readonly PackagingAssignmentEvent[],
): PackagingOwnerAttribution {
  const cutoff = parseTimestamp(at);
  if (!organizationId || !leadId || !Number.isFinite(cutoff)) return { evidence: 'unknown', userId: null };
  let mostRecent = -Infinity;
  const assignments = new Set<string | null>();
  for (const event of history) {
    if (event.organization_id !== organizationId || event.lead_id !== leadId) continue;
    const time = parseTimestamp(event.assigned_at);
    if (!Number.isFinite(time) || time > cutoff || time < mostRecent) continue;
    if (time > mostRecent) {
      mostRecent = time;
      assignments.clear();
    }
    assignments.add(clean(event.to_user_id));
  }
  if (assignments.size !== 1) return { evidence: 'unknown', userId: null };
  return { evidence: 'assignment_history', userId: [...assignments][0] };
}

export type PackagingWinTransition = {
  organization_id: string;
  id: string;
  lead_id: string;
  changed_at: string;
  changed_by: string | null;
  /** Derived from the scoped to_stage (and optional from_stage) join. */
  is_won: boolean;
  from_is_won?: boolean | null;
};

/**
 * Pass the complete visible history before applying a reporting date window.
 * Record one first actual win per lead; same-time tie break is event ID.
 */
export function selectFirstPackagingWins<T extends PackagingWinTransition>(
  organizationId: string,
  transitions: readonly T[],
): T[] {
  if (!organizationId) return [];
  const firstByLead = new Map<string, { event: T; at: number }>();
  for (const event of transitions) {
    if (event.organization_id !== organizationId || !clean(event.lead_id) || !clean(event.id)
      || event.is_won !== true || event.from_is_won === true) continue;
    const at = parseTimestamp(event.changed_at);
    if (!Number.isFinite(at)) continue;
    const first = firstByLead.get(event.lead_id);
    if (!first || at < first.at || (at === first.at && event.id < first.event.id)) {
      firstByLead.set(event.lead_id, { event, at });
    }
  }
  return [...firstByLead.values()].sort((a, b) =>
    a.at - b.at || (a.event.id === b.event.id ? 0 : a.event.id < b.event.id ? -1 : 1),
  ).map(({ event }) => event);
}
