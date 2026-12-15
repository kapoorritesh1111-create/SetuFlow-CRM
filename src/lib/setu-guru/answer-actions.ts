const destinations = {
  quickQuote: { href: '/quick-quote', label: 'Open Quick Quote' },
  inbound: { href: '/leads/inbound', label: 'Open Inbound' },
  leads: { href: '/leads', label: 'Open CRM Leads' },
  newLead: { href: '/leads?quickLead=1', label: 'Open Quick Add Lead' },
  meetings: { href: '/leads/meetings', label: 'Open Meetings' },
  meetingsToday: { href: '/leads/meetings?view=today', label: 'Open Today’s Meetings' },
  meetingsAwaiting: { href: '/leads/meetings?view=awaiting', label: 'Open Awaiting Outcome' },
  quotes: { href: '/quotes', label: 'Open Quotes' },
  approvals: { href: '/approval-send', label: 'Open Approval & Send' },
  orders: { href: '/orders', label: 'Open Orders' },
  dispatch: { href: '/dispatch-board', label: 'Open Dispatch Board' },
  design: { href: '/design-queue', label: 'Open Design Queue' },
  owner: { href: '/dashboard#owner-review', label: 'Open Owner Review' },
  mobileOwner: { href: '/mobile/owner#owner-review', label: 'Open Owner Review' },
  reports: { href: '/reports', label: 'Open Reports' },
  analytics: { href: '/analytics', label: 'Open Analytics' },
} as const;

export type GuruAnswerActionId = keyof typeof destinations;

export function readGuruAnswerActionIds(value: unknown) {
  if (!Array.isArray(value)) return [];
  const ids = value.filter((id): id is GuruAnswerActionId => typeof id === 'string' && Object.hasOwn(destinations, id));
  return [...new Set(ids)].slice(0, 2);
}

export function guruAnswerActions(value: unknown, mobile = false) {
  return readGuruAnswerActionIds(value).map(id => destinations[id === 'owner' && mobile ? 'mobileOwner' : id]);
}

// Reviewed prose cannot supply URLs. Recognize only explicit navigation to a
// known screen, not passing mentions, links, or a record name.
export function inferGuruAnswerActions(answer: string): GuruAnswerActionId[] {
  const explicit = /(?:^|[.!?]\s+|\n+|,\s+then\s+)(?:please\s+)?(?:open|visit|go to|head to|start in|start with|use|check)\s+(?:the\s+)?(quick quote|dispatch board|design queue|owner review|owner dashboard|approval (?:and|&) send|reports|analytics|inbound(?: work center)?|(?:crm )?leads|quotes|orders)\b/gi;
  const ids: Record<string, GuruAnswerActionId> = {
    'quick quote':'quickQuote','dispatch board':'dispatch','design queue':'design','owner review':'owner','owner dashboard':'owner',
    'approval and send':'approvals','approval & send':'approvals',reports:'reports',analytics:'analytics',
    inbound:'inbound','inbound work center':'inbound',leads:'leads','crm leads':'leads',quotes:'quotes',orders:'orders',
  };
  return [...new Set(Array.from(answer.matchAll(explicit), match => ids[match[1].toLowerCase()]))].slice(0, 2);
}

// Older endpoints include retrieval narration alongside the answer. Keep the
// facts and operational cautions; do not print the retrieval trace in chat.
export function formatGuruAnswerText(answer: string): string {
  return answer.split(/\n\n+/)
    .filter(part => !/^(?:evidence checked:|data sources to check before acting:|policy reminder:|i checked (?:the setu guru (?:help registry|brain layer)|repo-backed setu guru sources|live workflow state)\b|here.s the best guidance for\b)/i.test(part.trim()))
    .join('\n\n').trim() || answer;
}

export function guruLegacyActionIds(actions: unknown): GuruAnswerActionId[] {
  if (!Array.isArray(actions)) return [];
  const labels = actions.filter((action): action is string => typeof action === 'string').map(action => action.trim().toLowerCase());
  return readGuruAnswerActionIds(Object.entries(destinations)
    .filter(([,value]) => labels.includes(value.label.toLowerCase()) || (value.href === '/leads' && labels.includes('open leads')))
    .map(([id]) => id));
}
