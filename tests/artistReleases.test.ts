import { describe, expect, test } from 'bun:test';
import type { LibraryNode, Track } from '../src/types';
import { artistReleases, mergeDiscography, withElsewhere, type Release } from '../src/services/pageStats';

let nextId = 1;
const track = (a: string, al: string, extra: Partial<Track> = {}): Track =>
  ({ id: nextId++, node_id: '', t: `Song ${nextId}`, a, al, y: 2001, ...extra }) as Track;
const node = (id: string, type: LibraryNode['type'], name: string, parent: string | null, tracks: Track[] = [], children: LibraryNode[] = []): LibraryNode =>
  ({ id, parent_id: parent, type, name, sort_order: 0, children, tracks }) as LibraryNode;

describe('artistReleases', () => {
  const geogaddi = node('alb1', 'Album', 'Geogaddi', 'art', [track('Boards of Canada', 'Geogaddi'), track('Boards of Canada', 'Geogaddi')]);
  const nested = node('alb2', 'Album', 'Twoism', 'sub', [track('Boards of Canada', 'Twoism')]);
  const sub = node('sub', 'Folder', 'EPs', 'art', [track('Boards of Canada', 'Hi Scores')], [nested]);
  const artist = node('art', 'Artist', 'Boards of Canada', null, [track('Boards of Canada', 'Peel Session')], [geogaddi, sub]);
  const filedElsewhere = node('alb3', 'Album', 'Music Has the Right to Children', 'jazz', [track('Boards of Canada', 'MHTRTC'), track('Boards of Canada', 'MHTRTC')]);
  const otherArtist = node('alb4', 'Album', 'Selected Ambient Works', 'jazz', [track('Aphex Twin', 'SAW')]);
  const crate = node('jazz', 'Folder', 'Jazz Crates', null, [], [filedElsewhere, otherArtist]);
  const tree = [artist, crate];

  test('albums at any depth under the artist, loose tracks outside albums', () => {
    const r = artistReleases(artist, tree);
    expect(r.albums.map(a => a.id).sort()).toEqual(['alb1', 'alb2']);
    expect(r.loose.map(t => t.al).sort()).toEqual(['Hi Scores', 'Peel Session']);
  });

  test('albums mainly by the artist filed in other folders, and nothing by others', () => {
    expect(artistReleases(artist, tree).elsewhere.map(a => a.id)).toEqual(['alb3']);
  });

  test('the Tracks tab node adds those albums as the real nodes', () => {
    const view = withElsewhere(artist, artistReleases(artist, tree).elsewhere);
    expect(view.children.map(c => c.id)).toEqual(['alb1', 'sub', 'alb3']);
    expect(view.children[2]).toBe(filedElsewhere);
    expect(withElsewhere(artist, [])).toBe(artist);
  });

  test('a page not in the tree (Discover) only gets what the library holds elsewhere', () => {
    const discover = node('discover:artist:1', 'Artist', 'Boards of Canada', null);
    const r = artistReleases(discover, tree);
    expect(r.albums).toEqual([]);
    expect(r.elsewhere.map(a => a.id).sort()).toEqual(['alb1', 'alb2', 'alb3']);
  });

  test('system items are never scanned', () => {
    const rp = node('rp_1', 'Playlist', 'Recently Played', null, [], [node('alb9', 'Album', 'X', 'rp_1', [track('Boards of Canada', 'X')])]);
    expect(artistReleases(artist, [...tree, rp]).elsewhere.map(a => a.id)).toEqual(['alb3']);
  });
});

describe('mergeDiscography', () => {
  const owned = (key: string, nodeId: string): Release => ({ key, title: key, year: 0, cover: '', kind: 'Album', owned: true, nodeId, trackCount: 1 });
  test('two owned copies with the same title both stay, so counts match the Tracks tab', () => {
    const merged = mergeDiscography([owned('geogaddi', 'a'), owned('geogaddi', 'b')], [{ key: 'geogaddi', title: 'Geogaddi', year: 2002, cover: 'x', kind: 'Album', trackCount: 23, deezerId: 5 }]);
    expect(merged.length).toBe(2);
    expect(merged.filter(r => r.deezerId === 5).length).toBe(1);
  });
});
