/** S52-PBI-009: distinguish today's CRM snapshot from historical outcomes. */
export type PackagingPipelineOrigin = 'inbound_linked' | 'direct_created' | 'unknown';
export type PackagingPipelineLead = {
  organization_id: string;
  id: string;
  pipeline_id: string | null;
  stage_id: string | null;
  created_at: string;
  updated_at?: string | null;
  owner_user_id?: string | null;
  coordinator_user_id?: string | null;
  deal_value?: number | string | null;
  deal_currency?: string | null;
  /** Set direct_created only from affirmative CRM provenance, not absence of a link. */
  lead_origin?: PackagingPipelineOrigin | null;
};
export type PackagingPipelineStage = {
  id: string;
  pipeline_id: string;
  /** If absent, the adapter must get stages through the org-scoped pipeline join. */
  organization_id?: string;
  name: string;
  sort_order?: number | null;
  is_closed: boolean;
  is_won: boolean;
  is_lost: boolean;
};
export type PackagingPipelineTransition = {
  organization_id: string;
  id: string;
  lead_id: string;
  from_stage_id: string | null;
  to_stage_id: string | null;
  changed_at: string;
  changed_by?: string | null;
  /** Optional existing canonical loss note. Never included in a rollup or displayed. */
  note?: string | null;
};
export type PackagingPipelineInput = {
  organizationId: string;
  period: { startUtc: string | null; endUtc: string };
  /** Timestamp of taking the current snapshot, not a historical reconstruction date. */
  asOfUtc: string;
  leads: readonly PackagingPipelineLead[] | null;
  stages: readonly PackagingPipelineStage[] | null;
  /** Include first-win history through the period end, even before the window starts. */
  transitions: readonly PackagingPipelineTransition[] | null;
  inboundLinkedLeadIds?: ReadonlySet<string> | null;
};

type StageKind = 'open' | 'won' | 'lost' | 'otherClosed' | 'unknown';
type Terminal = 'won' | 'lost';
type Decimal = { units: bigint; scale: number };
type LossReason = 'price_or_budget' | 'competitor' | 'no_response' | 'timing' | 'product_fit' | 'minimum_quantity' | 'no_longer_needed' | 'other_recorded' | 'not_recorded';
type Outcome = { kind: Terminal; leadId: string; at: number; actorId: string | null; reason: LossReason };
type AgeBucket = 'under7Days' | 'days7to29' | 'days30to59' | 'days60Plus';

function id(value?: string | null): string | null {
  return typeof value === 'string' ? value.trim() || null : null;
}
function instant(value?: string | null) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? Date.parse(value) : Number.NaN;
}
function stageKind(stage: PackagingPipelineStage | null | undefined): StageKind {
  if (!stage || (stage.is_won && stage.is_lost)) return 'unknown';
  if (stage.is_won) return 'won';
  if (stage.is_lost) return 'lost';
  return stage.is_closed ? 'otherClosed' : 'open';
}

function getStages(input: PackagingPipelineInput) {
  const map = new Map<string, PackagingPipelineStage | null>();
  for (const stage of input.stages ?? []) {
    if (!id(stage.id) || !id(stage.pipeline_id) || (stage.organization_id && stage.organization_id !== input.organizationId)) continue;
    const old = map.get(stage.id);
    if (old === null) continue;
    if (old && (old.pipeline_id !== stage.pipeline_id || old.name !== stage.name || stageKind(old) !== stageKind(stage))) {
      map.set(stage.id, null);
    } else {
      map.set(stage.id, stage);
    }
  }
  return map;
}

function currentLeads(input: PackagingPipelineInput, asOf: number) {
  const map = new Map<string, { rank: number; lead: PackagingPipelineLead | null; fingerprint: string }>();
  let invalid = 0;
  for (const lead of input.leads ?? []) {
    if (lead.organization_id !== input.organizationId) continue;
    const created = instant(lead.created_at);
    if (!id(lead.id) || !Number.isFinite(created)) { invalid++; continue; }
    if (created > asOf) continue;
    const updated = instant(lead.updated_at);
    // Current rows supplied by the adapter cannot support snapshots before their last change.
    if (Number.isFinite(updated) && updated > asOf) { invalid++; continue; }
    const rank = Number.isFinite(updated) ? updated : created;
    const fingerprint = JSON.stringify([lead.pipeline_id, lead.stage_id, created, lead.owner_user_id ?? null,
      lead.coordinator_user_id ?? null, lead.deal_value ?? null, lead.deal_currency ?? null, lead.lead_origin ?? null]);
    const old = map.get(lead.id);
    if (!old || rank > old.rank) map.set(lead.id, { rank, lead, fingerprint });
    else if (rank === old.rank && old.fingerprint !== fingerprint) map.set(lead.id, { rank, lead: null, fingerprint });
  }
  const scoped = [...map.values()];
  return { leads: scoped.flatMap(row => row.lead ? [row.lead] : []), invalid, conflicts: scoped.filter(row => row.lead === null).length };
}

const listedCurrencies = typeof Intl.supportedValuesOf === 'function' ? new Set(Intl.supportedValuesOf('currency')) : null;
function currency(value?: string | null) {
  const code = id(value)?.toUpperCase();
  if (!code || !/^[A-Z]{3}$/.test(code) || (listedCurrencies && !listedCurrencies.has(code))) return null;
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().currency === code ? code : null;
  } catch {
    return null;
  }
}
function decimal(value?: number | string | null): Decimal | null {
  if (value === null || value === undefined || (typeof value === 'number' && !Number.isFinite(value))) return null;
  const match = /^([0-9]{1,30})(?:\.([0-9]{1,12}))?$/.exec(String(value).trim());
  if (!match) return null;
  return { units: BigInt(match[1] + (match[2] ?? '')), scale: match[2]?.length ?? 0 };
}
function addAmount(a: Decimal, b: Decimal): Decimal {
  const scale = Math.max(a.scale, b.scale);
  return { units: a.units * BigInt(10) ** BigInt(scale - a.scale) + b.units * BigInt(10) ** BigInt(scale - b.scale), scale };
}
function renderAmount({ units, scale }: Decimal): string {
  if (!scale) return units.toString();
  const padded = units.toString().padStart(scale + 1, '0');
  const decimals = padded.slice(-scale).replace(/0+$/, '');
  return padded.slice(0, -scale) + (decimals ? '.' + decimals : '');
}

function reason(note?: string | null): LossReason {
  const written = /^\s*Lost reason:\s*([^\r\n]+)/i.exec(note ?? '')?.[1]?.toLowerCase().trim().replace(/[^a-z0-9 ]+/g, '').replace(/ +/g, ' ');
  if (!written) return 'not_recorded';
  const buckets: Array<[LossReason, string[]]> = [
    ['price_or_budget', ['price', 'too expensive', 'budget', 'price too high', 'over budget']],
    ['competitor', ['competitor', 'chose competitor', 'selected another supplier']],
    ['no_response', ['no response', 'unresponsive', 'no reply']],
    ['timing', ['timing', 'timeline', 'delivery timeline']],
    ['product_fit', ['product fit', 'specification mismatch', 'not a fit']],
    ['minimum_quantity', ['moq', 'minimum quantity', 'minimum order quantity']],
    ['no_longer_needed', ['no longer needed', 'project cancelled', 'project canceled']],
  ];
  return buckets.find(([, aliases]) => aliases.includes(written))?.[0] ?? 'other_recorded';
}
function countKey<K>(counts: Map<K, number>, key: K) { counts.set(key, (counts.get(key) ?? 0) + 1); }
function actors(counts: Map<string | null, number>) {
  return [...counts].map(([userId, count]) => ({ userId, count })).sort((a, b) => b.count - a.count || (a.userId ?? '').localeCompare(b.userId ?? '', 'en'));
}
function age(days: number): AgeBucket {
  return days < 7 ? 'under7Days' : days < 30 ? 'days7to29' : days < 60 ? 'days30to59' : 'days60Plus';
}

export function summarizePackagingPipeline(input: PackagingPipelineInput) {
  const start = input.period.startUtc === null ? -Infinity : instant(input.period.startUtc);
  const end = instant(input.period.endUtc);
  const asOf = instant(input.asOfUtc);
  if (!id(input.organizationId) || !(start <= end) || !Number.isFinite(end) || !Number.isFinite(asOf)) {
    throw new Error('Invalid pipeline organization, reporting period or observation time.');
  }
  const staged = getStages(input);
  const current = currentLeads(input, asOf);
  const byLeadId = new Map(current.leads.map(lead => [lead.id, lead]));
  const origin = (lead: PackagingPipelineLead): PackagingPipelineOrigin =>
    input.inboundLinkedLeadIds?.has(lead.id) || lead.lead_origin === 'inbound_linked' ? 'inbound_linked' :
      lead.lead_origin === 'direct_created' ? 'direct_created' : 'unknown';
  const inPeriod = (at: number) => at >= start && at < end && at <= asOf;
  // Created cohort is independent of the current stage and of available history.
  const created = current.leads.filter(lead => inPeriod(instant(lead.created_at)));
  const createdByOrigin: Record<PackagingPipelineOrigin, number> = { inbound_linked: 0, direct_created: 0, unknown: 0 };
  for (const lead of created) createdByOrigin[origin(lead)]++;

  const currentState = { open: 0, won: 0, lost: 0, otherClosed: 0, unknown: 0 };
  const openAge: Record<AgeBucket, number> = { under7Days: 0, days7to29: 0, days30to59: 0, days60Plus: 0 };
  const stageCounts = new Map<string, { stageId: string; label: string; sortOrder: number; count: number }>();
  const money = new Map<string, { amount: Decimal; count: number }>();
  const owners = new Map<string | null, number>();
  const coordinators = new Map<string | null, number>();
  let unvaluedOpen = 0;
  for (const lead of current.leads) {
    const stage = lead.stage_id ? staged.get(lead.stage_id) : null;
    const scoped = stage && stage.pipeline_id === lead.pipeline_id ? stage : null;
    const kind = stageKind(scoped);
    currentState[kind]++;
    if (kind !== 'open' || !scoped) continue;
    const bucket = stageCounts.get(scoped.id) ?? {
      stageId: scoped.id, label: id(scoped.name) ?? 'Unnamed stage',
      sortOrder: typeof scoped.sort_order === 'number' && Number.isFinite(scoped.sort_order) ? scoped.sort_order : Infinity, count: 0,
    };
    bucket.count++;
    stageCounts.set(scoped.id, bucket);
    openAge[age(Math.floor((asOf - instant(lead.created_at)) / 86_400_000))]++;
    countKey(owners, id(lead.owner_user_id));
    countKey(coordinators, id(lead.coordinator_user_id));
    const code = currency(lead.deal_currency);
    const amount = decimal(lead.deal_value);
    if (!code || !amount) { unvaluedOpen++; continue; }
    const before = money.get(code);
    money.set(code, { amount: before ? addAmount(before.amount, amount) : amount, count: (before?.count ?? 0) + 1 });
  }

  const history = new Map<string, { row: PackagingPipelineTransition; signature: string } | null>();
  let invalidTransitions = 0;
  let unknownTransitionStages = 0;
  for (const row of input.transitions ?? []) {
    if (row.organization_id !== input.organizationId) continue;
    const at = instant(row.changed_at);
    if (!id(row.id) || !id(row.lead_id) || !Number.isFinite(at)) { invalidTransitions++; continue; }
    if (at >= end || at > asOf) continue;
    const fingerprint = JSON.stringify([row.lead_id, row.from_stage_id, row.to_stage_id, at, id(row.changed_by), reason(row.note)]);
    const prior = history.get(row.id);
    if (prior === null) continue;
    history.set(row.id, prior && prior.signature !== fingerprint ? null : { row, signature: fingerprint });
  }
  const outcomes = new Map<string, Outcome>();
  for (const known of history.values()) {
    if (!known) continue;
    const row = known.row;
    if (!byLeadId.has(row.lead_id)) continue;
    const to = row.to_stage_id ? stageKind(staged.get(row.to_stage_id)) : 'unknown';
    const from = row.from_stage_id ? stageKind(staged.get(row.from_stage_id)) : null;
    if (to === 'unknown' || from === 'unknown') { unknownTransitionStages++; continue; }
    if ((to !== 'won' && to !== 'lost') || to === from) continue;
    const at = instant(row.changed_at);
    if (at < instant(byLeadId.get(row.lead_id)?.created_at)) { invalidTransitions++; continue; }
    const key = JSON.stringify([row.lead_id, at, to]);
    const actorId = id(row.changed_by);
    const lossReason = to === 'lost' ? reason(row.note) : 'not_recorded';
    const previous = outcomes.get(key);
    if (previous) {
      if (previous.actorId !== actorId) previous.actorId = null;
      if (previous.reason !== lossReason) previous.reason = 'not_recorded';
    } else outcomes.set(key, { kind: to, leadId: row.lead_id, at, actorId, reason: lossReason });
  }
  const wins = new Map<string, Outcome>();
  const losses: Outcome[] = [];
  for (const outcome of outcomes.values()) {
    if (outcome.kind === 'won') {
      const old = wins.get(outcome.leadId);
      if (!old || old.at > outcome.at) wins.set(outcome.leadId, outcome);
    } else if (inPeriod(outcome.at)) losses.push(outcome);
  }
  const periodWins = [...wins.values()].filter(outcome => inPeriod(outcome.at));
  const winActors = new Map<string | null, number>();
  const lossActors = new Map<string | null, number>();
  const lossReasons = new Map<LossReason, number>();
  const winOrigins: Record<PackagingPipelineOrigin, number> = { inbound_linked: 0, direct_created: 0, unknown: 0 };
  for (const outcome of periodWins) {
    countKey(winActors, outcome.actorId);
    const lead = byLeadId.get(outcome.leadId);
    if (lead) winOrigins[origin(lead)]++;
  }
  for (const outcome of losses) {
    countKey(lossActors, outcome.actorId);
    countKey(lossReasons, outcome.reason);
  }
  const canShowSnapshot = input.leads !== null && input.stages !== null;
  const canShowOutcomes = canShowSnapshot && input.transitions !== null;
  const createdIds = new Set(created.map(lead => lead.id));
  return {
    snapshot: canShowSnapshot ? {
      asOfUtc: input.asOfUtc,
      total: current.leads.length,
      states: currentState,
      openByStage: [...stageCounts.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'en') || a.stageId.localeCompare(b.stageId, 'en'))
        .map(({ stageId, label, count }) => ({ stageId, label, count })),
      openAgeSinceCreation: openAge,
      openCurrencyTotals: [...money].sort(([a], [b]) => a.localeCompare(b, 'en'))
        .map(([code, value]) => ({ currency: code, amount: renderAmount(value.amount), count: value.count })),
      unvaluedOpen,
      openByCurrentOwner: actors(owners),
      openByCurrentCoordinator: actors(coordinators),
    } : null,
    period: {
      created: input.leads !== null ? created.length : null,
      createdByOrigin: input.leads !== null ? createdByOrigin : null,
      firstWins: canShowOutcomes ? periodWins.length : null,
      firstWinsByOrigin: canShowOutcomes ? winOrigins : null,
      createdAndFirstWon: canShowOutcomes ? periodWins.filter(row => createdIds.has(row.leadId)).length : null,
      lossTransitions: canShowOutcomes ? losses.length : null,
      distinctLostLeads: canShowOutcomes ? new Set(losses.map(row => row.leadId)).size : null,
      winsByRecordedActor: canShowOutcomes ? actors(winActors) : null,
      lossesByRecordedActor: canShowOutcomes ? actors(lossActors) : null,
      lossReasons: canShowOutcomes ? [...lossReasons].map(([category, count]) => ({ category, count }))
        .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category, 'en')) : null,
    },
    diagnostics: {
      invalidLeadRows: current.invalid,
      conflictingLeadRows: current.conflicts,
      invalidTransitions,
      conflictingTransitionIds: [...history.values()].filter(row => row === null).length,
      unknownTransitionStages,
    },
  };
}
