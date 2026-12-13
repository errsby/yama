/**
 * Pure helpers for the Music Search sidebar (the A / S / ⌘I slider): filtering, the keyboard list, version
 * labels and the destination picker's list. No React and no network here, so it is all unit tested.
 */
import type { GroupedAlbum, LibraryNode, ReleaseVersion, UnifiedArtistSummary, UnifiedTrackSummary } from '../../types';

export type FilterCategory = 'all' | 'tracks' | 'albums' | 'vinyl' | 'digital' | 'artists';

/** How many of each kind the "All" view shows before "See all". */
export const ALL_LIMITS = { tracks: 6, albums: 5, artists: 4 } as const;

const VINYL_RE = /vinyl|lp\b|12"|7"|10"/i;

export const isVinylAlbum = (a: GroupedAlbum | null | undefined): boolean =>
  Boolean(a) && ((a!.sources || []).includes('discogs') || (a!.versions || []).some(v => VINYL_RE.test(v?.format || '')));

export const isDigitalAlbum = (a: GroupedAlbum | null | undefined): boolean => Boolean(a) && (a!.sources || []).includes('deezer');

export function filterAlbums(albums: readonly GroupedAlbum[] | null | undefined, filter: FilterCategory): GroupedAlbum[] {
  const list = (albums || []).filter(Boolean);
  if (filter === 'tracks' || filter === 'artists') return [];
  if (filter === 'vinyl') return list.filter(isVinylAlbum);
  if (filter === 'digital') return list.filter(isDigitalAlbum);
  return list;
}

export function filterTracks(tracks: readonly UnifiedTrackSummary[] | null | undefined, filter: FilterCategory): UnifiedTrackSummary[] {
  if (filter === 'albums' || filter === 'artists' || filter === 'vinyl') return [];
  return (tracks || []).filter(Boolean);
}

export function filterArtists(artists: readonly UnifiedArtistSummary[] | null | undefined, filter: FilterCategory): UnifiedArtistSummary[] {
  if (filter === 'all' || filter === 'artists') return (artists || []).filter(Boolean);
  return [];
}

/** What a group shows: everything in its own filter, the first few in "All". */
export function groupSlice<T>(list: readonly T[], filter: FilterCategory, kind: keyof typeof ALL_LIMITS): { shown: T[]; more: number } {
  if (filter !== 'all') return { shown: [...list], more: 0 };
  const limit = ALL_LIMITS[kind];
  return { shown: list.slice(0, limit), more: Math.max(0, list.length - limit) };
}

export type SelectableItem =
  | { type: 'track'; id: string | number; data: UnifiedTrackSummary }
  | { type: 'album'; id: string; data: GroupedAlbum }
  | { type: 'artist'; id: string; data: UnifiedArtistSummary };

/** The rows ↑↓ moves through, in the order they are drawn. */
export function selectableItems(tracks: readonly UnifiedTrackSummary[], albums: readonly GroupedAlbum[], artists: readonly UnifiedArtistSummary[]): SelectableItem[] {
  return [
    ...tracks.map(t => ({ type: 'track' as const, id: t.id, data: t })),
    ...albums.map((a, i) => ({ type: 'album' as const, id: albumKey(a, i), data: a })),
    ...artists.map(a => ({ type: 'artist' as const, id: a.name || 'Unknown Artist', data: a })),
  ];
}

export const albumKey = (a: GroupedAlbum, idx: number) => a.id || `album-${idx}`;

/** Wraps at both ends; an empty list stays at 0. */
export const moveIndex = (index: number, delta: number, length: number): number => (length <= 0 ? 0 : (((index + delta) % length) + length) % length);

/** An album's versions, or one made from the album itself when the search gave none. */
export function albumVersions(album: GroupedAlbum, idx: number): ReleaseVersion[] {
  if (Array.isArray(album.versions) && album.versions.length > 0) return album.versions;
  return [
    {
      source: (album.sources?.[0] || 'deezer') as ReleaseVersion['source'],
      id: albumKey(album, idx),
      title: album.title || 'Untitled Album',
      artist: album.artist || 'Unknown Artist',
      year: album.originalYear || 0,
      format: album.primaryFormat || 'Album',
      catalog_no: '—',
      barcode: '—',
      country: '—',
      label: '—',
      thumb: album.thumb || '',
      badgeLabel: album.title || 'Standard Release',
    } as ReleaseVersion,
  ];
}

/** A version's label without the platform's name. */
export function formatVersionLabel(ver: ReleaseVersion): string {
  const label = (ver.badgeLabel || '').replace(/^(deezer|discogs|musicbrainz)\s*[·-]\s*/i, '');
  if (label && label !== 'Standard Release' && label !== 'Standard Version') return label;
  const parts: string[] = [];
  if (ver.format) parts.push(ver.format);
  if (ver.year && ver.year > 0) parts.push(String(ver.year));
  if (ver.country && ver.country !== '—') parts.push(ver.country);
  if (ver.track_count && ver.track_count > 0) parts.push(`${ver.track_count} tracks`);
  return parts.length > 0 ? parts.join(' · ') : 'Standard Edition';
}

/** A neutral format tag: Vinyl, CD, Tape or Digital. */
export function formatTag(format: string | null | undefined): 'Vinyl' | 'CD' | 'Tape' | 'Digital' {
  const f = (format || '').toLowerCase();
  if (VINYL_RE.test(f)) return 'Vinyl';
  if (f.includes('cd')) return 'CD';
  if (f.includes('cassette')) return 'Tape';
  return 'Digital';
}

export const ROOT_DEST_ID = 'uncategorized';
export const ROOT_DEST_NAME = 'Library root';

export interface Destination {
  id: string;
  name: string;
  path: string;
  type: string;
  category?: string;
}

const isRoot = (id: string | null | undefined) => !id || id === ROOT_DEST_ID || id === 'root';

/** Every crate a search result can go into, root first. `pathOf` gives a node's ancestors and itself. */
export function buildDestinations(containers: readonly LibraryNode[], pathOf: (id: string) => LibraryNode[] | null): Destination[] {
  return [
    { id: ROOT_DEST_ID, name: ROOT_DEST_NAME, path: '', type: 'Folder' },
    ...containers.map(c => {
      const path = pathOf(c.id);
      return {
        id: c.id,
        name: c.name,
        path: path && path.length > 1 ? path.slice(0, -1).map(p => p.name).join(' / ') : '',
        type: c.type || 'Folder',
        ...(c.category ? { category: c.category } : {}),
      };
    }),
  ];
}

/** Type-to-filter over name, path, type and category. */
export function filterDestinations(list: readonly Destination[], query: string): Destination[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...list];
  return list.filter(d => [d.name, d.path, d.type, d.category || ''].some(s => s.toLowerCase().includes(q)));
}

export const destinationName = (id: string, list: readonly Destination[]): string =>
  isRoot(id) ? ROOT_DEST_NAME : list.find(d => d.id === id)?.name || 'Selected crate';

/** Recently used destinations first (most recent first), the rest after, no repeats. */
export function withRecentFirst(list: readonly Destination[], recentIds: readonly string[]): { recent: Destination[]; rest: Destination[] } {
  const byId = new Map(list.map(d => [d.id, d]));
  const recent = recentIds.map(id => byId.get(id)).filter((d): d is Destination => Boolean(d));
  const taken = new Set(recent.map(d => d.id));
  return { recent, rest: list.filter(d => !taken.has(d.id)) };
}

/** Pushes a value to the front of a short most-recent list. */
export const pushRecent = (list: readonly string[], value: string, max = 5): string[] =>
  value.trim() ? [value, ...list.filter(v => v.toLowerCase() !== value.toLowerCase())].slice(0, max) : [...list];
