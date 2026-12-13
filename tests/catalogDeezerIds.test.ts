import test from 'node:test';
import assert from 'node:assert/strict';
import { Database } from 'bun:sqlite';
import { COMPACT_FTS_SQL, COMPACT_INDEXES_SQL, COMPACT_TABLES_SQL } from '../server/catalogCompactSchema.ts';
import { upsertAlbum, upsertArtist, upsertTrack } from '../server/catalogWrite.ts';
import { readAlbum, readDiscoverArtist, searchCatalog, setPublicIdStyle } from '../server/catalogStore.ts';

const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

test('every edition keeps its own Deezer track id, and readers hand the player deezer-<id>', () => {
  setPublicIdStyle('deezer');
  const db = new Database(':memory:');
  db.exec(COMPACT_TABLES_SQL + COMPACT_INDEXES_SQL + COMPACT_FTS_SQL);
  const artist = upsertArtist(db, { name: 'A.R. Kane', mbid: UUID(1), deezerId: 5001 }).row;
  const lp = upsertAlbum(db, { title: 'Up Home', artistId: artist.id, artistName: 'A.R. Kane', year: 1988, mbid: UUID(11), deezerId: 7001 }).row;
  const comp = upsertAlbum(db, { title: 'Up Home Collected', artistId: artist.id, artistName: 'A.R. Kane', year: 2023, deezerId: 7002 }).row;

  const rec = upsertTrack(db, { title: 'W.O.G.S.', artistName: 'A.R. Kane', albumId: lp.id, track_no: 1, len: 256, mbid: UUID(21), deezerId: 111 }).row;
  // Same recording on a compilation, a different Deezer upload
  const again = upsertTrack(db, { title: 'W.O.G.S.', artistName: 'A.R. Kane', albumId: comp.id, track_no: 3, len: 256, deezerId: 222 });
  assert.equal(again.inserted, false);
  assert.equal(again.row.id, rec.id);
  assert.equal((db.query('SELECT deezer_id FROM recordings WHERE id = ?').get(rec.id) as any).deezer_id, 111); // never overwritten
  assert.equal((db.query('SELECT deezer_id FROM album_tracks WHERE album = ?').get(comp.id) as any).deezer_id, 222);
  assert.equal((db.query('SELECT deezer_id FROM album_tracks WHERE album = ?').get(lp.id) as any).deezer_id, null); // same as the recording

  // A track with no Deezer id of its own anywhere takes the one it is given
  const other = upsertTrack(db, { title: 'Baby Milk Snatcher', artistName: 'A.R. Kane', albumId: comp.id, track_no: 4, len: 300 }).row;
  upsertTrack(db, { title: 'Baby Milk Snatcher', artistName: 'A.R. Kane', albumId: comp.id, deezerId: 333 });
  assert.equal((db.query('SELECT deezer_id FROM recordings WHERE id = ?').get(other.id) as any).deezer_id, 333);

  const lpOut = readAlbum(db, String(lp.deezer_id))!;
  const compOut = readAlbum(db, String(comp.deezer_id))!;
  assert.equal(lpOut.tracks[0]?.mbid, 'deezer-111');
  assert.equal(compOut.tracks.find(t => t.title === 'W.O.G.S.')?.mbid, 'deezer-222');
  assert.equal(compOut.tracks.find(t => t.title === 'Baby Milk Snatcher')?.mbid, 'deezer-333');
  assert.equal(compOut.deezerId, 7002);

  const found = searchCatalog(db, 'W.O.G.S. kane', 5);
  const hit = found.tracks[0]!;
  assert.equal(hit.id, 111);
  assert.equal(hit.mbid, 'deezer-111');
  assert.equal(hit.albumId, 7001);
  assert.equal(searchCatalog(db, 'A.R. Kane', 5).artists[0]?.id, 5001);

  const discover = readDiscoverArtist(db, 'A.R. Kane')!;
  assert.equal(discover.id, 5001);
  assert.ok(discover.topTracks.every(t => t.mbid.startsWith('deezer-')));
  assert.deepEqual(discover.albums.map(a => a.id).sort(), [7001, 7002]);
});
