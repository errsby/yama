/**
 * Whether social pieces show, one answer for the whole app:
 *
 * - signed out: nothing social, only a quiet sign-in hint where a page would have shown people;
 * - offline account (Settings › Privacy › Social features, server-side, all or nothing): nothing social
 *   anywhere, and no one else sees you;
 * - "People on pages" off (this device only): pages stop showing faces, flames and rows of people, but
 *   your account stays social: Activity, Notifications, Inbox and your profile work as before.
 */
import { useSyncExternalStore } from 'react';
import { fetchPrivacy, isLibraryOnServer, saveSocialOffline } from '../../api';
import { onViewerChange } from '../../services/viewerCaches';

export interface SocialMode {
  /** null while it's being worked out. */
  signedIn: boolean | null;
  offline: boolean;
  /** This device's choice to show people on pages. */
  onPages: boolean;
}

const PAGES_KEY = 'yama:social-on-pages';
const readOnPages = () => {
  try {
    return localStorage.getItem(PAGES_KEY) !== 'off';
  } catch {
    return true;
  }
};

let mode: SocialMode = { signedIn: null, offline: false, onPages: readOnPages() };
const listeners = new Set<() => void>();
const set = (patch: Partial<SocialMode>) => {
  const next = { ...mode, ...patch };
  if (next.signedIn === mode.signedIn && next.offline === mode.offline && next.onPages === mode.onPages) return;
  mode = next;
  listeners.forEach(l => l());
};

let loading: Promise<void> | null = null;
const load = () => {
  loading ??= (async () => {
    const signedIn = await isLibraryOnServer().catch(() => false);
    if (!signedIn) {
      set({ signedIn: false, offline: false });
      return;
    }
    const offline = await fetchPrivacy()
      .then(r => Boolean((r as { offline?: boolean }).offline))
      .catch(() => false);
    set({ signedIn: true, offline });
  })().finally(() => {
    loading = null;
  });
  return loading;
};

onViewerChange(() => {
  set({ signedIn: null, offline: false });
  if (listeners.size) void load();
});

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  if (mode.signedIn === null) void load();
  return () => listeners.delete(fn);
};

export function useSocialMode(): SocialMode {
  return useSyncExternalStore(subscribe, () => mode, () => mode);
}

/** Signed in, online, and this device shows people on pages. */
export function useSocialOnPages(): boolean {
  const m = useSocialMode();
  return m.signedIn === true && !m.offline && m.onPages;
}

/** Signed in and online (Activity, Inbox, Following, reactions, sending). */
export function useSocialOn(): boolean {
  const m = useSocialMode();
  return m.signedIn === true && !m.offline;
}

export function setSocialOnPages(on: boolean): void {
  try {
    localStorage.setItem(PAGES_KEY, on ? 'on' : 'off');
  } catch {}
  set({ onPages: on });
}

/** Turns your account's social side off (or back on). Saved on the server; throws if it isn't. */
export async function setSocialOffline(offline: boolean): Promise<void> {
  const res = await saveSocialOffline(offline);
  set({ offline: res.offline });
}

/** Re-checks (after signing in or out). */
export function refreshSocialMode(): void {
  set({ signedIn: null });
  void load();
}
