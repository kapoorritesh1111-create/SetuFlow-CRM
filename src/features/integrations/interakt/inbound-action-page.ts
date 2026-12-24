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


export type InboundScopeMetric = 'active' | 'inquiries' | 'needs_info' | 'ready' | 'follow_up' | 'evaluated';

/** KPI totals use RPC owner/provider scope, not the inbox's filters applied after that scope. */
export function inboundScopeMetricHref(
  input: { view?: string; inbox?: string; provider?: string; source?: string; owner?: string; sort?: string; columns?: string },
  metric: InboundScopeMetric,
) {
  const params = new URLSearchParams();
  for (const key of ['view', 'inbox', 'provider', 'owner', 'sort', 'columns'] as const) {
    if (input[key] && input[key] !== 'all') params.set(key, input[key]!);
  }
  if (input.source === 'interakt' || input.source === 'indiamart') params.set('source', input.source);
  if (metric === 'evaluated') params.set('guru', metric);
  else if (metric !== 'active') params.set('status', metric);
  return '/leads/inbound' + (params.size ? '?' + params.toString() : '');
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

/** Distinguish a temporarily unavailable inbox from a confirmed empty inbox. */
export class InboundWorkspaceUnavailableError extends Error {
  constructor(cause?: unknown) {
    super('The inbound inbox is temporarily unavailable.', { cause });
    this.name = 'InboundWorkspaceUnavailableError';
  }
}

/** Only a known action-RPC rollout mismatch permits the legacy read.
 * Timeout, permission, transport and other database failures cannot safely
 * be resolved by immediately issuing a second expensive query. */
export async function readInboundPageWithRolloutFallback<T>(
  readPage: (rpc: string) => Promise<T>,
  requireExact: boolean,
): Promise<T> {
  try {
    return await readPage('stark_inbound_workspace_action_page');
  } catch (error) {
    if (requireExact) throw new InboundActionQueueUnavailableError(error);
    const failure = error as { code?: unknown; message?: unknown } | null;
    const missingActionRpc = (failure?.code === 'PGRST202' || failure?.code === '42883')
      && typeof failure.message === 'string'
      && failure.message.includes('stark_inbound_workspace_action_page');
    if (!missingActionRpc) throw new InboundWorkspaceUnavailableError(error);
    try {
      return await readPage('stark_inbound_workspace_page');
    } catch (fallbackError) {
      throw new InboundWorkspaceUnavailableError(fallbackError);
    }
  }
}
