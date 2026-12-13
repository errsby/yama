/**
 * One social summary per page (server/socialEverywhere.ts pageSocial): the people you follow on this
 * album, artist, track, crate or Recently Played. Every part of a page (header faces, Standout flames in
 * the table, Overview sections, the Following tab) reads the same cached answer, so a page asks once.
 * The cache belongs to the signed-in viewer and is dropped when the account changes.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { LibraryNode, Track } from '../../types';
import { isRecentlyPlayedNodeId } from '../../types';
import { fetchPageSocial, type PageSocialData, type PageSocialScope } from '../../api';
import { onViewerChange } from '../../services/viewerCaches';
import { primaryArtistKey } from '../../services/matchKeys';

const TTL = 60_000;
const MAX_TRACKS = 400;
const cache = new Map<string, { at: number; data: PageSocialData }>();
const inFlight = new Map<string, Promise<PageSocialData>>();

// A version bump re-reads every page summary on screen (after a reaction, a follow, a send)
let version = 0;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
/** Forget every page summary and re-read the ones on screen. */
export function refreshPageSocial(): void {
  cache.clear();
  version += 1;
  listeners.forEach(l => l());
}
onViewerChange(() => {
  cache.clear();
  inFlight.clear();
  version += 1;
  listeners.forEach(l => l());
});

/** Patches the cached answer for a page in place (a reaction, without a round trip). */
export function patchPageSocial(match: (data: PageSocialData) => PageSocialData | null): void {
  let changed = false;
  for (const [k, v] of cache) {
    const next = match(v.data);
    if (next) {
      cache.set(k, { at: v.at, data: next });
      changed = true;
    }
  }
  if (changed) {
    version += 1;
    listeners.forEach(l => l());
  }
}

const load = (key: string, scope: PageSocialScope): Promise<PageSocialData> => {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return Promise.resolve(hit.data);
  const running = inFlight.get(key);
  if (running) return running;
  const p = fetchPageSocial(scope)
    .then(data => {
      cache.set(key, { at: Date.now(), data });
      return data;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  return p;
};

export const scopeKey = (scope: PageSocialScope | null) => (scope ? JSON.stringify(scope) : '');

/** The page's social summary, or null while it loads (and always null signed out). */
export function usePageSocial(scope: PageSocialScope | null, enabled: boolean): PageSocialData | null {
  const key = enabled ? scopeKey(scope) : '';
  const v = useSyncExternalStore(subscribe, () => version);
  const [state, setState] = useState<{ key: string; v: number; data: PageSocialData } | null>(null);
  useEffect(() => {
    if (!key || !scope) return;
    const hit = cache.get(key);
    if (hit) setState({ key, v, data: hit.data });
    let live = true;
    load(key, scope)
      .then(data => live && setState({ key, v, data }))
      .catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, v]);
  if (!key || !state || state.key !== key) return null;
  return cache.get(key)?.data ?? state.data;
}

const tid = (t: Track) => String(t.id);
const keyOf = (t: Track) => ({
  k: tid(t),
  t: t.t,
  a: t.a,
  ...(t.al ? { al: t.al } : {}),
  ...(t.isrc && t.isrc !== '—' ? { isrc: t.isrc } : {}),
  ...(t.mb && t.mb !== '—' ? { mbid: t.mb } : {}),
});

/** The artist most of these tracks are by. */
const mainArtist = (tracks: Track[]) => {
  const counts = new Map<string, { name: string; n: number }>();
  for (const t of tracks) {
    if (!t.a) continue;
    const k = primaryArtistKey(t.a);
    const c = counts.get(k) ?? { name: t.a, n: 0 };
    c.n += 1;
    counts.set(k, c);
  }
  return [...counts.values()].sort((a, b) => b.n - a.n)[0]?.name || '';
};

/**
 * What to ask about for a page: its kind and name, and the tracks (and for crates, the artists and
 * albums) in it. Null for pages with nothing social to show (profiles, the library root).
 */
export function socialScopeFor(node: LibraryNode | null | undefined, tracks: Track[], parentArtist = ''): PageSocialScope | null {
  if (!node || node.type === 'Profile') return null;
  const list = tracks.slice(0, MAX_TRACKS).map(keyOf);
  if (isRecentlyPlayedNodeId(node.id)) return { kind: 'recent', tracks: list };
  if (node.type === 'Artist') return { kind: 'artist', name: node.name, tracks: list };
  if (node.type === 'Album') {
    const keys: string[] = [];
    for (const t of tracks) {
      for (const k of [t.isrc, t.mb]) if (k && k !== '—' && !keys.includes(k)) keys.push(k);
      if (keys.length >= 40) break;
    }
    return { kind: 'album', name: node.name, artist: parentArtist || mainArtist(tracks), keys, tracks: list };
  }
  // Crates (folders, playlists, labels, genres, eras): what's in them
  if (!tracks.length) return null;
  const artists = new Map<string, { name: string; n: number }>();
  const albums = new Map<string, { name: string; artist: string }>();
  for (const t of tracks) {
    if (t.a) {
      const k = primaryArtistKey(t.a);
      const c = artists.get(k) ?? { name: t.a, n: 0 };
      c.n += 1;
      artists.set(k, c);
    }
    if (t.al && albums.size < 120) albums.set(`${t.al}|${primaryArtistKey(t.a)}`, { name: t.al, artist: t.a });
  }
  return {
    kind: 'crate',
    name: node.name,
    tracks: list,
    artists: [...artists.values()].sort((a, b) => b.n - a.n).slice(0, 80).map(a => a.name),
    albums: [...albums.values()],
  };
}

/** A single track (the review window). */
export function trackScopeFor(t: Track | null | undefined): PageSocialScope | null {
  if (!t?.t) return null;
  return {
    kind: 'track',
    name: t.t,
    artist: t.a,
    ...(t.isrc && t.isrc !== '—' ? { isrc: t.isrc } : {}),
    ...(t.mb && t.mb !== '—' ? { mbid: t.mb } : {}),
    tracks: [keyOf(t)],
  };
}
