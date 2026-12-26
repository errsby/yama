import { describe, expect, test } from 'bun:test';
import type { GroupedAlbum, LibraryNode, ReleaseVersion, UnifiedArtistSummary, UnifiedTrackSummary } from '../src/types';
import {
  albumVersions,
  buildDestinations,
  destinationName,
  filterAlbums,
  filterArtists,
  filterDestinations,
  filterTracks,
  formatTag,
  formatVersionLabel,
  groupSlice,
  isVinylAlbum,
  moveIndex,
  pushRecent,
  ROOT_DEST_ID,
  ROOT_DEST_NAME,
  selectableItems,
  withRecentFirst,
} from '../src/components/musicSearch/logic';
import { crateIdOf, isRootDestination } from '../src/services/destinations';

const ver = (over: Partial<ReleaseVersion> = {}): ReleaseVersion => ({
  source: 'deezer',
  id: 1,
  title: 'OK Computer',
  artist: 'Radiohead',
  year: 1997,
  format: 'Album',
  catalog_no: '—',
  barcode: '—',
  country: '—',
  label: '—',
  thumb: '',
  badgeLabel: 'Standard Release',
  ...over,
});
const album = (over: Partial<GroupedAlbum> = {}): GroupedAlbum => ({
  id: 'a1',
  title: 'OK Computer',
  artist: 'Radiohead',
  thumb: '',
  originalYear: 1997,
  primaryFormat: 'Album',
  sources: ['deezer'],
  versions: [ver()],
  ...over,
});
const track = (id: number): UnifiedTrackSummary => ({ id, title: `T${id}`, artist: 'A', album: 'B', duration: 200, cover: '', preview: '' });
const artist = (name: string): UnifiedArtistSummary => ({ source: 'deezer', id: name, name, thumb: '' });

describe('filters', () => {
  const vinyl = album({ id: 'v', sources: ['musicbrainz'], versions: [ver({ format: '12" Vinyl' })] });
  const digital = album({ id: 'd' });
  const discogs = album({ id: 'g', sources: ['discogs'], versions: [ver({ format: 'CD' })] });

  test('vinyl means a Discogs result or a vinyl format', () => {
    expect(isVinylAlbum(vinyl)).toBe(true);
    expect(isVinylAlbum(discogs)).toBe(true);
    expect(isVinylAlbum(digital)).toBe(false);
  });

  test('each filter shows only its kinds', () => {
    const albums = [vinyl, digital, discogs];
    expect(filterAlbums(albums, 'all')).toHaveLength(3);
    expect(filterAlbums(albums, 'vinyl').map(a => a.id)).toEqual(['v', 'g']);
    expect(filterAlbums(albums, 'digital').map(a => a.id)).toEqual(['d']);
    expect(filterAlbums(albums, 'tracks')).toEqual([]);
    expect(filterTracks([track(1)], 'albums')).toEqual([]);
    expect(filterTracks([track(1)], 'digital')).toHaveLength(1);
    expect(filterArtists([artist('X')], 'digital')).toEqual([]);
    expect(filterArtists([artist('X')], 'artists')).toHaveLength(1);
  });

  test('"All" shows a few of each, a filter shows everything', () => {
    const list = Array.from({ length: 10 }, (_, i) => track(i));
    expect(groupSlice(list, 'all', 'tracks')).toEqual({ shown: list.slice(0, 6), more: 4 });
    expect(groupSlice(list, 'tracks', 'tracks')).toEqual({ shown: list, more: 0 });
  });
});

describe('keyboard list', () => {
  test('tracks, then albums, then artists, in drawn order', () => {
    const items = selectableItems([track(1)], [album({ id: '' })], [artist('Z')]);
    expect(items.map(i => `${i.type}:${i.id}`)).toEqual(['track:1', 'album:album-0', 'artist:Z']);
  });

  test('moving wraps at both ends', () => {
    expect(moveIndex(0, -1, 3)).toBe(2);
    expect(moveIndex(2, 1, 3)).toBe(0);
    expect(moveIndex(1, 1, 3)).toBe(2);
    expect(moveIndex(5, 1, 0)).toBe(0);
  });
});

describe('versions and tags', () => {
  test('an album without versions gets one made from itself', () => {
    const v = albumVersions(album({ versions: [] }), 0);
    expect(v).toHaveLength(1);
    expect(v[0]!.title).toBe('OK Computer');
    expect(v[0]!.year).toBe(1997);
  });

  test('labels drop platform names and fall back to format · year · country · tracks', () => {
    expect(formatVersionLabel(ver({ badgeLabel: 'Deezer · Deluxe Edition' }))).toBe('Deluxe Edition');
    expect(formatVersionLabel(ver({ country: 'UK', track_count: 12 }))).toBe('Album · 1997 · UK · 12 tracks');
  });

  test('format tags', () => {
    expect(formatTag('2xLP')).toBe('Vinyl');
    expect(formatTag('CD, Album')).toBe('CD');
    expect(formatTag('Cassette')).toBe('Tape');
    expect(formatTag('')).toBe('Digital');
  });
});

describe('destinations', () => {
  const node = (id: string, name: string, extra: Partial<LibraryNode> = {}): LibraryNode =>
    ({ id, parent_id: null, type: 'Folder', name, sort_order: 0, children: [], tracks: [], ...extra }) as LibraryNode;
  const parent = node('p', 'Electronic', { category: 'Genres' });
  const child = node('c', 'IDM', { type: 'Playlist', parent_id: 'p' });
  const paths: Record<string, LibraryNode[]> = { p: [parent], c: [parent, child] };
  const list = buildDestinations([parent, child], id => paths[id] || null);

  test('root first, then crates with their parent path and category', () => {
    expect(list[0]).toMatchObject({ id: ROOT_DEST_ID, name: ROOT_DEST_NAME });
    expect(list[1]).toMatchObject({ id: 'p', path: '', category: 'Genres' });
    expect(list[2]).toMatchObject({ id: 'c', path: 'Electronic', type: 'Playlist' });
  });

  test('filters by name, path, type or category', () => {
    expect(filterDestinations(list, 'idm').map(d => d.id)).toEqual(['c']);
    expect(filterDestinations(list, 'electronic').map(d => d.id)).toEqual(['p', 'c']);
    expect(filterDestinations(list, 'genres').map(d => d.id)).toEqual(['p']);
    expect(filterDestinations(list, '')).toHaveLength(3);
  });

  test('names, with root and unknown ids', () => {
    expect(destinationName('c', list)).toBe('IDM');
    expect(destinationName('root', list)).toBe(ROOT_DEST_NAME);
    expect(destinationName('gone', list)).toBe('Selected crate');
  });

  test('the library root, by any of its names, is not a crate', () => {
    for (const id of ['', null, undefined, 'root', ROOT_DEST_ID]) {
      expect(isRootDestination(id)).toBe(true);
      expect(crateIdOf(id)).toBeNull();
    }
    expect(isRootDestination('p')).toBe(false);
    expect(crateIdOf('p')).toBe('p');
  });

  test('recent crates come first, without repeats; missing ones are skipped', () => {
    const { recent, rest } = withRecentFirst(list, ['c', 'gone']);
    expect(recent.map(d => d.id)).toEqual(['c']);
    expect(rest.map(d => d.id)).toEqual([ROOT_DEST_ID, 'p']);
  });

  test('recent lists keep the newest first, case-insensitively unique, capped', () => {
    expect(pushRecent(['b', 'a'], 'A')).toEqual(['A', 'b']);
    expect(pushRecent(['1', '2', '3'], '4', 3)).toEqual(['4', '1', '2']);
    expect(pushRecent(['x'], '  ')).toEqual(['x']);
  });
});
