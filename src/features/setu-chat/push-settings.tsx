'use client';

import { useEffect, useRef, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { waitForPushWorker } from '@/lib/notifications/communication-scope';
import { CHAT_WORKER, CHAT_WORKER_SCOPE } from './push-policy';

const VAPID_KEY = process.env.NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY || '';
const API = '/api/setu-chat/push-subscription';
type AlertState = 'checking' | 'off' | 'on' | 'unsupported' | 'install' | 'denied' | 'unavailable';

function applicationKey(value: string) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const chars = atob(base64);
  return Uint8Array.from(chars, char => char.charCodeAt(0)).buffer;
}

function capability(): AlertState | null {
  const isAppleTouch = /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (/Mac/i.test(navigator.platform) && navigator.maxTouchPoints > 1);
  const installed = window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (isAppleTouch && !installed) return 'install';
  if (!window.isSecureContext || !('serviceWorker' in navigator) ||
      !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (!VAPID_KEY) return 'unavailable';
  return null;
}

async function registration() {
  return waitForPushWorker(await navigator.serviceWorker.register(CHAT_WORKER, { scope: CHAT_WORKER_SCOPE }));
}

async function deviceAction(userId: string, action: 'status' | 'enable' | 'disable', sub: PushSubscription) {
  const response = await fetch(API, {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, action, endpoint: sub.endpoint,
      ...(action === 'enable' ? { authKey: sub.toJSON().keys?.auth, p256dh: sub.toJSON().keys?.p256dh } : {}) }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not update device alerts.');
  return body.enabled === true;
}

export function SetuChatPushSettings({ userId }: { userId: string }) {
  const [state, setState] = useState<AlertState>('checking');
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');
  const locked = useRef(false);

  useEffect(() => {
    let ignore = false;
    const known = capability();
    if (known) { setState(known); return; }
    void (async () => {
      try {
        const sub = await (await registration()).pushManager.getSubscription();
        const enabled = sub ? await deviceAction(userId, 'status', sub) : false;
        if (!ignore) setState(enabled ? 'on' : 'off');
      } catch {
        if (!ignore) setState('unavailable');
      }
    })();
    return () => { ignore = true; };
  }, [userId]);

  async function toggle() {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setInfo('');
    try {
      if (state !== 'on' && (await Notification.requestPermission()) !== 'granted') {
        setState(Notification.permission === 'denied' ? 'denied' : 'off');
        return;
      }
      const manager = (await registration()).pushManager;
      const existing = await manager.getSubscription();
      if (state === 'on') {
        if (existing) {
          await deviceAction(userId, 'disable', existing);
          await existing.unsubscribe();
        }
        setState('off');
      } else {
        const sub = existing || await manager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationKey(VAPID_KEY) });
        if (!await deviceAction(userId, 'enable', sub)) throw new Error('Could not confirm device alerts.');
        setState('on');
      }
    } catch (failure) {
      setInfo(failure instanceof Error ? failure.message : 'Could not update device alerts. Try again.');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  if (state === 'checking') return <span className="text-xs text-content-muted">Checking alerts…</span>;
  if (state === 'install') return <span className="text-xs text-content-muted">Add SETU Chat to your Home Screen to enable alerts.</span>;
  if (state === 'denied') return <span className="text-xs text-content-muted">Allow SETU Chat notifications in device settings.</span>;
  if (state === 'unsupported' || state === 'unavailable') return <span className="text-xs text-content-muted">Device alerts aren’t available here.</span>;
  const Icon = state === 'on' ? BellOff : Bell;
  return <div className="flex flex-col items-start gap-1">
    <button type="button" onClick={() => void toggle()} disabled={busy} aria-pressed={state === 'on'}
      className="inline-flex min-h-11 items-center gap-2 rounded-ctl border border-line bg-surface-1 px-3 text-sm font-semibold text-content-primary hover:bg-surface-2 focus-visible:outline focus-visible:outline-2">
      <Icon size={17} aria-hidden /> {busy ? 'Updating alerts…' : state === 'on' ? 'Turn off alerts' : 'Enable alerts'}
    </button>
    {info ? <span role="status" className="text-xs text-content-muted">{info}</span> : null}
  </div>;
}
