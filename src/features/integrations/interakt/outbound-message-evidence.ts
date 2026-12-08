type OutboundStatus = 'sent' | 'failed' | 'delivered' | 'read';
type OutboundRow = Record<string, unknown> & {
  organization_id: string;
  provider: 'interakt';
  external_message_id: string;
  intake_id: string;
  direction: 'outbound';
  event_type: string;
  status: OutboundStatus;
  updated_at: string;
};

type ExistingMessage = Record<string, unknown> & { id: string; intake_id: string; direction: string; updated_at: string | null };
const receiptRank: Record<OutboundStatus, number> = { sent: 1, failed: 2, delivered: 3, read: 4 };
const fields = ['actor_name', 'message_type', 'message_text', 'message_payload', 'media_url', 'callback_data'] as const;
const firstNonEmpty = (value: unknown, fallback: unknown) => value != null && (typeof value !== 'string' || value.trim()) ? value : fallback ?? null;

const timestamp = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
const firstTimestamp = (a: unknown, b: unknown) => {
  const x = timestamp(a), y = timestamp(b);
  const first = x === null ? y : y === null ? x : Math.min(x,y);
  return first === null ? null : new Date(first).toISOString();
};

export function mergeInteraktOutboundEvidence(prior: ExistingMessage, event: OutboundRow, fromApplication: boolean) {
  const statusBefore = String(prior.status ?? '').toLowerCase() as OutboundStatus;
  const strongerReceipt = (receiptRank[event.status] ?? 0) > (receiptRank[statusBefore] ?? 0);
  const status = strongerReceipt ? event.status : prior.status;
  // A transport receipt cannot replace the recorded text, author, signature,
  // primary send timestamp, or callback evidence from the shared conversation.
  const revision = Math.max(timestamp(event.updated_at) ?? Date.now(), (timestamp(prior.updated_at) ?? 0) + 1);
  const merged: Record<string, unknown> = {
    event_type: fromApplication ? event.event_type : prior.event_type,
    actor_type: fromApplication ? event.actor_type : prior.actor_type,
    status,
    // If the provider's delivery/read arrived before the app persisted the send,
    // the application restores the canonical local send stamp. A later receipt
    // must never replace it with a callback time.
    sent_at: fromApplication && prior.event_type !== 'message_api_send_requested'
      ? firstNonEmpty(event.sent_at, prior.sent_at) : firstNonEmpty(prior.sent_at, event.sent_at),
    delivered_at: firstTimestamp(prior.delivered_at, event.delivered_at),
    read_at: firstTimestamp(prior.read_at, event.read_at),
    failed_at: firstTimestamp(prior.failed_at, event.failed_at),
    updated_at: new Date(revision).toISOString(),
  };
  for (const field of fields) merged[field] = fromApplication
    ? firstNonEmpty(event[field], prior[field])
    : firstNonEmpty(prior[field], event[field]);
  return merged;
}

/** Both the send action and signed provider receipt use the same idempotent record. */
export async function saveInteraktOutboundEvidence(db: any, row: OutboundRow, fromApplication: boolean) {
  const scope = (query: any) => query.eq('organization_id', row.organization_id)
    .eq('provider', row.provider).eq('external_message_id', row.external_message_id);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const { data, error } = await scope(db.from('lead_intake_messages').select(
      'id,intake_id,direction,event_type,status,actor_type,actor_name,message_type,message_text,message_payload,media_url,callback_data,sent_at,delivered_at,read_at,failed_at,updated_at',
    )).maybeSingle();
    if (error) throw new Error('Unable to load the existing outbound message.');
    const existing = data as ExistingMessage | null;
    if (!existing) {
      const inserted = await db.from('lead_intake_messages').upsert(row, {
        onConflict: 'organization_id,provider,external_message_id', ignoreDuplicates: true,
      }).select('id').maybeSingle();
      if (inserted.error) throw new Error('Unable to record the outbound message.');
      if (inserted.data?.id) return;
      continue;
    }
    if (existing.direction !== 'outbound' || existing.intake_id !== row.intake_id) {
      throw new Error('The provider message does not match this outbound conversation.');
    }
    const patch = mergeInteraktOutboundEvidence(existing, row, fromApplication);
    // Compare-and-set the exact observed revision. Webhook retries and late
    // callbacks must not undo the app's send or another callback in flight.
    let update = scope(db.from('lead_intake_messages').update(patch))
      .eq('id', existing.id).eq('intake_id', row.intake_id).eq('direction', 'outbound');
    update = existing.updated_at === null ? update.is('updated_at', null) : update.eq('updated_at', existing.updated_at);
    const saved = await update.select('id').maybeSingle();
    if (saved.error) throw new Error('Unable to update outbound delivery evidence.');
    if (saved.data?.id) return;
  }
  throw new Error('The same outbound evidence changed concurrently. Check the conversation before retrying.');
}
