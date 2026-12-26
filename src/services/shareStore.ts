/**
 * One Share page for tracks, albums, artists and shows: "Send to friends" (in-app) and "Share outside Yama" (links).
 * It is an Index subpage (Index › Share "…", components/ShareModal SharePage): opening it opens the Index drawer
 * on that page. Kept in its own module so the Share page and the social Send pieces can both use it without
 * importing each other.
 */
import { useSyncExternalStore } from 'react';

export interface ShareTarget {
  type: 'track' | 'album' | 'artist' | 'event';
  title: string;
  artist?: string;
  album?: string;
  isrc?: string;
  mb?: string;
  cover_url?: string;
  year?: number;
  /** A show (Live): its id, and its date in words. `album` holds the venue and town. */
  eventId?: string;
  when?: string;
}

/** Which part the window opens on: "Send" entries open on friends, "Share" entries on links. */
export type ShareFocus = 'friends' | 'links';

export interface ShareRequest {
  target: ShareTarget;
  focus: ShareFocus;
  /** Bumped on every open, so reopening the same item starts fresh. */
  seq: number;
}

let current: ShareRequest | null = null;
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());

/** Opens Index › Share for this item ("Send to…" entries pass focus 'friends'). */
export function openShareModal(target: ShareTarget, focus: ShareFocus = 'links'): void {
  seq += 1;
  current = { target, focus, seq };
  emit();
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('yama:open-index', { detail: 'share' }));
}

/** The item the Share page shows now, if any (for its title). */
export const getShareRequest = (): ShareRequest | null => current;

export function closeShareModal(): void {
  if (!current) return;
  current = null;
  emit();
}

export function useShareRequest(): ShareRequest | null {
  return useSyncExternalStore(
    fn => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
    () => null
  );
}
