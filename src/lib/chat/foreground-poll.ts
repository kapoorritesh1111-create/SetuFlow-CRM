// Do not launch overlapping background requests when a database call is slow.
// Resume immediately on foreground; timer ticks while hidden do no network work.
export function startForegroundPoll(
  task: () => Promise<unknown>,
  intervalMs: number,
  doc: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'> = document,
  timers: Pick<Window, 'setInterval' | 'clearInterval'> = window,
) {
  let active = true;
  let running = false;
  const tick = async () => {
    if (!active || running || doc.visibilityState !== 'visible') return;
    running = true;
    try { await task(); } catch {} finally { running = false; }
  };
  const foreground = () => { void tick(); };
  foreground();
  const timer = timers.setInterval(foreground, intervalMs);
  doc.addEventListener('visibilitychange', foreground);
  return () => {
    active = false;
    timers.clearInterval(timer);
    doc.removeEventListener('visibilitychange', foreground);
  };
}
