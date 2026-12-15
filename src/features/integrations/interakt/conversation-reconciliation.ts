/** Provider reply references are not independent sent messages. Resolve by exact identity, never by text or time. */
export const INTERAKT_CONTEXT_GAP = 'interakt_manual_outbound_gap';
const GAP_PREFIX = 'interakt-context-gap:';
const clean = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

export function readInteraktReplyReference(payload: unknown) {
  const reference = object(object(payload).message_context);
  return { id: clean(reference.id), from: clean(reference.from) };
}

export function interaktReferenceIsFromCustomer(from: unknown, customerPhone: unknown) {
  const phone = (value: unknown) => {
    const text = clean(value);
    if (!/^[+0-9 ()-]+$/.test(text)) return '';
    const digits = text.replace(/[^0-9]/g, '');
    return digits.length >= 10 && digits.length <= 15 ? digits : '';
  };
  const sender = phone(from);
  return Boolean(sender && sender === phone(customerPhone));
}

type ConversationEvidence = {
  id: string;
  intake_id?: string | null;
  provider?: string | null;
  external_message_id?: string | null;
  event_type?: string | null;
  direction?: string | null;
  message_payload?: unknown;
  message_text?: string | null;
  media_url?: string | null;
};

export function reconcileInteraktConversation<T extends ConversationEvidence>(rows: readonly T[], customerPhones: ReadonlyMap<string, string>) {
  const proven = new Set<string>();
  const visible: T[] = [];
  const seen = new Set<string>();
  const unresolved = new Map<string, boolean>();
  const scopedId = (row: T, id: string) => JSON.stringify([row.intake_id, id]);
  for (const row of rows) {
    if (row.event_type === INTERAKT_CONTEXT_GAP) continue;
    const external = clean(row.external_message_id);
    const identity = external && row.intake_id && row.provider
      ? JSON.stringify([row.intake_id, row.provider, external])
      : JSON.stringify([row.intake_id, row.id]);
    if (!seen.has(identity)) {
      visible.push(row);
      seen.add(identity);
    }
    if (row.provider !== 'interakt' || !row.intake_id || !external || (!clean(row.message_text) && !clean(row.media_url))) continue;
    proven.add(scopedId(row, external));
    if (row.event_type === 'workflow_prompt' && external.startsWith('workflow-question:')) {
      proven.add(scopedId(row, external.slice('workflow-question:'.length)));
    }
  }
  for (const row of rows) {
    if (row.provider !== 'interakt' || !row.intake_id) continue;
    const reference = row.event_type === INTERAKT_CONTEXT_GAP
      ? { id: clean(object(row.message_payload).context_id) || (clean(row.external_message_id).startsWith(GAP_PREFIX) ? clean(row.external_message_id).slice(GAP_PREFIX.length) : ''), from: '' }
      : row.event_type === 'message_received' && row.direction === 'inbound' ? readInteraktReplyReference(row.message_payload) : { id: '', from: '' };
    if (!reference.id || reference.id === row.external_message_id) continue;
    const key = scopedId(row, reference.id);
    if (proven.has(key)) continue;
    const customer = interaktReferenceIsFromCustomer(reference.from, customerPhones.get(row.intake_id));
    unresolved.set(key, customer || Boolean(unresolved.get(key)));
  }

  return {
    messages: visible,
    unresolvedQuotes: unresolved.size,
    customerQuotes: [...unresolved.values()].filter(Boolean).length,
  };
}

export function describeUnavailableInteraktQuotes(total: number, fromCustomer: number) {
  if (!total) return '';
  const subject = total === 1 ? '1 quoted message is' : `${total} quoted messages are`;
  const provenance = fromCustomer === 0 ? '' : fromCustomer === total ? ' The sender matches the customer’s number.'
    : ` ${fromCustomer} match the customer’s number.`;
  return `${subject} missing from the imported history. Interakt provided the references, not the original content.${provenance}`;
}
