/**
 * Artwork for things a page shows without a picture. This is smart healing's 'art' need
 * (src/services/smartHeal.ts); these helpers keep the art healer's names for the components using them.
 */
import { healKey, healedValue, reportGap, useHealed, type HealNeed } from './smartHeal';

export interface ArtNeed {
  kind: 'artist' | 'album';
  artist: string;
  album?: string;
  /** The picture that failed to load, if any. */
  broken?: string;
}

const toHeal = (n: ArtNeed): HealNeed => ({ kind: 'art', target: n.kind, artist: n.artist, album: n.album, broken: n.broken });

export const artNeedKey = (n: ArtNeed) => `${n.kind}:${n.artist.trim().toLowerCase()}|${(n.album || '').trim().toLowerCase()}`;

/** Asks for one item's artwork (the picture that failed, or one that was never there). */
export function needArt(need: ArtNeed): void {
  reportGap(toHeal(need));
}

export const healedArt = (need: ArtNeed): string => {
  const v = healedValue<string>(toHeal(need));
  return typeof v === 'string' ? v : '';
};

/**
 * Pictures found for the given items (by artNeedKey), asking for any not known yet. Pass only items
 * that have no picture of their own; `enabled` false (off screen) asks for nothing.
 */
export function useHealedArt(needs: ArtNeed[], enabled = true): Map<string, string> {
  const answers = useHealed(needs.map(toHeal), enabled);
  const out = new Map<string, string>();
  for (const n of needs) {
    const a = answers.get(healKey(toHeal(n)));
    if (a?.status === 'fixed' && typeof a.value === 'string' && a.value) out.set(artNeedKey(n), a.value);
  }
  return out;
}

/** What a library page's picture is of: an artist by name, an album by its artist and title. */
export function nodeArtNeed(node: { type: string; name: string; tracks?: Array<{ a?: string }> } | null | undefined, artist = ''): ArtNeed | null {
  if (!node?.name) return null;
  if (node.type === 'Artist') return { kind: 'artist', artist: node.name };
  if (node.type === 'Album') {
    const by = artist || node.tracks?.find(t => t.a?.trim())?.a || '';
    return by ? { kind: 'album', artist: by, album: node.name } : null;
  }
  return null;
}

/** A track's picture is its album's. */
export const trackArtNeed = (t: { a?: string; al?: string } | null | undefined): ArtNeed | null =>
  t?.a?.trim() && t.al?.trim() ? { kind: 'album', artist: t.a, album: t.al } : null;

/** What a feed item's picture is of (an activity subject, a friend's recent play): type, name, artist, album. */
export function subjectArtNeed(s: { type?: string; name?: string; artist?: string; album?: string } | null | undefined): ArtNeed | null {
  if (!s?.name?.trim()) return null;
  if (s.type === 'artist') return { kind: 'artist', artist: s.name };
  if (s.type === 'album') return s.artist?.trim() ? { kind: 'album', artist: s.artist, album: s.name } : null;
  if (s.type === 'track') return s.artist?.trim() && s.album?.trim() ? { kind: 'album', artist: s.artist, album: s.album } : null;
  return null;
}
