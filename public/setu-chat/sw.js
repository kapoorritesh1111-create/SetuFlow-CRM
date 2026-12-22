// A Chat-only push worker. Never cache authenticated pages, data, or messages.
const CHAT_INBOX = '/setu-chat/inbox';
const APPROVAL_ID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const CHAT_PUSH_KIND = 'setu_chat_approval';
const KINDS = {
  [CHAT_PUSH_KIND]: ['approval', 'A request needs your review. Open SETU Chat for details.'],
  setu_chat_message: ['conversation', 'You have new chat activity.'],
  setu_chat_pricing: ['conversation', 'A new Pricing Help question needs your attention.'],
  setu_chat_pricing_monitor: [null, 'A new Pricing Help question was sent to Akshay.'],
  setu_chat_approval_monitor: [null, 'A new quote approval request was sent to Akshay.'],
};

function alertLink(type, value) {
  const kind = Object.hasOwn(KINDS, type) ? KINDS[type] : null;
  if (!kind) return null;
  const key = kind[0];
  if (key === null) return value === CHAT_INBOX ? CHAT_INBOX : null;
  try {
    if (typeof value !== 'string' || !value.startsWith(CHAT_INBOX + '?')) return null;
    const url = new URL(value, self.location.origin);
    const id = url.searchParams.get(key);
    if (url.origin !== self.location.origin || url.pathname !== CHAT_INBOX ||
        !id || !APPROVAL_ID.test(id) || url.hash ||
        [...url.searchParams.keys()].length !== 1) return null;
    return CHAT_INBOX + '?' + key + '=' + encodeURIComponent(id);
  } catch {
    return null;
  }
}

self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('push', (event) => {
  let payload;
  try { payload = event.data?.json(); } catch { return; }
  const type = payload?.type;
  const url = alertLink(type, payload?.action_url);
  if (!url) return;
  const id = new URL(url, self.location.origin).searchParams.get('approval');
  const tag = type === CHAT_PUSH_KIND ? 'setu-chat-approval-' + id :
    (typeof payload.tag === 'string' && /^setu-chat-[a-z-]+-[a-f0-9-]{36}$/.test(payload.tag) ? payload.tag : type);
  event.waitUntil(self.registration.showNotification('SETU Chat', {
    body: KINDS[type][1],
    icon: '/setu-chat/icon-192.png',
    badge: '/setu-chat/icon-192.png',
    tag,
    data: { type, action_url: url },
  }));
});
self.addEventListener('notificationclick', (event) => {
  const target = alertLink(event.notification.data?.type, event.notification.data?.action_url);
  if (!target) return;
  event.notification.close();
  event.waitUntil((async () => {
    const href = new URL(target, self.location.origin).href;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: false });
    const current = windows.find(client => client.url === href && client.focus);
    if (current) return current.focus();
    // Navigating reloads the server-side selection; do not just focus a stale inbox tab.
    const inbox = windows.find(client => {
      try {
        const url = new URL(client.url);
        return url.origin === self.location.origin && url.pathname === CHAT_INBOX && client.navigate;
      } catch { return false; }
    });
    if (inbox) {
      try {
        const moved = await inbox.navigate(href);
        if (moved?.focus) return moved.focus();
      } catch { /* Try opening a fresh window. */ }
    }
    return self.clients.openWindow(href);
  })());
});
