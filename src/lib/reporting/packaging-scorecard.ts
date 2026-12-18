import { getWorkspaceRoleDisplayName, normalizeWorkspaceRoles } from '@/lib/workspace/roles';
import type { PackagingIdentity } from './packaging-attribution';

/** S52-PBI-008/013: report recorded actor/assignee evidence, never a productivity score. */
export const PACKAGING_SCORECARD_METRICS = [
  'inquiryAssigned',
  'inquiryWorked',
  'inquiryContacted',
  'inquiryQualified',
  'inquiryConverted',
  'crmCreated',
  'quoteCreated',
  'firstWin',
  'callAttempted',
  'callConnected',
  'callUnanswered',
  'outboundMessage',
  'followUpCompleted',
  'meetingCompleted',
] as const;

export type PackagingScorecardMetric = (typeof PACKAGING_SCORECARD_METRICS)[number];
export type PackagingScorecardCounts = Record<PackagingScorecardMetric, number | null>;
export type PackagingScorecardOrigin = 'inbound' | 'other';
export type PackagingScorecardObservation = {
  organizationId: string;
  /** Stable event identifier in the underlying source; separate ID namespace per metric. */
  id: string;
  occurredAt: string;
  /** Recorded assignee for inquiryAssigned, otherwise the recorded actor, not a current owner. */
  userId: string | null;
  /** Verified source/link for this evidence. Unknown is never assumed inbound. */
  origin?: PackagingScorecardOrigin | null;
  /** Qualified/converted CRM lead or won lead ID; required for those distinct-subject metrics. */
  subjectId?: string | null;
};

export type PackagingScorecardInput = {
  organizationId: string;
  period: { startUtc: string | null; endUtc: string };
  population: 'all' | 'inbound';
  /** Null/omitted means unavailable. Empty arrays mean the source was read and contains no evidence. */
  events: Partial<Record<PackagingScorecardMetric, readonly PackagingScorecardObservation[] | null>>;
  resolveIdentity: (userId?: string | null) => PackagingIdentity;
  supportUserIds?: ReadonlySet<string>;
};

export type PackagingScorecardRow = {
  userId: string;
  label: string;
  memberActive: boolean | null;
  counts: PackagingScorecardCounts;
  observedActive: boolean;
  internalSupport: boolean;
};

type Fact = {
  id: string;
  at: number;
  userId: string | null;
  origin: PackagingScorecardOrigin | null;
  subjectId: string | null;
};

const subjectMetrics = new Set<PackagingScorecardMetric>(['inquiryQualified', 'inquiryConverted', 'firstWin', 'inquiryWorked', 'inquiryContacted']);
const activeMetrics = new Set<PackagingScorecardMetric>(PACKAGING_SCORECARD_METRICS.filter(metric => metric !== 'inquiryAssigned'));

function instant(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return Number.NaN;
  return Date.parse(value);
}

function clean(value?: string | null) {
  return typeof value === 'string' ? value.trim() || null : null;
}

function toFact(row: PackagingScorecardObservation, metric: PackagingScorecardMetric): Fact | null {
  const id = clean(row.id);
  const subjectId = clean(row.subjectId);
  const at = instant(row.occurredAt);
  if (!id || !Number.isFinite(at) || (subjectMetrics.has(metric) && !subjectId)) return null;
  return {
    id,
    at,
    userId: clean(row.userId),
    origin: row.origin === 'inbound' || row.origin === 'other' ? row.origin : null,
    subjectId,
  };
}

type MergeableFact = Fact & { actorConflict?: boolean; originConflict?: boolean };

function mergeSameEvent(a: MergeableFact, b: Fact): MergeableFact | null {
  if (a.at !== b.at || (a.subjectId && b.subjectId && a.subjectId !== b.subjectId)) return null;
  const actorConflict = a.actorConflict || Boolean(a.userId && b.userId && a.userId !== b.userId);
  const originConflict = a.originConflict || Boolean(a.origin && b.origin && a.origin !== b.origin);
  return {
    ...a,
    userId: actorConflict ? null : a.userId ?? b.userId,
    origin: originConflict ? null : a.origin ?? b.origin,
    subjectId: a.subjectId ?? b.subjectId,
    actorConflict,
    originConflict,
  };
}

function deduplicatedFacts(rows: readonly PackagingScorecardObservation[], metric: PackagingScorecardMetric, organizationId: string) {
  const byId = new Map<string, MergeableFact | null>();
  let invalid = 0;
  for (const row of rows) {
    if (row.organizationId !== organizationId) continue;
    const fact = toFact(row, metric);
    if (!fact) { invalid++; continue; }
    const previous = byId.get(fact.id);
    if (previous === null) continue;
    byId.set(fact.id, previous ? mergeSameEvent(previous, fact) : fact);
  }
  const all = [...byId.values()];
  return {
    facts: all.filter((fact): fact is MergeableFact => fact !== null),
    conflicting: all.filter(fact => fact === null || fact.actorConflict || fact.originConflict).length,
    invalid,
  };
}

/** Subject-level dedup retains first evidence; ties with differing actors are unattributed. */
function earliestPerSubject(facts: readonly MergeableFact[]): MergeableFact[] {
  const bySubject = new Map<string, MergeableFact>();
  for (const fact of facts) {
    if (!fact.subjectId) continue;
    const previous = bySubject.get(fact.subjectId);
    if (!previous || fact.at < previous.at) {
      bySubject.set(fact.subjectId, fact);
    } else if (fact.at === previous.at) {
      bySubject.set(fact.subjectId, mergeSameEvent(previous, fact) ?? previous);
    }
  }
  return [...bySubject.values()];
}

function onePerActorAndInquiry(facts: readonly MergeableFact[]) {
  const chosen = new Map<string, MergeableFact>();
  for (const fact of facts) {
    if (!fact.subjectId) continue;
    const key = JSON.stringify([fact.userId, fact.subjectId]);
    const existing = chosen.get(key);
    if (!existing || fact.at < existing.at) chosen.set(key, fact);
  }
  return [...chosen.values()];
}

function emptyCounts(events: PackagingScorecardInput['events']): PackagingScorecardCounts {
  return Object.fromEntries(PACKAGING_SCORECARD_METRICS.map(metric => [metric, events[metric] == null ? null : 0])) as PackagingScorecardCounts;
}

function increment(counts: PackagingScorecardCounts, key: PackagingScorecardMetric) {
  const count = counts[key];
  if (count !== null) counts[key] = count + 1;
}

/**
 * Pass full first-win history (through period end), or independently certified first-win events.
 * A call outcome lane must be backed by that outcome's stored evidence; attempts do not infer outcomes.
 * "Observed active" is a distinct known actor count across loaded action feeds, not logins.
 */
export function summarizePackagingScorecard({ organizationId, period, population, events, resolveIdentity, supportUserIds }: PackagingScorecardInput) {
  const start = period.startUtc === null ? -Infinity : instant(period.startUtc);
  const end = instant(period.endUtc);
  if (!organizationId || !(start <= end) || !Number.isFinite(end)) throw new Error('Invalid scorecard scope or period.');

  const totals = emptyCounts(events);
  const unattributed = emptyCounts(events);
  const unknownOrigin = emptyCounts(events);
  const evidenceIssues = emptyCounts(events);
  const rows = new Map<string, PackagingScorecardRow>();
  const activeSources = [...activeMetrics].filter(metric => events[metric] != null);

  for (const metric of PACKAGING_SCORECARD_METRICS) {
    const source = events[metric];
    if (source == null) continue;
    const { facts, conflicting, invalid } = deduplicatedFacts(source, metric, organizationId);
    evidenceIssues[metric] = conflicting + invalid;
    const inPeriod = (fact: Fact) => fact.at >= start && fact.at < end;
    // Pick first wins before filtering dates or origin; reopened rows are never new wins.
    const periodFacts = metric === 'firstWin'
      ? earliestPerSubject(facts).filter(inPeriod)
      : facts.filter(inPeriod);
    const distinct = metric === 'inquiryQualified' || metric === 'inquiryConverted'
      ? earliestPerSubject(periodFacts)
      : metric === 'inquiryWorked' || metric === 'inquiryContacted' ? onePerActorAndInquiry(periodFacts) : periodFacts;
    const selected = distinct.filter(fact => {
      if (fact.origin === null) increment(unknownOrigin, metric);
      return population === 'all' || fact.origin === 'inbound';
    });
    for (const fact of selected) {
      increment(totals, metric);
      const identity = fact.userId ? resolveIdentity(fact.userId) : null;
      if (!identity?.userId || identity.userId !== fact.userId) {
        increment(unattributed, metric);
        continue;
      }
      let row = rows.get(identity.userId);
      if (!row) {
        row = {
          userId: identity.userId,
          label: identity.label,
          memberActive: identity.memberActive,
          counts: emptyCounts(events),
          observedActive: false,
          internalSupport: supportUserIds?.has(identity.userId) ?? false,
        };
        rows.set(row.userId, row);
      }
      increment(row.counts, metric);
      if (activeMetrics.has(metric)) row.observedActive = true;
    }
  }

  const sorted = [...rows.values()].sort((a, b) => a.label.localeCompare(b.label, 'en') || a.userId.localeCompare(b.userId, 'en'));
  const staffRows = sorted.filter(row => !row.internalSupport);
  const supportRows = sorted.filter(row => row.internalSupport);
  return {
    rows: staffRows,
    supportRows,
    totals,
    unattributed,
    unknownOrigin,
    /** May include retained facts with conflicting actor/origin, counted without that attribution. */
    evidenceIssues,
    activeSources,
    activeUsers: activeSources.length ? staffRows.filter(row => row.observedActive).length : null,
    internalSupportActiveUsers: activeSources.length ? supportRows.filter(row => row.observedActive).length : null,
    loginCounts: { status: 'unavailable', reason: 'not_recorded' } as const,
  };
}

/** Current membership grouping, not a claim about what role a person had on the activity date. */
export const PACKAGING_OWNER_ACTIVITY_METRICS = ['inquiryQualified', 'quoteCreated', 'firstWin'] as const;
export type PackagingCurrentRoleMember = { userId: string; roles: readonly string[] };
export function summarizePackagingCurrentRoleActivity(
  scorecard: ReturnType<typeof summarizePackagingScorecard>,
  members: readonly PackagingCurrentRoleMember[],
) {
  const keys = PACKAGING_OWNER_ACTIVITY_METRICS;
  const memberships = new Map<string, Set<string>>();
  for (const member of members) {
    const roles = memberships.get(member.userId) ?? new Set<string>();
    normalizeWorkspaceRoles(member.roles).forEach(role => roles.add(role));
    memberships.set(member.userId, roles);
  }
  type RoleCounts = Record<(typeof keys)[number], number | null>;
  const byRole = new Map<string, RoleCounts>();
  const roleKey = (roles: Set<string>) => [...roles].sort().map(getWorkspaceRoleDisplayName).join(' + ');
  function createRole(label: string) {
    const counts = byRole.get(label) ?? Object.fromEntries(keys.map(metric => [metric, scorecard.totals[metric] === null ? null : 0])) as RoleCounts;
    byRole.set(label, counts);
    return counts;
  }
  for (const roles of memberships.values()) if (roles.size) createRole(roleKey(roles));
  for (const row of scorecard.rows) {
    const roles = memberships.get(row.userId);
    const group = createRole(roles?.size ? roleKey(roles) : 'Role not verified');
    for (const metric of keys) {
      const current = group[metric], amount = row.counts[metric];
      group[metric] = amount === null || current === null ? null : current + amount;
    }
  }
  if (keys.some(metric => Boolean(scorecard.unattributed[metric]))) byRole.set('Actor not identified', Object.fromEntries(
    keys.map(metric => [metric, scorecard.unattributed[metric]]),
  ) as RoleCounts);
  return [...byRole].map(([role, counts]) => ({ role, counts })).sort((left, right) => left.role.localeCompare(right.role));
}
