export const STARK_WORK_QUEUE_COUNT_KEYS = ['followUpsToday', 'overdue', 'meetingsToday', 'upcomingMeetings'] as const;
export type StarkWorkQueueSurface = 'inbound' | 'leads';
export type StarkWorkQueueCounts = Record<typeof STARK_WORK_QUEUE_COUNT_KEYS[number], number | null>;

export function safeWorkQueueCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function parseCounts(value: unknown): StarkWorkQueueCounts {
  const input = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return {
    followUpsToday: safeWorkQueueCount(input.followUpsToday),
    overdue: safeWorkQueueCount(input.overdue),
    meetingsToday: safeWorkQueueCount(input.meetingsToday),
    upcomingMeetings: safeWorkQueueCount(input.upcomingMeetings),
  };
}

export type StarkWorkQueueCountResult =
  | { state: 'forbidden' | 'unavailable' }
  | { state: 'loaded'; counts: StarkWorkQueueCounts };

async function pauseBeforeRetry(signal: AbortSignal) {
  if (signal.aborted) return;
  await new Promise<void>(resolve => {
    const stop = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      resolve();
    };
    const timer = setTimeout(stop, 450);
    signal.addEventListener('abort', stop, { once: true });
  });
}

async function attemptCounts(endpoint: string, parentSignal: AbortSignal, request: typeof fetch): Promise<{ result: StarkWorkQueueCountResult; retry: boolean }> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  if (parentSignal.aborted) stop();
  else parentSignal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, 6000);
  try {
    const response = await request(endpoint, {
      cache: 'no-store', credentials: 'same-origin', redirect: 'manual', signal: controller.signal,
    });
    if ([401, 403].includes(response.status) || response.type === 'opaqueredirect' || response.redirected) {
      return { result: { state: 'forbidden' }, retry: false };
    }
    if (!response.ok) return { result: { state: 'unavailable' }, retry: response.status >= 500 };
    const counts = parseCounts(await response.json());
    return { result: { state: 'loaded', counts }, retry: STARK_WORK_QUEUE_COUNT_KEYS.some(key => counts[key] === null) };
  } catch {
    return { result: { state: 'unavailable' }, retry: true };
  } finally {
    clearTimeout(timer);
    parentSignal.removeEventListener('abort', stop);
  }
}

export async function loadStarkWorkQueueCounts(
  surface: StarkWorkQueueSurface,
  signal: AbortSignal,
  request: typeof fetch = fetch,
  pause: (signal: AbortSignal) => Promise<void> = pauseBeforeRetry,
): Promise<StarkWorkQueueCountResult> {
  const endpoint = '/api/stark/work-queue-summary?surface=' + surface;
  const first = await attemptCounts(endpoint, signal, request);
  if (!first.retry || signal.aborted) return first.result;
  await pause(signal);
  if (signal.aborted) return first.result;
  const second = await attemptCounts(endpoint, signal, request);
  // Keep successful individual counts if the retry itself failed. Never
  // reuse a response across surfaces or after an authorization failure.
  return second.result.state === 'unavailable' ? first.result : second.result;
}
