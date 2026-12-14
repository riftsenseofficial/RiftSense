import { useSyncExternalStore } from 'react';

/** Header bell (v2.6.0): what happened since the app was started. In memory only, newest first. */
export interface AppNotification {
  /** Same key = same event: it is never listed twice. */
  key: string;
  title: string;
  text: string;
  at: number;
  read: boolean;
  onOpen: () => void;
}

const MAX = 20;
let items: AppNotification[] = [];
const listeners = new Set<() => void>();
const commit = (next: AppNotification[]) => {
  items = next;
  listeners.forEach((l) => l());
};

export function notify(n: Omit<AppNotification, 'at' | 'read'>): void {
  if (items.some((i) => i.key === n.key)) return;
  commit([{ ...n, at: Date.now(), read: false }, ...items].slice(0, MAX));
}

export function markAllRead(): void {
  if (items.some((i) => !i.read)) commit(items.map((i) => (i.read ? i : { ...i, read: true })));
}

export const clearNotifications = () => commit([]);

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const useNotifications = (): AppNotification[] => useSyncExternalStore(subscribe, () => items, () => items);
