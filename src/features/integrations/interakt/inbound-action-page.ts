import type { InboundActionQueue } from './actionable-queue';

export const ACTIVE_INBOUND_QUEUES = {
  reply_now: 'Reply now',
  waiting: 'Waiting',
  follow_up: 'Follow-up',
  review: 'Review',
} as const satisfies Partial<Record<InboundActionQueue, string>>;

export type ActiveInboundQueue = keyof typeof ACTIVE_INBOUND_QUEUES;

export function activeInboundQueue(value: unknown): ActiveInboundQueue | null {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ACTIVE_INBOUND_QUEUES, value)
    ? value as ActiveInboundQueue : null;
}

export function inboundActionQueueHref(queue: ActiveInboundQueue) {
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
  queue: ActiveInboundQueue,
  filteredCount: unknown,
  queueCount: number | undefined,
  rows: unknown,
  pageSize: number,
  offset: number,
): boolean {
  if (typeof filteredCount !== 'number' || !Number.isSafeInteger(filteredCount) || filteredCount < 0
      || filteredCount !== queueCount || !Array.isArray(rows)) return false;
  const expected = Math.min(pageSize, Math.max(filteredCount - offset, 0));
  return rows.length === expected && rows.every(row => row?.next_action?.queue === queue);
}
