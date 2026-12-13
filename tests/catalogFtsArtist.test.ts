import test from 'node:test';
import assert from 'node:assert/strict';
import { Database } from 'bun:sqlite';
import { COMPACT_FTS_SQL, COMPACT_INDEXES_SQL, COMPACT_TABLES_SQL } from '../server/catalogCompactSchema.ts';
import { deleteCatalogRow, setAlbumArtist, setColumns, upsertAlbum, upsertArtist, upsertTrack } from '../server/catalogWrite.ts';
import { searchCatalog } from '../server/catalogStore.ts';

function setup() {
  const db = new Database(':memory:');
  db.exec(COMPACT_TABLES_SQL + COMPACT_INDEXES_SQL + COMPACT_FTS_SQL);
  const rxk = upsertArtist(db, { name: 'RXKNephew' }).row;
  // Credited differently from the artist's own name: the credit line is kept on the album
  const blockList = upsertAlbum(db, { title: 'Block List', artistId: rxk.id, artistName: 'RXK NEPHEW', year: 2021 }).row;
  upsertTrack(db, { title: 'Critical', artistName: 'RXK NEPHEW', albumId: blockList.id, track_no: 1, len: 120 });
  const radiohead = upsertArtist(db, { name: 'Radiohead' }).row;
  const okc = upsertAlbum(db, { title: 'OK Computer', artistId: radiohead.id, artistName: 'Radiohead', year: 1997 }).row;
  upsertTrack(db, { title: 'Karma Police', artistName: 'Radiohead', albumId: okc.id, track_no: 6, len: 264 });
  return { db, rxk: rxk.id as number, blockList: blockList.id as number, radiohead: radiohead.id as number, okc: okc.id as number };
}

/** FTS5 compares the whole index with its source view; any drift throws. */
function assertIndexMatchesViews(db: Database) {
  for (const t of ['fts_artists', 'fts_albums', 'fts_recordings']) db.exec(`INSERT INTO ${t}(${t}, rank) VALUES('integrity-check', 1)`);
}

test("albums and tracks are found by the main artist's name as well as their credit", () => {
  const { db } = setup();
  assert.equal(searchCatalog(db, 'RXKNephew Block List', 12).albums[0]?.title, 'Block List');
  assert.equal(searchCatalog(db, 'RXK NEPHEW Block List', 12).albums[0]?.title, 'Block List');
  assert.equal(searchCatalog(db, 'RXKNephew Critical', 12).tracks[0]?.title, 'Critical');
  assert.equal(searchCatalog(db, 'Radiohead OK Computer', 12).albums[0]?.title, 'OK Computer');
  assert.equal(searchCatalog(db, 'Radiohead Karma Police', 12).tracks[0]?.title, 'Karma Police');
  assertIndexMatchesViews(db);
  // A full rebuild gives the same index as the incremental writes
  db.exec("INSERT INTO fts_albums(fts_albums) VALUES('rebuild'); INSERT INTO fts_recordings(fts_recordings) VALUES('rebuild');");
  assert.equal(searchCatalog(db, 'RXKNephew Critical', 12).tracks[0]?.title, 'Critical');
  assertIndexMatchesViews(db);
});

test("renaming an artist re-indexes its albums' and recordings' text", () => {
  const { db, rxk } = setup();
  setColumns(db, 'artists', rxk, { name: 'Nephew Prime' });
  assertIndexMatchesViews(db);
  assert.equal(searchCatalog(db, 'Nephew Prime Block List', 12).albums[0]?.title, 'Block List');
  assert.equal(searchCatalog(db, 'Prime Critical', 12).tracks[0]?.title, 'Critical');
  assert.equal(searchCatalog(db, 'RXKNephew Block List', 12).albums.length, 0);
});

test("changing a release's credit or artist re-indexes the recordings that show it", () => {
  const { db, blockList, radiohead, rxk } = setup();
  setColumns(db, 'albums', blockList, { credit: 'R X K' });
  assertIndexMatchesViews(db);
  setAlbumArtist(db, blockList, radiohead);
  assertIndexMatchesViews(db);
  setAlbumArtist(db, blockList, rxk);
  assertIndexMatchesViews(db);
  // Credit edits move their recordings too
  const credit = (db.query("SELECT id FROM credits WHERE name = 'RXK NEPHEW'").get() as { id: number }).id;
  setColumns(db, 'credits', credit, { name: 'RXK Nephew Official' });
  assertIndexMatchesViews(db);
});

test('deleting an album or an artist leaves the index matching the views', () => {
  const a = setup();
  deleteCatalogRow(a.db, 'albums', a.blockList);
  assertIndexMatchesViews(a.db);
  assert.equal(searchCatalog(a.db, 'Block List', 12).albums.length, 0);
  const b = setup();
  deleteCatalogRow(b.db, 'artists', b.rxk);
  assertIndexMatchesViews(b.db);
  // The album keeps its credit line and stays findable by it
  assert.equal(searchCatalog(b.db, 'RXK NEPHEW Block List', 12).albums[0]?.title, 'Block List');
  deleteCatalogRow(b.db, 'artists', b.radiohead);
  assertIndexMatchesViews(b.db);
  assert.equal(searchCatalog(b.db, 'Radiohead OK Computer', 12).albums[0]?.title, 'OK Computer');
});
