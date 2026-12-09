export type GuruRecordFaqKind = 'lead_phone' | 'lead_id' | 'lead_number' | 'sent_quote_total' | 'next_meeting';
export type GuruRecordFaqIntent = {
  kind: GuruRecordFaqKind;
  target: { kind: 'phone' | 'name' | 'id'; value: string } | null;
  meetingSubject?: 'contact' | 'assignee';
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isGuruRecordId = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);

function readTarget(value: string): GuruRecordFaqIntent['target'] {
  const cleaned = value.trim()
    .replace(/^(?:a|the)\s+(?=(?:lead|customer|client)\s+(?:named|called|with\b|by\b))/i, '')
    .replace(/^(?:lead|customer|client)(?:\s+(?:named|called|with(?: the)? (?:phone(?: number)?|name)|by (?:name|phone(?: number)?)))?\s+/i, '')
    .replace(/^(?:by\s+)?(?:name|phone(?: number)?|mobile(?: number)?|number|ID)\s*[:#-]?\s+(?=\S)/i, '')
    .replace(/^["“']|["”']$/g, '').trim();
  if (uuid.test(cleaned)) return { kind: 'id', value: cleaned.toLowerCase() };
  if (/^\+?[0-9(][\d().\s-]*\d$/.test(cleaned)) {
    const digits = cleaned.replace(/\D/g, '');
    if (digits.length >= 10 && digits.length <= 15) return { kind: 'phone', value: cleaned.startsWith('+') ? '+' + digits : digits };
    return null;
  }
  if (/^(?:(?:a|the|my|this|that)\s+)?(?:lead|customer|client)(?:\s+(?:by\s+)?(?:name|phone(?: number)?))?$|^(?:(?:by\s+)?(?:name|phone(?: number)?)|my|the|any|all|latest|last|today|yesterday|this week|the lead name)$/i.test(cleaned)) return null;
  // Literal bounded text; no wildcard/filter syntax or arbitrary free-form lookup tokens.
  if (cleaned.length < 2 || cleaned.length > 90 || !/^[-\p{L}\p{N} .&'’]+$/u.test(cleaned) || !/\p{L}/u.test(cleaned)) return null;
  return { kind: 'name', value: cleaned.replace(/\s+/g, ' ') };
}

function readNextMeetingIntent(question: string): GuruRecordFaqIntent | null {
  if (!/^(?:when|what|show|find|tell|check|can|could)\b/i.test(question)
      || !/\b(?:next|upcoming)\b/i.test(question)
      || !/\bmeeting\b/i.test(question)
      || /\b(?:book|schedule a|create|cancel|reschedule|edit|move|delete)\b/i.test(question)) return null;
  const tail = /\bmeeting\s+(for|with|assigned to|owned by)\s+(.+)$/i.exec(question);
  const possessive = /^(?:when is|when['’]s|what time is|what date is|show(?: me)?|find)\s+(.+?)['’]s\s+(?:next|upcoming)\s+(?:(?:customer|sales)\s+)?meeting$/i.exec(question);
  const calendar = /\bmeeting\s+on\s+(.+?)['’]s\s+(?:schedule|calendar)$/i.exec(question);
  let raw = (tail?.[2] ?? possessive?.[1] ?? calendar?.[1] ?? '').trim().replace(/\.$/, '');
  if (!raw || /^(?:me|us|them|him|her|my team|the team|everyone|this (?:lead|customer)|any customer)$/i.test(raw)) return null;
  let meetingSubject: GuruRecordFaqIntent['meetingSubject'];
  if (calendar || /^(?:assigned to|owned by)$/i.test(tail?.[1] ?? '') || /^(?:(?:the|our)\s+)?(?:sales(?:person| rep)|team member|staff member|assignee)\s+/i.test(raw)) {
    meetingSubject = 'assignee';
    raw = raw.replace(/^(?:(?:the|our)\s+)?(?:sales(?:person| rep)|team member|staff member|assignee)\s+/i, '');
  } else if (/^(?:(?:the|a)\s+)?(?:CRM contact|contact|lead|customer|client)\s+/i.test(raw)) {
    meetingSubject = 'contact';
    raw = raw.replace(/^(?:(?:the|a)\s+)?(?:CRM contact|contact)\s+(?:(?:named|called)\s+)?/i, '');
  }
  return { kind: 'next_meeting', target: readTarget(raw), ...(meetingSubject ? { meetingSubject } : {}) };
}

export function readGuruRecordFaqIntent(question: string): GuruRecordFaqIntent | null {
  const q = question.trim().replace(/[?!]+$/, '').trim();
  if (q.length < 8 || q.length > 250 || q.startsWith('@')) return null;
  // The aggregate/count handler owns metrics. Do not reinterpret them as a lookup.
  if (/^(?:how many|count)\b/i.test(q) || /\b(?:all leads|every lead|across leads|all quotes|combined value|total of all)\b/i.test(q)) return null;
  const meeting = readNextMeetingIntent(q);
  if (meeting) return meeting;
  const total = /\b(?:how much|value|amount|total|price|worth)\b/i.test(q);
  const quote = /\bquot(?:e[ds]?|ation(?:s)?)\b/i.test(q);
  if (total && quote && /\b(?:sent|send|shared|went out)\b/i.test(q) && /^(?:what|how much|show|find|tell|can|could|confirm|check)\b/i.test(q)) {
    const match = /\b(?:sent|send|shared|went out)\s+(?:to|for)\s+(.+)$/i.exec(q)
      ?? /\b(?:for|to)\s+(.+?)\s+(?:that was\s+)?(?:sent|shared)$/i.exec(q);
    if (match) return { kind: 'sent_quote_total', target: readTarget(match[1]) };
    const nameOrPhone = /(?:\b(?:lead|customer|client)\s+(?:named|called|with\s+(?:phone(?: number)?|name))\s+)(.+)$/i.exec(q);
    if (nameOrPhone) return { kind: 'sent_quote_total', target: readTarget(nameOrPhone[1]) };
    return null;
  }
  if (quote || !/^(?:what|where|show|find|tell|can|could|give|look up|get)\b/i.test(q)) return null;
  const keyword = /\b(phone(?:\s+number)?|mobile(?:\s+number)?|contact\s+number|telephone(?:\s+number)?|lead\s+(?:id|reference|number)|crm\s+id|number)\b/i.exec(q);
  if (!keyword) return null;
  const kind = /^(?:lead|crm)/i.test(keyword[1]) ? 'lead_id'
    : /^number$/i.test(keyword[1]) ? 'lead_number' : 'lead_phone';
  const after = q.slice(keyword.index + keyword[0].length).trim();
  const prior = q.slice(0, keyword.index).trim();
  const capture = /^(?:(?:is\s+)?(?:for|of|on|for lead|for customer|by name)\s+|[:#]\s*)(.*)$/i.exec(after)?.[1]
    ?? /(?:^|\s)(?:for|of)\s+([^:]+)$/i.exec(prior)?.[1]
    ?? /^(?:what(?:'s|’s| is)|show(?: me)?|find|get)\s+(.+?)(?:'s|’s)$/i.exec(prior)?.[1]
    ?? /^(?:what(?:'s|’s| is)|show(?: me)?|find|get)\s+(?!(?:the|a|my|their|his|her|lead|crm|contact)\b)([\p{L}][\p{L} .&'’-]{1,90})$/iu.exec(prior)?.[1]
    ?? '';
  if (!capture && !/\b(?:lead|customer|client)\b/i.test(q)) return null;
  // "How would I edit a phone number?" is product guidance, not a CRM lookup.
  if (/\b(?:change|edit|enter|update|format|delete|add|replace)\b/i.test(q)) return null;
  return { kind, target: readTarget(capture) };
}
