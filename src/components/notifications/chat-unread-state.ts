'use client';

import { useCallback, useSyncExternalStore } from 'react';

// The existing Chat conversation poll owns the unread count. Keep it scoped
// and in memory so mobile chrome doesn't repeat that query or retain it at logout.
const counts = new Map<string, number>();
const listeners = new Map<string, Set<() => void>>();
const scopeKey = (organizationId: string, userId: string) => `${organizationId}:${userId}`;
const serverSnapshot = () => 0;

function notify(key: string) {
  listeners.get(key)?.forEach(listener => listener());
}

export function publishChatUnread(organizationId: string, userId: string, count: number) {
  if (!organizationId || !userId) return;
  const key = scopeKey(organizationId, userId);
  const safe = Number.isSafeInteger(count) && count > 0 ? count : 0;
  if ((counts.get(key) ?? 0) === safe) return;
  if (safe > 0) counts.set(key, safe);
  else counts.delete(key);
  notify(key);
}

export function clearChatUnread(organizationId: string, userId: string) {
  publishChatUnread(organizationId, userId, 0);
}

export function subscribeChatUnread(organizationId: string, userId: string, listener: () => void) {
  if (!organizationId || !userId) return () => {};
  const key = scopeKey(organizationId, userId);
  const scoped = listeners.get(key) ?? new Set();
  scoped.add(listener);
  listeners.set(key, scoped);
  return () => {
    scoped.delete(listener);
    if (!scoped.size) listeners.delete(key);
  };
}

export function getChatUnread(organizationId: string, userId: string) {
  return organizationId && userId ? counts.get(scopeKey(organizationId, userId)) ?? 0 : 0;
}

export function useChatUnread(organizationId: string, userId: string) {
  const subscribe = useCallback((listener: () => void) => subscribeChatUnread(organizationId, userId, listener), [organizationId, userId]);
  const getSnapshot = useCallback(() => getChatUnread(organizationId, userId), [organizationId, userId]);
  return useSyncExternalStore(subscribe, getSnapshot, serverSnapshot);
}
