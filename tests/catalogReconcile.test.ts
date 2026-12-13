import test from 'node:test';
import assert from 'node:assert/strict';
import { Database } from 'bun:sqlite';
import { COMPACT_FTS_SQL, COMPACT_INDEXES_SQL, COMPACT_TABLES_SQL } from '../server/catalogCompactSchema.ts';
import { mbidBlob, termValue, upsertAlbum, upsertArtist, upsertTrack } from '../server/catalogWrite.ts';
import { coverUrl } from '../server/catalogStore.ts';
import {
  baseTitle,
  isSameArtist,
  matchAlbum,
  reconcileArtist,
  ENRICHED_MATCHED,
  type DeezerArtistLike,
  type ReconcileSources,
} from '../server/importers/catalogReconcile.ts';

const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function setup() {
  const db = new Database(':memory:');
  db.exec(COMPACT_TABLES_SQL + COMPACT_INDEXES_SQL + COMPACT_FTS_SQL);
  const artist = upsertArtist(db, { name: 'Radiohead', mbid: UUID(1), genres: ['art rock'], wikidataId: 'Q1', origin: 'Abingdon' }).row;
  const okc = upsertAlbum(db, { title: 'OK Computer', artistId: artist.id, artistName: 'Radiohead', year: 1997, record_type: 'album', label: 'Parlophone', track_count: 1, mbid: UUID(11) }).row;
  upsertAlbum(db, { title: 'Kid A', artistId: artist.id, artistName: 'Radiohead', year: 2000, record_type: 'album', mbid: UUID(12) });
  upsertTrack(db, { title: 'Karma Police', artistName: 'Radiohead', albumId: okc.id, track_no: 6, len: 264, mbid: UUID(21) });
  return { db, artistId: artist.id as number };
}

const deezerRadiohead: DeezerArtistLike = {
  id: 399,
  name: 'Radiohead',
  picture: 'dz-photo',
  nb_fan: 10,
  albums: [
    { id: 12, title: 'OK Computer (Deluxe Edition)', year: 2017, format: 'ALBUM', thumb: 'dz-okc-deluxe' },
    { id: 11, title: 'OK Computer', year: 2016, format: 'ALBUM', thumb: 'dz-okc' },
    { id: 13, title: 'Kid A', year: 2000, format: 'ALBUM', thumb: 'dz-kida' },
    { id: 14, title: 'Ill Wind', year: 2019, format: 'SINGLE', thumb: 'dz-ill' },
  ],
  topTracks: [{ id: 501, title: 'Karma Police', artistId: 399, albumId: 11, duration: 264, isrc: 'GB1', cover: 'x' }],
};

function sources(over: Partial<ReconcileSources> = {}): ReconcileSources {
  return {
    searchDeezerArtists: async () => [{ id: 399, name: 'Radiohead' }],
    fetchDeezerArtist: async () => deezerRadiohead,
    fetchDeezerAlbum: async id => ({
      label: 'XL',
      barcode: `bc${id}`,
      tracks: id === 13 ? [{ id: 601, title: 'Idioteque', duration: 309 }] : id === 14 ? [{ id: 701, title: 'Ill Wind', duration: 254 }] : [],
    }),
    fetchProfile: async () => ({ name: 'Radiohead', bio: 'English rock band', genres: ['pop'], socials: [] }),
    ...over,
  };
}

test('reconcileArtist keeps MusicBrainz values, fills blanks on mb rows, and adds only what MB lacks', async () => {
  const { db, artistId } = setup();
  const res = await reconcileArtist(db, artistId, sources(), { albumDetailsLimit: 10 });
  const one = (sql: string, ...args: any[]) => db.query(sql).get(...args) as any;

  const artist = one('SELECT * FROM artists WHERE id = ?', artistId);
  assert.equal(artist.bio, 'English rock band');
  assert.equal(artist.picture, 'dz-photo');
  assert.equal(artist.deezer_id, 399);
  assert.equal(termValue(db, artist.genres), '["art rock"]'); // MB wins
  assert.equal(artist.enriched, ENRICHED_MATCHED);
  assert.equal(one('SELECT COUNT(*) AS c FROM artists').c, 1);

  const okc = one('SELECT * FROM albums WHERE mbid = ?', mbidBlob(UUID(11)));
  assert.equal(okc.deezer_id, 11); // plain edition, not the deluxe one
  assert.equal(Math.floor(okc.date / 10000), 1997);
  assert.equal(termValue(db, okc.label), 'Parlophone');
  assert.equal(coverUrl(okc.cover, okc.mbid), 'dz-okc');

  const kidA = one('SELECT * FROM albums WHERE mbid = ?', mbidBlob(UUID(12)));
  assert.equal(coverUrl(kidA.cover, kidA.mbid), 'dz-kida');
  assert.equal(termValue(db, kidA.label), 'XL');

  const karma = one('SELECT * FROM recordings WHERE mbid = ?', mbidBlob(UUID(21)));
  assert.equal(karma.deezer_id, 501);
  assert.equal(karma.isrc, 'GB1');
  const idioteque = one("SELECT * FROM recordings WHERE title = 'Idioteque'");
  assert.equal(idioteque.album, kidA.id);
  assert.ok(one('SELECT 1 AS x FROM album_tracks WHERE album = ? AND recording = ?', kidA.id, idioteque.id));

  assert.equal(one("SELECT artist FROM albums WHERE title = 'Ill Wind'").artist, artistId);
  // MB's two, the single MB lacked, and the deluxe edition as its own release
  assert.equal(one('SELECT COUNT(*) AS c FROM albums').c, 4);
  assert.deepEqual([res.albumsAdded, res.tracksAdded, res.deezerMatched], [2, 2, true]);
  // Search finds what was added
  assert.equal(one("SELECT COUNT(*) AS c FROM fts_recordings WHERE fts_recordings MATCH 'idioteque'").c, 1);

  // Running again changes nothing
  const again = await reconcileArtist(db, artistId, sources(), { albumDetailsLimit: 10 });
  assert.deepEqual([again.albumsAdded, again.tracksAdded, again.rowsFilled], [0, 0, 0]);
});

test('reconcileArtist rejects a Deezer namesake and leaves failed artists unfinished', async () => {
  const { db, artistId } = setup();
  const namesake = { ...deezerRadiohead, albums: [{ id: 99, title: 'Something Else', year: 2020, format: 'ALBUM' }] };
  const res = await reconcileArtist(db, artistId, sources({ fetchDeezerArtist: async () => namesake }), { albumDetailsLimit: 10 });
  assert.equal(res.deezerMatched, false);
  assert.equal(res.albumsAdded, 0);
  assert.equal((db.query('SELECT picture FROM artists').get() as any).picture, null);

  const second = setup();
  const limited = sources({
    fetchDeezerArtist: async () => {
      throw new Error('Deezer rate limit');
    },
  });
  await assert.rejects(reconcileArtist(second.db, second.artistId, limited, { albumDetailsLimit: 10 }));
  assert.equal((second.db.query('SELECT enriched FROM artists').get() as any).enriched, null);
});

test('title, album and namesake matching', () => {
  assert.equal(baseTitle('OK Computer (Deluxe Edition) [Remastered]'), 'ok computer');
  assert.equal(baseTitle('Kid A - Remastered 2011'), 'kid a');
  assert.equal(baseTitle('Creep (Acoustic)'), 'creep acoustic'); // a different recording
  assert.equal(baseTitle('Song (Live - Remastered)'), 'song live remastered');
  assert.equal(baseTitle('Don’t Stop'), baseTitle("Don't Stop"));

  const weezer = [
    { id: '1', title: 'Weezer', year: 1994, record_type: 'album' },
    { id: '2', title: 'Weezer', year: 2001, record_type: 'album' },
  ];
  const pick = matchAlbum(weezer, { id: 1, title: 'Weezer', year: 2001, format: 'ALBUM' });
  assert.equal(pick && pick !== 'ambiguous' && pick.row.id, '2');
  assert.equal(matchAlbum(weezer, { id: 1, title: 'Weezer', year: 2016, format: 'ALBUM' }), 'ambiguous');
  assert.equal(matchAlbum(weezer, { id: 1, title: 'Weezer', format: 'SINGLE' }), null);

  const dz = { id: 1, name: 'X', topTracks: [], albums: [{ id: 1, title: 'Home' }] };
  const mb = [{ title: 'Home' }, { title: 'Away' }];
  assert.equal(isSameArtist(mb, 1, dz), true);
  assert.equal(isSameArtist(mb, 4, dz), false); // one shared title is not proof among namesakes
  assert.equal(isSameArtist([], 2, dz), false);
});
