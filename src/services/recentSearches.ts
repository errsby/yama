import type { DiscoverItem } from '../components/CommandPaletteModal';

/**
 * Results picked from music search, remembered per tab:
 * library entries are stored as references (the library itself is the source of truth),
 * discovery entries keep the whole catalog item because it lives nowhere else locally.
 */
export type RecentLibraryRef =
  | { kind: 'node'; nodeId: string }
  | { kind: 'track'; nodeId: string; trackId: number };

const LIBRARY_KEY = 'fmsort_recent_searches_library';
const DISCOVER_KEY = 'fmsort_recent_searches_discover';
const MAX_RECENTS = 10;

function load<T>(key: string, isValid: (entry: T) => boolean): T[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(parsed) ? (parsed as T[]).filter((e) => !!e && isValid(e)) : [];
  } catch {
    return [];
  }
}

function remember<T>(key: string, existing: T[], entry: T, idOf: (entry: T) => string): void {
  const id = idOf(entry);
  const next = [entry, ...existing.filter((e) => idOf(e) !== id)].slice(0, MAX_RECENTS);
  try {
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Storage unavailable or full: recents are a convenience, searching still works
  }
}

export const loadRecentLibrary = (): RecentLibraryRef[] =>
  load<RecentLibraryRef>(LIBRARY_KEY, (e) => typeof e.nodeId === 'string');

export const loadRecentDiscover = (): DiscoverItem[] =>
  load<DiscoverItem>(
    DISCOVER_KEY,
    (e) => typeof e.kind === 'string' && e.kind.startsWith('discover-')
  );

export const rememberLibrarySelection = (entry: RecentLibraryRef): void =>
  remember(LIBRARY_KEY, loadRecentLibrary(), entry, (e) =>
    e.kind === 'track' ? `track:${e.nodeId}:${e.trackId}` : `node:${e.nodeId}`
  );

export const rememberDiscoverSelection = (entry: DiscoverItem): void =>
  remember(DISCOVER_KEY, loadRecentDiscover(), entry, (e) => `${e.kind}:${e.id}`);

export function clearRecentSearches(tab: 'library' | 'discover'): void {
  try {
    localStorage.removeItem(tab === 'library' ? LIBRARY_KEY : DISCOVER_KEY);
  } catch {
    // Nothing to clear when storage is unavailable
  }
}
