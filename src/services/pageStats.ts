/**
 * Figures for the Overview tabs of artist, album, crate and Recently Played pages (PageOverview.tsx).
 * Everything is worked out from the library already on screen: no network.
 */
import type { LibraryNode, Track } from '../types';
import { isSystemNode } from '../types';
import { matchKey, primaryArtistKey } from './matchKeys';

const rated = (t: Track): t is Track & { rating: number } => typeof t.rating === 'number' && Number.isFinite(t.rating);
const real = (v: string | null | undefined) => {
  const s = String(v || '').trim();
  return s && s !== '—' && s !== '-' ? s : '';
};

export interface TrackSummary {
  tracks: number;
  albums: number;
  artists: number;
  seconds: number;
  rated: number;
  /** 0..100 canonical scale, null when nothing is rated. */
  avg: number | null;
  standouts: number;
  firstYear: number | null;
  lastYear: number | null;
  /** Formats by how many tracks have them, most first. */
  formats: Array<[string, number]>;
}

export function summarizeTracks(tracks: readonly Track[]): TrackSummary {
  const albums = new Set<string>();
  const artists = new Set<string>();
  const formats = new Map<string, number>();
  let seconds = 0;
  let ratedCount = 0;
  let ratingSum = 0;
  let standouts = 0;
  let firstYear: number | null = null;
  let lastYear: number | null = null;
  for (const t of tracks) {
    const al = matchKey(t.al);
    if (al) albums.add(`${primaryArtistKey(t.a)}|${al}`);
    const ar = primaryArtistKey(t.a);
    if (ar) artists.add(ar);
    seconds += t.len > 0 ? t.len : 0;
    if (rated(t)) {
      ratedCount++;
      ratingSum += t.rating;
    }
    if (t.is_pick) standouts++;
    if (t.y > 0) {
      firstYear = firstYear === null ? t.y : Math.min(firstYear, t.y);
      lastYear = lastYear === null ? t.y : Math.max(lastYear, t.y);
    }
    const f = real(t.f);
    if (f) formats.set(f, (formats.get(f) || 0) + 1);
  }
  return {
    tracks: tracks.length,
    albums: albums.size,
    artists: artists.size,
    seconds,
    rated: ratedCount,
    avg: ratedCount ? Math.round(ratingSum / ratedCount) : null,
    standouts,
    firstYear,
    lastYear,
    formats: [...formats.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
  };
}

export interface TopEntry {
  key: string;
  name: string;
  /** The artist, for album entries. */
  artist: string;
  count: number;
  cover: string;
}

/** Artists or albums by how many tracks (or plays) they have, most first. Ties keep first-seen order. */
export function topBy(tracks: readonly Track[], by: 'artist' | 'album', limit = 5): TopEntry[] {
  const map = new Map<string, TopEntry>();
  for (const t of tracks) {
    const name = by === 'artist' ? real(t.a) : real(t.al);
    if (!name) continue;
    const key = by === 'artist' ? primaryArtistKey(name) : `${primaryArtistKey(t.a)}|${matchKey(name)}`;
    if (!key) continue;
    const e = map.get(key);
    if (e) {
      e.count++;
      if (!e.cover && t.cover_url) e.cover = t.cover_url;
    } else {
      map.set(key, { key, name, artist: real(t.a), count: 1, cover: t.cover_url || '' });
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count).slice(0, limit);
}

/** Tracks per decade, oldest first ("1970s"). */
export function decadeSpread(tracks: readonly Track[]): Array<[string, number]> {
  const map = new Map<number, number>();
  for (const t of tracks) if (t.y > 1800) map.set(Math.floor(t.y / 10) * 10, (map.get(Math.floor(t.y / 10) * 10) || 0) + 1);
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([d, n]) => [`${d}s`, n]);
}

/** Albums by when their tracks were added, newest first. */
export function recentlyAdded(tracks: readonly Track[], limit = 12): Array<TopEntry & { at: number }> {
  const map = new Map<string, TopEntry & { at: number }>();
  for (const t of tracks) {
    const at = t.created_at ? Date.parse(t.created_at.includes('T') ? t.created_at : `${t.created_at.replace(' ', 'T')}Z`) : NaN;
    if (!Number.isFinite(at)) continue;
    const name = real(t.al) || real(t.t);
    if (!name) continue;
    const key = `${primaryArtistKey(t.a)}|${matchKey(name)}`;
    const e = map.get(key);
    if (e) {
      e.count++;
      if (at > e.at) e.at = at;
      if (!e.cover && t.cover_url) e.cover = t.cover_url;
    } else {
      map.set(key, { key, name, artist: real(t.a), count: 1, cover: t.cover_url || '', at });
    }
  }
  return [...map.values()].sort((a, b) => b.at - a.at).slice(0, limit);
}

/** The same song in the library and in the play log. */
export const songKey = (t: Pick<Track, 'a' | 't'>) => `${primaryArtistKey(t.a)}|${matchKey(t.t)}`;

/** How often each song was played, from the Recently Played log. */
export function playCounts(plays: readonly Track[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of plays) {
    const k = songKey(p);
    out.set(k, (out.get(k) || 0) + 1);
  }
  return out;
}

// ------------------------------------------------------------------ listening (Recently Played)

/** A local calendar day, "2026-12-13". */
export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Days in a row with a play: the run that reaches today (or yesterday), and the longest one. */
export function streaks(days: ReadonlySet<string>, today: Date): { current: number; longest: number } {
  const sorted = [...days].sort();
  let longest = 0;
  let run = 0;
  let prev: Date | null = null;
  for (const k of sorted) {
    const [y, m, d] = k.split('-').map(Number);
    const date = new Date(y || 0, (m || 1) - 1, d || 1);
    run = prev && Math.round((date.getTime() - prev.getTime()) / 86_400_000) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = date;
  }
  let current = 0;
  const cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (!days.has(dayKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  while (days.has(dayKey(cursor))) {
    current++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return { current, longest };
}

export interface ListeningStats {
  plays: number;
  /** Plays with a known time. */
  timed: number;
  seconds: number;
  activeDays: number;
  /** Sunday first, like Date.getDay(). */
  byWeekday: number[];
  byHour: number[];
  week: { plays: number; artists: TopEntry[]; albums: TopEntry[] };
  month: { plays: number; artists: TopEntry[]; albums: TopEntry[] };
  streak: { current: number; longest: number };
}

export function listeningStats(plays: readonly Track[], now: Date = new Date()): ListeningStats {
  const byWeekday = Array.from({ length: 7 }, () => 0);
  const byHour = Array.from({ length: 24 }, () => 0);
  const days = new Set<string>();
  const nowSec = now.getTime() / 1000;
  const week: Track[] = [];
  const month: Track[] = [];
  let timed = 0;
  let seconds = 0;
  for (const p of plays) {
    seconds += p.len > 0 ? p.len : 0;
    const at = typeof p.played_at === 'number' && p.played_at > 0 ? p.played_at : 0;
    if (!at) continue;
    timed++;
    const d = new Date(at * 1000);
    byWeekday[d.getDay()] = (byWeekday[d.getDay()] || 0) + 1;
    byHour[d.getHours()] = (byHour[d.getHours()] || 0) + 1;
    days.add(dayKey(d));
    const age = nowSec - at;
    if (age >= 0 && age < 7 * 86_400) week.push(p);
    if (age >= 0 && age < 30 * 86_400) month.push(p);
  }
  return {
    plays: plays.length,
    timed,
    seconds,
    activeDays: days.size,
    byWeekday,
    byHour,
    week: { plays: week.length, artists: topBy(week, 'artist', 5), albums: topBy(week, 'album', 6) },
    month: { plays: month.length, artists: topBy(month, 'artist', 5), albums: topBy(month, 'album', 6) },
    streak: streaks(days, now),
  };
}

// ------------------------------------------------------------------ discography

export type ReleaseKind = 'Album' | 'EP' | 'Single' | 'Compilation';
export const RELEASE_KINDS: readonly ReleaseKind[] = ['Album', 'EP', 'Single', 'Compilation'];

const COMPILATION = /\b(greatest hits|best of|the very best|collection|anthology|compilation|essentials|retrospective|b-sides|rarities)\b/i;

/** What kind of release this is, from its format, title and track count. */
export function releaseKind(title: string, format: string | null | undefined, trackCount: number | null | undefined): ReleaseKind {
  const f = String(format || '').toLowerCase();
  if (/compil/.test(f) || COMPILATION.test(title)) return 'Compilation';
  if (/\bsingle\b/.test(f)) return 'Single';
  if (/\bep\b/.test(f) || /\bEP\b/.test(title)) return 'EP';
  if (/\balbum\b/.test(f)) return 'Album';
  const n = trackCount || 0;
  if (n > 0 && n <= 3) return 'Single';
  if (n > 3 && n <= 6) return 'EP';
  return 'Album';
}

export interface Release {
  key: string;
  title: string;
  year: number;
  cover: string;
  kind: ReleaseKind;
  owned: boolean;
  /** The library page for an owned release. */
  nodeId?: string;
  /** Deezer album id, for releases from the full discography. */
  deezerId?: number;
  /** For tracks filed loose under the artist (no album page): the first of them, to show in the Tracks tab. */
  trackId?: number;
  trackCount: number;
}

export const releaseKey = (title: string) => matchKey(title);

/**
 * Owned releases first known by the library, then the full discography (when it was fetched) merged in:
 * a Deezer release matching an owned title marks that one, the rest are added as not owned.
 */
export function mergeDiscography(owned: readonly Release[], full: readonly Omit<Release, 'owned'>[] | null): Release[] {
  const out = new Map<string, Release>();
  // Every owned release stays, even two with the same title (a reissue filed twice): the Tracks tab shows both
  for (const r of owned) out.set(out.has(r.key) ? `${r.key}#${r.nodeId || out.size}` : r.key, { ...r, owned: true });
  for (const r of full || []) {
    const hit = out.get(r.key);
    if (hit) {
      if (!hit.deezerId && r.deezerId) hit.deezerId = r.deezerId;
      if (!hit.year && r.year) hit.year = r.year;
      if (!hit.cover && r.cover) hit.cover = r.cover;
      continue;
    }
    out.set(r.key, { ...r, owned: false });
  }
  return [...out.values()];
}

/** Releases by kind (Album, EP, Single, Compilation), newest first in each; empty kinds left out. */
export function groupDiscography(releases: readonly Release[]): Array<{ kind: ReleaseKind; releases: Release[] }> {
  return RELEASE_KINDS.map(kind => ({
    kind,
    releases: releases.filter(r => r.kind === kind).sort((a, b) => b.year - a.year || a.title.localeCompare(b.title)),
  })).filter(g => g.releases.length > 0);
}

// ------------------------------------------------------------------ an artist's releases (Tracks and Discography share this)

export interface ArtistReleases {
  /** Albums filed under the artist, at any depth. */
  albums: LibraryNode[];
  /** Albums filed elsewhere in the library whose main artist is this artist. */
  elsewhere: LibraryNode[];
  /** Tracks filed under the artist outside any album. */
  loose: Track[];
}

/** The artist credited on most of these tracks (the same rule the Overview's top lists use). */
export const mainArtistKey = (tracks: readonly Track[]): string => primaryArtistKey(topBy(tracks, 'artist', 1)[0]?.name);

/**
 * Everything of an artist's in the library: what is filed under the artist page, plus albums filed in other
 * folders that are mainly by them. The Tracks tab lists exactly these, and Discography shows the same set.
 */
export function artistReleases(artist: LibraryNode, tree: readonly LibraryNode[]): ArtistReleases {
  const albums: LibraryNode[] = [];
  const loose: Track[] = [];
  const inside = new Set<string>();
  const walk = (n: LibraryNode, inAlbum: boolean) => {
    inside.add(n.id);
    const album = n !== artist && n.type === 'Album';
    if (album) albums.push(n);
    if (!album && !inAlbum) loose.push(...(n.tracks || []));
    for (const c of n.children || []) walk(c, inAlbum || album);
  };
  walk(artist, false);

  const key = primaryArtistKey(artist.name);
  const elsewhere: LibraryNode[] = [];
  const scan = (nodes: readonly LibraryNode[]) => {
    for (const n of nodes) {
      if (inside.has(n.id) || isSystemNode(n.id)) continue;
      if (n.type === 'Album' && n.tracks.length > 0 && key && mainArtistKey(n.tracks) === key) {
        elsewhere.push(n);
        continue;
      }
      scan(n.children || []);
    }
  };
  scan(tree);
  return { albums, elsewhere, loose };
}

/** The artist page as its Tracks tab shows it: its own contents plus the albums filed elsewhere. */
export function withElsewhere(artist: LibraryNode, elsewhere: readonly LibraryNode[]): LibraryNode {
  return elsewhere.length ? { ...artist, children: [...(artist.children || []), ...elsewhere] } : artist;
}
