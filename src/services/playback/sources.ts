/**
 * Which playback sources you have: the ones Yama offers (curator panel › Control › Playback), the
 * accounts you linked, and your order. Deezer is always there and stays as it was.
 *
 * Linked accounts: signed in, with your account on the server (/api/playback/links); signed out, in
 * this browser only (localStorage). Never both: a browser link isn't read while signed in.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { API_BASE, apiFetch, isLibraryOnServer } from '../../api';
import { onViewerChange } from '../viewerCaches';
import { isSourceId, resolveSourceOrder, tokenStorageFor, type ExternalSourceId, type SourceId } from './logic';

export interface ProviderInfo {
  enabled: boolean;
  clientId?: string;
  redirectPath?: string;
}

export interface LinkInfo {
  /** Spotify: the refresh token. Apple Music: the music user token. */
  token: string;
  name?: string;
  plan?: string;
  linkedAt: string;
}

export interface PlaybackSourcesSnapshot {
  ready: boolean;
  signedIn: boolean;
  providers: Partial<Record<ExternalSourceId, ProviderInfo>>;
  links: Partial<Record<ExternalSourceId, LinkInfo>>;
  /** Your order, every source Yama offers included (linked or not). */
  order: SourceId[];
}

const BROWSER_LINKS = 'yama_playback_links';
const ORDER_KEY = 'yama_playback_order';

let snap: PlaybackSourcesSnapshot = { ready: false, signedIn: false, providers: {}, links: {}, order: ['deezer'] };
const listeners = new Set<() => void>();
const set = (next: Partial<PlaybackSourcesSnapshot>) => {
  snap = { ...snap, ...next };
  snap.order = displayOrder(snap.providers);
  listeners.forEach(l => l());
};

function savedOrder(): SourceId[] {
  try {
    const raw = JSON.parse(localStorage.getItem(ORDER_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter(isSourceId) : [];
  } catch {
    return [];
  }
}

/** Your order with every offered source in it (linked or not), for the Playback page. */
function displayOrder(providers: PlaybackSourcesSnapshot['providers']): SourceId[] {
  return resolveSourceOrder(savedOrder(), {
    spotify: { enabled: providers.spotify?.enabled === true, linked: true },
    apple: { enabled: providers.apple?.enabled === true, linked: true },
  });
}

function readBrowserLinks(): PlaybackSourcesSnapshot['links'] {
  try {
    const raw = JSON.parse(localStorage.getItem(BROWSER_LINKS) || '{}') as Record<string, Partial<LinkInfo>>;
    const out: PlaybackSourcesSnapshot['links'] = {};
    for (const p of ['spotify', 'apple'] as const) {
      const l = raw[p];
      if (l && typeof l.token === 'string' && l.token) out[p] = { token: l.token, name: l.name, plan: l.plan, linkedAt: String(l.linkedAt || '') };
    }
    return out;
  } catch {
    return {};
  }
}
const writeBrowserLinks = (links: PlaybackSourcesSnapshot['links']) => {
  if (Object.keys(links).length) localStorage.setItem(BROWSER_LINKS, JSON.stringify(links));
  else localStorage.removeItem(BROWSER_LINKS);
};

let loading: Promise<void> | null = null;

/** Loads what Yama offers and what you linked. Cheap to call again; `force` reloads. */
export function loadPlaybackSources(force = false): Promise<void> {
  if (loading && !force) return loading;
  loading = (async () => {
    const providers: PlaybackSourcesSnapshot['providers'] = {};
    try {
      const res = await apiFetch(`${API_BASE}/playback/providers`);
      const body = res.ok ? ((await res.json()) as { providers?: Array<{ id: string } & ProviderInfo> }) : null;
      for (const p of body?.providers || []) {
        if ((p.id === 'spotify' || p.id === 'apple') && p.enabled) providers[p.id] = { enabled: true, clientId: p.clientId, redirectPath: p.redirectPath };
      }
    } catch {
      // Offline, or an older server: only Deezer
    }
    const signedIn = await isLibraryOnServer().catch(() => false);
    let links: PlaybackSourcesSnapshot['links'] = {};
    if (Object.keys(providers).length) {
      if (signedIn) {
        try {
          const res = await apiFetch(`${API_BASE}/playback/links`);
          const body = res.ok ? ((await res.json()) as { links?: PlaybackSourcesSnapshot['links'] }) : null;
          links = body?.links || {};
        } catch {}
      } else {
        links = readBrowserLinks();
      }
    }
    // A provider switched off in the curator panel: its link is kept but not used or shown
    for (const p of Object.keys(links) as ExternalSourceId[]) if (!providers[p]) delete links[p];
    set({ ready: true, signedIn, providers, links });
  })();
  return loading;
}

onViewerChange(() => {
  snap = { ready: false, signedIn: false, providers: {}, links: {}, order: ['deezer'] };
  loading = null;
  listeners.forEach(l => l());
  void loadPlaybackSources(true);
});

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const getPlaybackSources = () => snap;

export function usePlaybackSources(): PlaybackSourcesSnapshot {
  useEffect(() => {
    void loadPlaybackSources();
  }, []);
  return useSyncExternalStore(subscribe, () => snap, () => snap);
}

/** Sources Yama offers beyond Deezer. Empty: nothing about them shows anywhere. */
export const offeredSources = (s: PlaybackSourcesSnapshot = snap): ExternalSourceId[] =>
  (['spotify', 'apple'] as const).filter(p => s.providers[p]?.enabled);

export const isLinked = (p: ExternalSourceId, s: PlaybackSourcesSnapshot = snap) => Boolean(s.providers[p]?.enabled && s.links[p]?.token);

/** The sources to try for a track, best first, linked ones only. `first` puts one in front ("Play on …"). */
export function playOrder(first?: SourceId): SourceId[] {
  const order = resolveSourceOrder(savedOrder(), {
    spotify: { enabled: snap.providers.spotify?.enabled === true, linked: isLinked('spotify') },
    apple: { enabled: snap.providers.apple?.enabled === true, linked: isLinked('apple') },
  });
  if (!first || !order.includes(first)) return order;
  return [first, ...order.filter(s => s !== first)];
}

export function setSourceOrder(order: SourceId[]): void {
  localStorage.setItem(ORDER_KEY, JSON.stringify(order.filter(isSourceId)));
  set({});
}

/** Saves a link where it belongs. Signed in, a failure throws (rule 10: never falls back to the browser). */
export async function saveLink(p: ExternalSourceId, link: Omit<LinkInfo, 'linkedAt'>): Promise<void> {
  const signedIn = await isLibraryOnServer().catch(() => false);
  const linkedAt = new Date().toISOString();
  if (tokenStorageFor(signedIn) === 'server') {
    const res = await apiFetch(`${API_BASE}/playback/links/${p}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(link),
    }).catch(() => null);
    if (!res?.ok) {
      const msg = res ? ((await res.json().catch(() => null)) as { error?: string } | null)?.error : null;
      throw new Error(msg || 'Could not reach the server, so the link was not saved.');
    }
  } else {
    writeBrowserLinks({ ...readBrowserLinks(), [p]: { ...link, linkedAt } });
  }
  set({ signedIn, links: { ...snap.links, [p]: { ...link, linkedAt } } });
}

/** Forgets a link, here and on the server. */
export async function removeLink(p: ExternalSourceId): Promise<void> {
  const signedIn = await isLibraryOnServer().catch(() => false);
  if (signedIn) {
    const res = await apiFetch(`${API_BASE}/playback/links/${p}`, { method: 'DELETE' }).catch(() => null);
    if (!res?.ok) throw new Error('Could not reach the server, so the link was not removed.');
  }
  const browser = readBrowserLinks();
  delete browser[p];
  writeBrowserLinks(browser);
  const links = { ...snap.links };
  delete links[p];
  set({ links });
}
