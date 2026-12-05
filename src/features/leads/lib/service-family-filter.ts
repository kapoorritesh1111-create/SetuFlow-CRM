export type LeadFamilyChoice = { id: string; name: string; slug: string };
export type LeadFamilyFilter = {
  choices: Array<{ id: string; name: string }>;
  links: Array<{ lead_id: string; product_id: string }>;
};
type Requirement = {
  lead_id: string;
  family_id?: string | null;
  interest_type?: string | null;
  pouch_type?: string | null;
  packaging_type?: string | null;
};
type Quote = { id: string; lead_id: string | null; current_version_id?: string | null };
type FamilyLine = { family_id?: string | null; line_type?: string | null; charge_kind?: string | null; source?: string | null };
type QuoteLine = FamilyLine & { quote_id: string };
type VersionLine = FamilyLine & { quote_version_id: string };

const normalize = (value?: string | null) => typeof value === 'string' ? value.toLowerCase().replace(/[^a-z0-9]+/g, '') : '';
const aliases: Record<string, string[]> = {
  'standup-pouches': ['stand up', 'stand up pouch', 'standup pouches'],
  'flat-bottom-pouches': ['flat bottom', 'flat bottom pouch'],
  'center-seal-pouches': ['center seal', 'centre seal', 'center seal pouch', 'centre seal pouch', 'center seal rolls', 'centre seal rolls'],
  'three-side-seal-pouches': ['three side seal', '3 side seal', '3 side seal pouch', '3 side seal roll', 'three side seal pouch', 'three side seal roll'],
  'labels': ['label'],
  'shrink-sleeves': ['shrink sleeve'],
  'courier-bags': ['courier bag'],
  'spout-pouches': ['spout pouch', 'spout'],
};
const isCharge = (line: FamilyLine) => ['charge', 'fee', 'discount', 'service_fee'].includes(String(line.line_type ?? '').toLowerCase()) ||
  line.charge_kind === 'service_fee' || line.source === 'packaging_pricing_v4_charge';

/** Catalog membership, not size/variant identity, defines the Leads product filter. */
export function buildLeadServiceFamilyFilter(input: {
  allowedLeadIds: readonly string[];
  families: readonly LeadFamilyChoice[];
  requirements: readonly Requirement[];
  quotes: readonly Quote[];
  quoteLines: readonly QuoteLine[];
  versionLines: readonly VersionLine[];
}): LeadFamilyFilter {
  const allowed = new Set(input.allowedLeadIds);
  const families = new Map(input.families.map(f => [f.id, f]));
  const names = new Map<string, Set<string>>();
  for (const f of input.families) {
    for (const key of [f.name, f.slug, ...(aliases[f.slug] ?? [])].map(normalize).filter(Boolean)) {
      const ids = names.get(key) ?? new Set<string>();
      ids.add(f.id);
      names.set(key, ids);
    }
  }
  const links: LeadFamilyFilter['links'] = [];
  const seen = new Set<string>();
  const add = (leadId?: string | null, familyId?: string | null) => {
    if (!leadId || !familyId || !allowed.has(leadId) || !families.has(familyId)) return;
    const key = leadId + ':' + familyId;
    if (!seen.has(key)) {
      seen.add(key);
      links.push({ lead_id: leadId, product_id: 'family:' + familyId });
    }
  };
  for (const row of input.requirements) {
    if (!['manual_requirement','captured_requirement'].includes(row.interest_type ?? '')) continue;
    if (row.family_id) {
      add(row.lead_id, row.family_id);
      continue;
    }
    if (row.interest_type !== 'captured_requirement') continue;
    const matches = new Set([
      ...(names.get(normalize(row.pouch_type)) ?? []),
      ...(names.get(normalize(row.packaging_type)) ?? []),
    ]);
    if (matches.size === 1) add(row.lead_id, [...matches][0]);
  }
  const quoteParents = new Map(input.quotes.map(q => [q.id, q]));
  const versionParents = new Map(input.quotes.flatMap(q => q.current_version_id ? [[q.current_version_id, q] as const] : []));
  for (const line of input.quoteLines) {
    const q = quoteParents.get(line.quote_id);
    // A frozen current version takes precedence over mutable draft quote lines.
    if (q && !q.current_version_id && !isCharge(line)) add(q.lead_id, line.family_id);
  }
  for (const line of input.versionLines) {
    if (!isCharge(line)) add(versionParents.get(line.quote_version_id)?.lead_id, line.family_id);
  }
  return { choices: input.families.map(f => ({ id: 'family:' + f.id, name: f.name })), links };
}
