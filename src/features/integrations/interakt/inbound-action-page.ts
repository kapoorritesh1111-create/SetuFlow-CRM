import type { InboundActionQueue, InboundActionResult } from './actionable-queue';

export const ACTIVE_INBOUND_QUEUES = {
  reply_now: 'Reply now',
  waiting: 'Waiting',
  follow_up: 'Follow-up',
  review: 'Review',
} as const satisfies Partial<Record<InboundActionQueue, string>>;

export type ActiveInboundQueue = keyof typeof ACTIVE_INBOUND_QUEUES;
const keys = Object.keys(ACTIVE_INBOUND_QUEUES) as ActiveInboundQueue[];

export function activeInboundQueue(value: unknown): ActiveInboundQueue | null {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ACTIVE_INBOUND_QUEUES, value)
    ? value as ActiveInboundQueue : null;
}

export function inboundActionQueueHref(queue: ActiveInboundQueue) {
  return '/leads/inbound?queue=' + queue;
}

/** Count and filter the same authorized page, never extrapolating its totals. */
export function projectInboundActionPage<T extends { next_action?: Pick<InboundActionResult,'queue'> | null }>(rows: readonly T[], rawQueue: unknown) {
  const queue = activeInboundQueue(rawQueue);
  const counts = Object.fromEntries(keys.map(key => [key, 0])) as Record<ActiveInboundQueue, number>;
  for (const row of rows) {
    const key = activeInboundQueue(row.next_action?.queue);
    if (key) counts[key]++;
  }
  const visible = rows.filter(row => row.next_action?.queue !== 'excluded' && row.next_action?.queue !== 'linked_converted');
  return { queue, counts, sourceRows: visible.length,
    rows: queue ? visible.filter(row => row.next_action?.queue === queue) : visible };
}
