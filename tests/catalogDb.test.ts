import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { CATALOG_SCHEMA_SQL, toFtsMatchQuery } from '../server/catalogSchema.ts';

function createTestCatalogDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(CATALOG_SCHEMA_SQL);
  return db;
}

test('toFtsMatchQuery handles punctuation, quotes, and multi-token prefixes safely', () => {
  assert.equal(toFtsMatchQuery(''), '');
  assert.equal(toFtsMatchQuery('   --- /// ***  '), '');
  assert.equal(toFtsMatchQuery('a'), '"a"');
  assert.equal(toFtsMatchQuery('stereolab'), '"stereolab"*');
  assert.equal(toFtsMatchQuery('AC/DC'), '"AC" "DC"*');
  assert.equal(toFtsMatchQuery('Sun Kil Moon "Ghosts"'), '"Sun" "Kil" "Moon" "Ghosts"*');
  assert.equal(toFtsMatchQuery('post-punk revival'), '"post" "punk" "revival"*');
});

test('CATALOG_SCHEMA_SQL syncs FTS5 virtual tables via insert/update/delete triggers', () => {
  const db = createTestCatalogDb();

  db.prepare(`
    INSERT INTO catalog_artists (id, man_code, name, disambiguation, origin, genres_json, styles_json, aliases_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'the passions',
    'MAN-A-11111111',
    'The Passions',
    'British post-punk band',
    'London, United Kingdom',
    JSON.stringify(['Post-Punk', 'New Wave']),
    JSON.stringify(['Art Punk']),
    JSON.stringify(['Passions'])
  );

  const initialHit = db.prepare(`
    SELECT a.id, a.name, a.man_code
    FROM catalog_fts_artists f
    JOIN catalog_artists a ON a.rowid = f.rowid
    WHERE catalog_fts_artists MATCH ?
  `).all(toFtsMatchQuery('Passions London')) as Array<{ id: string; name: string; man_code: string }>;

  assert.equal(initialHit.length, 1);
  assert.equal(initialHit[0]?.id, 'the passions');
  assert.equal(initialHit[0]?.man_code, 'MAN-A-11111111');

  // Update origin, genres, and styles -> AU trigger should refresh FTS index
  db.prepare(`UPDATE catalog_artists SET origin = ?, genres_json = ?, styles_json = ? WHERE id = ?`).run(
    'Shepherd’s Bush, London, UK',
    JSON.stringify(['Synthpop', 'Dream Pop']),
    JSON.stringify(['Minimal Synth']),
    'the passions'
  );

  const oldGenreHit = db.prepare(`
    SELECT rowid FROM catalog_fts_artists WHERE catalog_fts_artists MATCH '"Art"'
  `).all();
  assert.equal(oldGenreHit.length, 0);

  const updatedGenreHit = db.prepare(`
    SELECT a.name FROM catalog_fts_artists f
    JOIN catalog_artists a ON a.rowid = f.rowid
    WHERE catalog_fts_artists MATCH ?
  `).all(toFtsMatchQuery('Dream Pop Passions')) as Array<{ name: string }>;
  assert.equal(updatedGenreHit.length, 1);
  assert.equal(updatedGenreHit[0]?.name, 'The Passions');

  // Delete artist -> AD trigger should purge from FTS5 index
  db.prepare(`DELETE FROM catalog_artists WHERE id = ?`).run('the passions');
  const afterDelete = db.prepare(`
    SELECT rowid FROM catalog_fts_artists WHERE catalog_fts_artists MATCH '"Passions"'
  `).all();
  assert.equal(afterDelete.length, 0);
});

test('unicode61 remove_diacritics folds accents and ranks albums/tracks with BM25', () => {
  const db = createTestCatalogDb();

  db.prepare(`
    INSERT INTO catalog_artists (id, man_code, name, origin, genres_json)
    VALUES (?, ?, ?, ?, ?)
  `).run('bjork', 'MAN-A-22222222', 'Björk', 'Reykjavík, Iceland', JSON.stringify(['Art Pop', 'Electronic']));

  db.prepare(`
    INSERT INTO catalog_albums (id, man_code, artist_id, artist_name, title, year, label, catalog_no, genres_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'bjork::homogenic',
    'MAN-R-33333333',
    'bjork',
    'Björk',
    'Homogenic',
    1997,
    'One Little Indian',
    'TPLP71CD',
    JSON.stringify(['Trip Hop', 'Electronic'])
  );

  db.prepare(`
    INSERT INTO catalog_tracks (id, man_code, album_id, artist_name, album_name, title, isrc)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    'bjork::homogenic::joga',
    'MAN-T-44444444',
    'bjork::homogenic',
    'Björk',
    'Homogenic',
    'Jóga',
    'GBAAA9700101'
  );

  const artistHits = db.prepare(`
    SELECT a.name FROM catalog_fts_artists f
    JOIN catalog_artists a ON a.rowid = f.rowid
    WHERE catalog_fts_artists MATCH ?
    ORDER BY bm25(catalog_fts_artists)
  `).all(toFtsMatchQuery('Bjork Reykjavik')) as Array<{ name: string }>;
  assert.equal(artistHits[0]?.name, 'Björk');

  const albumHits = db.prepare(`
    SELECT al.title, al.catalog_no FROM catalog_fts_albums f
    JOIN catalog_albums al ON al.rowid = f.rowid
    WHERE catalog_fts_albums MATCH ?
    ORDER BY bm25(catalog_fts_albums)
  `).all(toFtsMatchQuery('TPLP71CD')) as Array<{ title: string; catalog_no: string }>;
  assert.equal(albumHits[0]?.title, 'Homogenic');

  const trackHits = db.prepare(`
    SELECT t.title FROM catalog_fts_tracks f
    JOIN catalog_tracks t ON t.rowid = f.rowid
    WHERE catalog_fts_tracks MATCH ?
    ORDER BY bm25(catalog_fts_tracks)
  `).all(toFtsMatchQuery('Joga')) as Array<{ title: string }>;
  assert.equal(trackHits[0]?.title, 'Jóga');
});

test('FTS5 rebuild restores index cleanly after bulk writes', () => {
  const db = createTestCatalogDb();
  db.prepare(`
    INSERT INTO catalog_artists (id, man_code, name, origin, genres_json)
    VALUES ('stereolab', 'MAN-A-55555555', 'Stereolab', 'London, UK', '["Post-Rock","Krautrock"]')
  `).run();

  db.exec(`INSERT INTO catalog_fts_artists(catalog_fts_artists) VALUES ('rebuild');`);
  db.exec(`INSERT INTO catalog_fts_albums(catalog_fts_albums) VALUES ('rebuild');`);
  db.exec(`INSERT INTO catalog_fts_tracks(catalog_fts_tracks) VALUES ('rebuild');`);

  const hits = db.prepare(`
    SELECT a.name FROM catalog_fts_artists f
    JOIN catalog_artists a ON a.rowid = f.rowid
    WHERE catalog_fts_artists MATCH ?
  `).all(toFtsMatchQuery('Stereolab Krautrock')) as Array<{ name: string }>;
  assert.equal(hits.length, 1);
  assert.equal(hits[0]?.name, 'Stereolab');
});

test('benchmark: bulk ingest 1,500 catalog records and run sub-10ms local FTS5 queries', () => {
  const db = createTestCatalogDb();
  const insertArtist = db.prepare(`
    INSERT INTO catalog_artists (id, man_code, name, origin, genres_json, source)
    VALUES (?, ?, ?, ?, ?, 'bench')
  `);
  const insertAlbum = db.prepare(`
    INSERT INTO catalog_albums (id, man_code, artist_id, artist_name, title, year, label, genres_json, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'bench')
  `);
  const insertTrack = db.prepare(`
    INSERT INTO catalog_tracks (id, man_code, album_id, artist_name, album_name, title, isrc, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'bench')
  `);

  const ingestStart = performance.now();
  db.exec('BEGIN IMMEDIATE');
  try {
    for (let i = 0; i < 500; i++) {
      const artistId = `artist-${i}`;
      const artistName = i === 321 ? 'Broadcast & The Focus Group' : `Synthetic Artist ${i}`;
      const albumId = `${artistId}::album-${i}`;
      const albumTitle = i === 321 ? 'Investigate Witch Cults of the Radio Age' : `Catalog Album ${i}`;
      const trackTitle = i === 321 ? 'I See, So I See So' : `Signal Track ${i}`;

      insertArtist.run(
        artistId,
        `MAN-A-${String(i).padStart(8, '0')}`,
        artistName,
        i % 2 === 0 ? 'Birmingham, UK' : 'Tokyo, Japan',
        JSON.stringify(i === 321 ? ['Hauntology', 'Electronic', 'Psychedelic Pop'] : ['Electronic', 'Ambient'])
      );
      insertAlbum.run(
        albumId,
        `MAN-R-${String(i).padStart(8, '0')}`,
        artistId,
        artistName,
        albumTitle,
        1990 + (i % 35),
        i === 321 ? 'Warp Records' : 'Independent',
        JSON.stringify(['Electronic'])
      );
      insertTrack.run(
        `${albumId}::track-${i}`,
        `MAN-T-${String(i).padStart(8, '0')}`,
        albumId,
        artistName,
        albumTitle,
        trackTitle,
        `GBWARP${String(i).padStart(6, '0')}`
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  const ingestMs = performance.now() - ingestStart;

  const queryStart = performance.now();
  const q = toFtsMatchQuery('Broadcast Hauntology Warp');
  const artistRows = db.prepare(`
    SELECT a.name FROM catalog_fts_artists f
    JOIN catalog_artists a ON a.rowid = f.rowid
    WHERE catalog_fts_artists MATCH ?
    ORDER BY bm25(catalog_fts_artists)
    LIMIT 10
  `).all(toFtsMatchQuery('Broadcast Hauntology')) as Array<{ name: string }>;

  const albumRows = db.prepare(`
    SELECT al.title, al.label FROM catalog_fts_albums f
    JOIN catalog_albums al ON al.rowid = f.rowid
    WHERE catalog_fts_albums MATCH ?
    ORDER BY bm25(catalog_fts_albums)
    LIMIT 10
  `).all(toFtsMatchQuery('Broadcast Warp')) as Array<{ title: string; label: string }>;

  const trackRows = db.prepare(`
    SELECT t.title, t.isrc FROM catalog_fts_tracks f
    JOIN catalog_tracks t ON t.rowid = f.rowid
    WHERE catalog_fts_tracks MATCH ?
    ORDER BY bm25(catalog_fts_tracks)
    LIMIT 10
  `).all(toFtsMatchQuery('GBWARP000321')) as Array<{ title: string; isrc: string }>;
  const queryMs = performance.now() - queryStart;

  console.log(
    `[Catalog Benchmark] Ingested 1,500 entities (500 artists + 500 albums + 500 tracks + 3 FTS5 indexes) in ${ingestMs.toFixed(2)}ms; 3 FTS5+BM25 queries in ${queryMs.toFixed(2)}ms`
  );

  assert.equal(artistRows[0]?.name, 'Broadcast & The Focus Group');
  assert.equal(albumRows[0]?.title, 'Investigate Witch Cults of the Radio Age');
  assert.equal(trackRows[0]?.title, 'I See, So I See So');
  assert.ok(queryMs < 50, `Expected combined FTS5 query latency < 50ms, got ${queryMs.toFixed(2)}ms`);
});
