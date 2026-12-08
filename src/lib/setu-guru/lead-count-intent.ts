const PERIODS = {
  'today': ['today', 'Today'],
  'yesterday': ['yesterday', 'Yesterday'],
  'this week': ['this_week', 'Current week'],
  'last week': ['last_week', 'Last week'],
  'this month': ['this_month', 'Current month'],
  'last month': ['last_month', 'Last month'],
  'this quarter': ['this_quarter', 'Current quarter'],
  'last quarter': ['last_quarter', 'Last quarter'],
  'this year': ['this_year', 'Current year'],
  'last year': ['last_year', 'Last year'],
} as const;

export type GuruLeadCountPeriod = typeof PERIODS[keyof typeof PERIODS][0];
type Entity = 'lead' | 'buyer' | 'supplier' | 'opportunity' | 'contact';

export type GuruLeadCountIntent =
  | { kind: 'first-wins'; period: GuruLeadCountPeriod; periodLabel: string }
  | { kind: 'filtered'; entity: Entity; period?: GuruLeadCountPeriod; periodLabel?: string; stage?: 'Won' | 'Lost' };

function normalize(value: string) {
  return value.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Only a small explicit grammar produces a report count. In particular a date plus
 * another qualifier is never silently mapped to a broader total. */
export function classifyFilteredLeadCount(question: string, explicitTerm = ''): GuruLeadCountIntent | null {
  const q = normalize(question).replace(/^(?:please |can you (?:tell me |show me )?|tell me |show me )+/, '').replace(/ please$/, '');
  const forward = q.match(/^(?:(?:what (?:is|s) (?:the |our |my )?)?(?:total(?: number| count)?(?: of)?|count(?: of)?|number of)|how many)\s+(.*?)\b(leads?|opportunity|opportunities|buyers?|suppliers?|contacts?)\b(?:\s+(.*))?$/);
  const reverse = q.match(/^(?:what (?:is|s) (?:the |our |my )?)?(.*?)\b(leads?|opportunity|opportunities|buyers?|suppliers?|contacts?)\s+(?:count|total)\b(?:\s+(.*))?$/);
  const match = forward ?? reverse;
  if (!match) return null;
  const [, rawBefore, rawEntity, rawAfter = ''] = match;
  const before = (rawBefore ?? '').trim().replace(/^(?:my|our|the)(?:\s+|$)/, '');
  // An earlier primary noun (for example "How many orders did this lead
  // place?") belongs to that workflow, not a count of CRM leads.
  if (/\b(?:orders?|quotes?|quotations?|products?|items?|invoices?|shipments?|payments?)\b/.test(before)) return null;
  const entity: Entity = rawEntity.startsWith('opportunit') ? 'opportunity' : rawEntity.replace(/s$/, '') as Entity;
  if (!explicitTerm && /^(?:crm)?$/.test(before)
    && /^(?:are there|do we have|do i have|does (?:this|my|our) (?:organization|org|workspace) have|(?:(?:(?:are there|are|do we have|do i have) )?in (?:this|my|our|the) (?:organization|org|workspace|crm))|in total|overall)?$/.test(rawAfter)) return null;

  const chosen = Object.entries(PERIODS).filter(([label]) => new RegExp('(?:^| )' + label + '(?: |$)').test(q));
  const [date, periodInfo] = chosen.length === 1 ? chosen[0] : ['', undefined];
  const [period, periodLabel] = periodInfo ?? [];
  const qualifiers = (before + ' ' + rawAfter).trim();
  const stage = /\bwon\b|\b(?:did|do|have) (?:i|we) win\b/.test(qualifiers) ? 'Won'
    : /\blost\b/.test(qualifiers) ? 'Lost' : undefined;
  if (!explicitTerm && period && (entity === 'lead' || entity === 'opportunity') && rawAfter.endsWith(date)) {
    const tail = rawAfter.slice(0, -date.length).trim().replace(/ (?:in|during)$/, '');
    const crmOnly = /^(?:crm)?$/.test(before);
    const beforeWin = /^(?:crm )?(?:closed )?won$/.test(before) && /^(?:are there|did we have)?$/.test(tail);
    const afterWin = crmOnly && /^(?:(?:are|were|became|have been|we|we have|did we|have we) )?(?:closed )?(?:won|win)$/.test(tail);
    if (beforeWin || afterWin) return { kind: 'first-wins', period, periodLabel: periodLabel! };
  }
  return { kind: 'filtered', entity, period, periodLabel, stage };
}

export function guruLeadCountAnswer(
  intent: GuruLeadCountIntent,
  result?: { count: number; reportingTimeZone: string } | null,
) {
  const action = intent.kind === 'first-wins' ? 'Open first-win report' : 'Open matching filters';
  const noCount = { confidence: 'low', mode: 'lead_count', rows: [], actions: [action] };
  if (intent.kind === 'first-wins') {
    const actionHref = '/reports?biPeriod=' + intent.period + '&biCompare=none&biSection=evidence&biEvidence=leads&biMetric=salesWon#source-records';
    if (result && Number.isSafeInteger(result.count) && result.count >= 0) {
      const noun = result.count === 1 ? 'sales win' : 'sales wins';
      return {
        ...noCount, confidence: 'high', actionHref, metrics: { count: result.count },
        answer: `${result.count.toLocaleString('en-US')} first recorded ${noun} · ${intent.periodLabel} (${result.reportingTimeZone}). This counts each CRM lead once, in the period it first moved to Won.`,
      };
    }
    return {
      ...noCount, actionHref,
      answer: `I couldn't verify the first recorded sales wins for ${intent.periodLabel.toLowerCase()}. Open Reports with that period and review First recorded sales wins. That counts the first move to Won, not all leads currently in that stage.`,
    };
  }
  const { period, periodLabel, stage, entity } = intent;
  const actionHref = period ? '/reports?biPeriod=' + period + '&biCompare=none&biSection=pipeline#report-detail'
    : entity === 'buyer' ? '/leads?mode=buyers' : entity === 'supplier' ? '/leads?mode=suppliers' : '/leads';
  const guidance = period
    ? `Open Reports with the ${periodLabel} period. Check the matching recorded outcome and apply your remaining filters, where supported.`
    : `Open Leads and apply ${stage ? 'the ' + stage + ' stage and ' : ''}the filters you asked for.`;
  return { ...noCount, actionHref, answer: `I couldn't verify a count with all those filters. ${guidance}` };
}
