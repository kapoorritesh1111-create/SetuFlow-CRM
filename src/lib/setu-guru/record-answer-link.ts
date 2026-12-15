export type GuruRecordAnswerLink = { href: string; label: string };
const id = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
const lead = new RegExp(`^/leads/${id}$`, 'i');
const leadTasks = new RegExp(`^/leads/${id}#tasks$`, 'i');
const inboundReview = new RegExp(String.raw`^/leads/inbound\?review=${id}$`, 'i');
const quote = new RegExp(String.raw`^/quotes\?quoteId=${id}$`, 'i');

const issued = new RegExp(String.raw`^/api/quotes/${id}/pdf\?issuance=${id}$`, 'i');

export function guruRecordAnswerLink(href: unknown, label?: unknown): GuruRecordAnswerLink | undefined {
  if (typeof href !== 'string') return undefined;
  if (href === '/leads/meetings') return { href, label: 'Open Meetings' };
  if (inboundReview.test(href)) return { href, label: 'Open Inbound inquiry' };
  if (leadTasks.test(href)) return { href, label: 'Open lead meetings' };
  if (lead.test(href)) return { href, label: typeof label === 'string' && /^Match [1-3]: [^\x00-\x1f]{1,110}$/.test(label) ? label : 'Open lead' };
  if (issued.test(href)) return { href, label: typeof label === 'string' && /^Open (?:Q-\d{1,12} )?sent PDF(?: · v\d{1,6})?$/.test(label) ? label : 'Open sent PDF' };
  if (quote.test(href)) return { href, label: typeof label === 'string' && /^Open Q-[0-9]{1,12}(?: · v[0-9]{1,6})?$/.test(label) ? label : 'Open quote' };
  return undefined;
}

export function guruRecordAnswerLinks(links: unknown, single: unknown, label?: unknown) {
  const candidates = Array.isArray(links) ? links.slice(0, 5) : [];
  const safe = candidates.flatMap(row => {
    const next = row && typeof row === 'object' ? guruRecordAnswerLink(row.href, row.label) : undefined;
    return next ? [next] : [];
  });
  const main = guruRecordAnswerLink(single, label);
  if (main && !safe.some(link => link.href === main.href)) safe.unshift(main);
  return [...new Map(safe.map(link => [link.href, link])).values()].slice(0, 5);
}
