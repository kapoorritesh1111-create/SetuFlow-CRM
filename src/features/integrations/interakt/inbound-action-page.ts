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
