'use client';

import { useEffect, useRef, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { waitForPushWorker } from '@/lib/notifications/communication-scope';
import { CHAT_WORKER, CHAT_WORKER_SCOPE } from './push-policy';

const VAPID_KEY = process.env.NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY || '';
const API = '/api/setu-chat/push-subscription';
type AlertState = 'checking' | 'off' | 'on' | 'approval-only' | 'unsupported' | 'install' | 'denied' | 'unavailable';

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

class DeviceActionError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function deviceAction(userId: string, action: 'status' | 'enable' | 'disable', sub: PushSubscription | null) {
  const response = await fetch(API, {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, action, endpoint: sub?.endpoint,
      ...(action === 'enable' ? { authKey: sub?.toJSON().keys?.auth, p256dh: sub?.toJSON().keys?.p256dh } : {}) }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new DeviceActionError(response.status, typeof body.error === 'string' ? body.error : 'Could not update device alerts.');
  return { enabled: body.enabled === true, configured: body.configured === true, messageAlerts: body.messageAlerts === true };
}

export function SetuChatPushSettings({ userId, expanded = false }: { userId: string; expanded?: boolean }) {
  const [state, setState] = useState<AlertState>('checking');
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');
  const locked = useRef(false);
  const device = useRef<{ userId: string; manager: PushManager; subscription: PushSubscription | null }>();

  useEffect(() => {
    let ignore = false;
    device.current = undefined;
    const known = capability();
    if (known) { setState(known); return; }
    setState('checking');
    void (async () => {
      try {
        const manager = (await registration()).pushManager;
        const subscription = await manager.getSubscription();
        const status = await deviceAction(userId, 'status', subscription);
        if (!ignore) {
          device.current = { userId, manager, subscription };
          // Keep opt-out available if delivery is temporarily unconfigured.
          setState(status.enabled ? expanded && !status.messageAlerts ? 'approval-only' : 'on' : status.configured ? 'off' : 'unavailable');
        }
      } catch {
        if (!ignore) setState('unavailable');
      }
    })();
    return () => { ignore = true; };
  }, [userId, expanded]);

  async function toggle(disable = false) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setInfo('');
    let newSubscription: PushSubscription | null = null;
    try {
      const current = device.current;
      if (!current || current.userId !== userId) return;
      if (state === 'on' || disable) {
        if (current.subscription) {
          await deviceAction(userId, 'disable', current.subscription);
          await current.subscription.unsubscribe().catch(() => false);
          current.subscription = null;
        }
        setState('off');
      } else {
        // Safari requires subscription from the explicit tap. Use the ready
        // worker without awaiting network or requesting permission separately.
        const sub = current.subscription ?? await current.manager.subscribe({
          userVisibleOnly: true, applicationServerKey: applicationKey(VAPID_KEY),
        });
        if (!current.subscription) newSubscription = sub;
        if (!(await deviceAction(userId, 'enable', sub)).enabled) throw new Error('Could not confirm device alerts.');
        current.subscription = sub;
        newSubscription = null;
        setState('on');
      }
    } catch (failure) {
      // An endpoint conflict can mean another account opted in in a second
      // tab between our status check and subscribe(). Do not cancel that device.
      if (newSubscription && !(failure instanceof DeviceActionError && failure.status === 409)) {
        await newSubscription.unsubscribe().catch(() => false);
      }
      if (Notification.permission === 'denied') setState('denied');
      else setInfo(failure instanceof Error ? failure.message : 'Could not update device alerts. Try again.');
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
      <Icon size={17} aria-hidden /> {busy ? 'Updating alerts…' : state === 'on' ? (expanded ? 'Turn off Chat alerts' : 'Turn off approval alerts') : (expanded ? 'Enable Chat alerts' : 'Enable approval alerts')}
    </button>
    {expanded && <p className="text-xs text-content-secondary">Direct messages, mentions, replies, and activity relevant to your role. No message previews on the lock screen.</p>}
    {state === 'approval-only' && <button type="button" disabled={busy} onClick={() => void toggle(true)} className="text-xs underline">Turn off existing approval alerts</button>}
    {info ? <span role="status" className="text-xs text-content-muted">{info}</span> : null}
  </div>;
}
