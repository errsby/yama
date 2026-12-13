/**
 * Finds the Spotify or Apple Music track for a library track. In turn: this browser's cache, the
 * shared cache on the server (one listener's lookup serves everyone), then the provider's own search
 * with your token, scored by logic.ts (ISRC first, then artist, title and length).
 */
import type { Track } from '../../types';
import { API_BASE, apiFetch } from '../../api';
import { bestMatch, isValidExternalId, matchCacheKey, type ExternalSourceId, type MatchTarget } from './logic';
import { getPlaybackSources } from './sources';
import type { ExternalPlayer, ProviderTrack } from './types';

const BROWSER_CACHE = 'yama_playback_matches';
const BROWSER_MAX = 3000;
const NO_MATCH_MS = 7 * 86_400_000;

type Cached = { id: string | null; at: number };
let memo: Record<string, Cached> | null = null;
const cache = (): Record<string, Cached> => {
  if (memo) return memo;
  try {
    memo = JSON.parse(localStorage.getItem(BROWSER_CACHE) || '{}') as Record<string, Cached>;
  } catch {
    memo = {};
  }
  return memo;
};
function remember(key: string, id: string | null) {
  const c = cache();
  c[key] = { id, at: Date.now() };
  const keys = Object.keys(c);
  if (keys.length > BROWSER_MAX) {
    keys.sort((a, b) => (c[a]?.at || 0) - (c[b]?.at || 0));
    for (const k of keys.slice(0, keys.length - BROWSER_MAX)) delete c[k];
  }
  try {
    localStorage.setItem(BROWSER_CACHE, JSON.stringify(c));
  } catch {}
}

/** Preview links found while searching, by provider track id, for this session. */
const previews = new Map<string, string>();
export const previewFor = (p: ExternalSourceId, id: string) => previews.get(`${p}:${id}`);

export const targetOf = (track: Track): MatchTarget => ({ t: track.t || '', a: track.a || '', len: track.len || 0, isrc: track.isrc || '' });

/** The provider's id for this track, or null when it has no confident match. */
export async function matchTrack(player: ExternalPlayer, track: Track): Promise<string | null> {
  const p = player.id;
  const target = targetOf(track);
  const key = matchCacheKey(target);
  if (!key) return null;
  const ck = `${p}|${key}`;

  const local = cache()[ck];
  if (local && (local.id || Date.now() - local.at < NO_MATCH_MS)) return local.id;

  try {
    const res = await apiFetch(`${API_BASE}/playback/match?provider=${p}&key=${encodeURIComponent(key)}`);
    const body = res.ok ? ((await res.json()) as { match?: { externalId: string | null } | null }) : null;
    const m = body?.match;
    if (m && (m.externalId === null || isValidExternalId(p, m.externalId))) {
      remember(ck, m.externalId);
      return m.externalId;
    }
  } catch {}

  const candidates: ProviderTrack[] = await player.search(target);
  for (const c of candidates) if (c.previewUrl) previews.set(`${p}:${c.id}`, c.previewUrl);
  const best = bestMatch(target, candidates);
  const id = best ? best.candidate.id : null;
  remember(ck, id);
  if (getPlaybackSources().signedIn) {
    void apiFetch(`${API_BASE}/playback/match`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: p, key, externalId: id, confidence: best?.score ?? 0 }),
    }).catch(() => {});
  }
  return id;
}
