import test from 'node:test';
import assert from 'node:assert/strict';
import { Database } from 'bun:sqlite';
import { COMPACT_FTS_SQL, COMPACT_INDEXES_SQL, COMPACT_TABLES_SQL } from '../server/catalogCompactSchema.ts';
import { upsertAlbum, upsertArtist, upsertTrack } from '../server/catalogWrite.ts';
import { relaxSearchQuery, searchCatalog } from '../server/catalogStore.ts';

test('relaxSearchQuery drops trailing extras and feat. credits but keeps different-recording markers', () => {
  assert.equal(relaxSearchQuery('Duke Ellington Peanut Brittle Brigade (March) (Album Version)'), 'Duke Ellington Peanut Brittle Brigade');
  assert.equal(relaxSearchQuery('Jung Kook Seven (feat. Latto)'), 'Jung Kook Seven');
  assert.equal(relaxSearchQuery('Song - Radio Edit'), 'Song');
  assert.equal(relaxSearchQuery('Song (Live at Wembley)'), 'Song (Live at Wembley)');
  assert.equal(relaxSearchQuery('Song (Remix) [Explicit]'), 'Song (Remix)');
  assert.equal(relaxSearchQuery('(Untitled)'), '(Untitled)');
});

test('a search with nothing found retries once without the extras', () => {
  const db = new Database(':memory:');
  db.exec(COMPACT_TABLES_SQL + COMPACT_INDEXES_SQL + COMPACT_FTS_SQL);
  const artist = upsertArtist(db, { name: 'Duke Ellington' }).row;
  const album = upsertAlbum(db, { title: 'Three Suites', artistId: artist.id, artistName: 'Duke Ellington', year: 1960 }).row;
  upsertTrack(db, { title: 'Peanut Brittle Brigade', artistName: 'Duke Ellington', albumId: album.id, track_no: 1, len: 200 });
  db.exec("INSERT INTO fts_albums(fts_albums) VALUES('rebuild'); INSERT INTO fts_recordings(fts_recordings) VALUES('rebuild'); INSERT INTO fts_artists(fts_artists) VALUES('rebuild');");

  const hit = searchCatalog(db, 'Duke Ellington Peanut Brittle Brigade (March) (Album Version)', 12);
  assert.equal(hit.tracks[0]?.title, 'Peanut Brittle Brigade');
  // Exact searches are untouched
  assert.equal(searchCatalog(db, 'Peanut Brittle', 12).tracks[0]?.title, 'Peanut Brittle Brigade');
  // Still nothing when there is nothing
  assert.equal(searchCatalog(db, 'Nonexistent Song (Album Version)', 12).tracks.length, 0);
});
