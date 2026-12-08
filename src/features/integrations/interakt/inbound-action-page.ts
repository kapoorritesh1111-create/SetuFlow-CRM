import type { InboundActionQueue } from './actionable-queue';

export const ACTIVE_INBOUND_QUEUES = {
  reply_now: 'Reply now',
  waiting: 'Waiting',
  follow_up: 'Follow-up',
  review: 'Review',
} as const satisfies Partial<Record<InboundActionQueue, string>>;

export const INBOX_FACETS = { reconnect: 'Reconnect', follow_up_work: 'Follow-ups' } as const;
export type InboundInboxFacet = keyof typeof INBOX_FACETS;
export type ActiveInboundQueue = keyof typeof ACTIVE_INBOUND_QUEUES;
export type InboundQueueFilter = ActiveInboundQueue | InboundInboxFacet;

export function matchesInboundActionQueue(queue: InboundQueueFilter, action: { queue?: string; reason?: string } | null | undefined) {
  if (!action) return false;
  if (queue === 'reconnect') return action.queue === 'follow_up' && action.reason === 'customer_waiting_closed_window';
  if (queue === 'follow_up_work') return action.queue === 'follow_up' && typeof action.reason === 'string' && action.reason !== 'customer_waiting_closed_window';
  return action.queue === queue;
}

export function activeInboundQueue(value: unknown): InboundQueueFilter | null {
  return typeof value === 'string' && (Object.prototype.hasOwnProperty.call(ACTIVE_INBOUND_QUEUES, value) || Object.prototype.hasOwnProperty.call(INBOX_FACETS, value))
    ? value as InboundQueueFilter : null;
}

export function inboundActionQueueHref(queue: InboundQueueFilter) {
  return '/leads/inbound?queue=' + queue;
}


export class InboundActionQueueUnavailableError extends Error {
  constructor(cause?: unknown) {
    super('The selected action queue is temporarily unavailable.', { cause });
    this.name = 'InboundActionQueueUnavailableError';
  }
}

/** A genuine empty page and missing/incomplete queue data are distinct. */
export function hasCompleteInboundQueuePage(
  queue: InboundQueueFilter,
  filteredCount: unknown,
  queueCount: number | undefined,
  rows: unknown,
  pageSize: number,
  offset: number,
): boolean {
  if (typeof filteredCount !== 'number' || !Number.isSafeInteger(filteredCount) || filteredCount < 0
      || filteredCount !== queueCount || !Array.isArray(rows)) return false;
  const expected = Math.min(pageSize, Math.max(filteredCount - offset, 0));
  return rows.length === expected && rows.every(row => matchesInboundActionQueue(queue, row?.next_action));
}
