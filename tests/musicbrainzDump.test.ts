import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { CATALOG_SCHEMA_SQL, toFtsMatchQuery } from '../server/catalogSchema.ts';
import {
  extractLatestMbVersion,
  ingestMbArchiveFile,
  ingestMbJsonLineStream,
  mapMbArtistRecord,
  mapMbRecordingRecord,
  mapMbReleaseBundle,
  mapMbReleaseGroupRecord,
  type MbBulkDbAdapter,
} from '../server/importers/musicbrainzDump.ts';

function createNodeBulkAdapter(db: DatabaseSync): MbBulkDbAdapter {
  return {
    exec(sql: string) {
      db.exec(sql);
    },
    runBatch(sql: string, rows: any[][]) {
      const stmt = db.prepare(sql);
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const params of rows) {
          stmt.run(...params);
        }
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

test('extractLatestMbVersion parses plain LATEST text, latest-is marker, and directory HTML timestamps', () => {
  assert.equal(extractLatestMbVersion('20261206-001001\n'), '20261206-001001');
  assert.equal(
    extractLatestMbVersion('<a href="latest-is-20261203-001001">latest-is-20261203-001001</a>'),
    '20261203-001001'
  );
  assert.equal(
    extractLatestMbVersion(`
      <a href="20261129-001001/">20261129-001001/</a>
      <a href="20261206-001001/">20261206-001001/</a>
    `),
    '20261206-001001'
  );
  assert.equal(extractLatestMbVersion('<html><body>No dumps</body></html>'), null);
});

test('MusicBrainz mappers extract origin, disambiguation, relations, Cover Art URLs, and ISRCs accurately', () => {
  const artist = mapMbArtistRecord({
    id: '11111111-1111-4111-8111-111111111111',
    name: 'The Passions',
    'sort-name': 'Passions, The',
    type: 'Group',
    disambiguation: 'British post-punk band',
    country: 'GB',
    'begin-area': { name: 'London' },
    area: { name: 'United Kingdom' },
    'life-span': { begin: '1978', end: '1983', ended: true },
    genres: [{ name: 'post-punk', count: 14 }, { name: 'new wave', count: 9 }],
    aliases: [{ name: 'Passions' }],
    relations: [
      { type: 'wikidata', url: { resource: 'https://www.wikidata.org/wiki/Q7756284' } },
      { type: 'discogs', url: { resource: 'https://www.discogs.com/artist/138804' } },
      { type: 'wikipedia', url: { resource: 'https://en.wikipedia.org/wiki/The_Passions_(British_band)' } },
      { type: 'rateyourmusic', url: { resource: 'https://rateyourmusic.com/artist/the_passions_f1' } },
      { type: 'member of band', direction: 'backward', artist: { name: 'Barbara Gogan' }, attributes: ['vocals', 'guitar'] },
    ],
  });

  assert.ok(artist);
  assert.equal(artist.id, 'mb:11111111-1111-4111-8111-111111111111');
  assert.equal(artist.disambiguation, 'British post-punk band');
  assert.equal(artist.origin, 'London, United Kingdom');
  assert.equal(artist.years_active, '1978–1983');
  assert.equal(artist.wikidata_id, 'Q7756284');
  assert.equal(artist.discogs_id, 138804);
  assert.equal(artist.wikipedia_url, 'https://en.wikipedia.org/wiki/The_Passions_(British_band)');
  assert.ok(artist.rym_url.includes('rateyourmusic.com'));
  assert.deepEqual(JSON.parse(artist.genres_json), ['post-punk', 'new wave']);
  assert.equal(JSON.parse(artist.members_json)[0].name, 'Barbara Gogan');

  const rg = mapMbReleaseGroupRecord({
    id: '22222222-2222-4222-8222-222222222222',
    title: "Thirty Thousand Feet Over China",
    'primary-type': 'Album',
    'secondary-types': [],
    'first-release-date': '1981-08-01',
    'artist-credit': [{ name: 'The Passions', artist: { id: '11111111-1111-4111-8111-111111111111', name: 'The Passions' } }],
    genres: [{ name: 'post-punk', count: 8 }],
  });

  assert.ok(rg);
  assert.equal(rg.year, 1981);
  assert.equal(rg.artist_name, 'The Passions');
  assert.equal(rg.cover_url, 'https://coverartarchive.org/release-group/22222222-2222-4222-8222-222222222222/front-250');

  const rec = mapMbRecordingRecord({
    id: '33333333-3333-4333-8333-333333333333',
    title: "I'm in Love with a German Film Star",
    length: 241000,
    isrcs: ['GBF088100010'],
    'first-release-date': '1981',
    'artist-credit': [{ name: 'The Passions', artist: { id: '11111111-1111-4111-8111-111111111111', name: 'The Passions' } }],
    releases: [{ id: '44444444-4444-4444-8444-444444444444', title: 'Thirty Thousand Feet Over China' }],
  });

  assert.ok(rec);
  assert.equal(rec.len, 241);
  assert.equal(rec.isrc, 'GBF088100010');
  assert.equal(rec.album_name, 'Thirty Thousand Feet Over China');
});

test('ingestMbJsonLineStream handles homonyms cleanly, prunes sparse library stubs, and rebuilds FTS5 triggers', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(CATALOG_SCHEMA_SQL);

  // Pre-seed a sparse library-seed stub AND a curator-manual artist
  db.prepare(`INSERT INTO catalog_artists (id, man_code, name, source) VALUES ('the passions', 'MAN-A-00000001', 'The Passions', 'library-seed')`).run();
  db.prepare(`INSERT INTO catalog_artists (id, man_code, name, bio, source) VALUES ('custom local artist', 'MAN-A-00000002', 'Custom Local Artist', 'User curated note', 'curator-manual')`).run();

  const jsonlPayload = [
    'NOTICE_NOT_JSON_LINE',
    JSON.stringify({
      id: '11111111-1111-4111-8111-111111111111',
      name: 'The Passions',
      disambiguation: 'British post-punk band',
      area: { name: 'United Kingdom' },
      genres: [{ name: 'post-punk', count: 12 }],
    }),
    JSON.stringify({
      id: '99999999-9999-4999-8999-999999999999',
      name: 'The Passions',
      disambiguation: '1950s American doo-wop group',
      area: { name: 'Brooklyn, New York' },
      genres: [{ name: 'doo-wop', count: 5 }],
    }),
  ].join('\n');

  const adapter = createNodeBulkAdapter(db);
  const res = await ingestMbJsonLineStream({
    dataset: 'artist',
    stream: Readable.from([jsonlPayload]),
    db: adapter,
    batchSize: 2,
  });

  assert.equal(res.rowsWritten, 2);
  assert.equal(res.rowsSkipped, 1);

  // Sparse library-seed stub for 'The Passions' should be pruned while 'Custom Local Artist' stays intact,
  // and BOTH MusicBrainz homonyms remain searchable with their disambiguations!
  const remaining = db.prepare('SELECT id, name, disambiguation, source FROM catalog_artists ORDER BY name, disambiguation').all() as any[];
  assert.equal(remaining.length, 3);
  assert.ok(remaining.some(r => r.id === 'custom local artist' && r.source === 'curator-manual'));
  assert.ok(!remaining.some(r => r.source === 'library-seed' && r.name === 'The Passions'));

  // Verify FTS5 index was rebuilt cleanly AND triggers work on subsequent updates!
  const ftsHits = db.prepare(`
    SELECT a.disambiguation FROM catalog_fts_artists f
    JOIN catalog_artists a ON a.rowid = f.rowid
    WHERE catalog_fts_artists MATCH ?
  `).all(toFtsMatchQuery('doo-wop Brooklyn')) as Array<{ disambiguation: string }>;
  assert.equal(ftsHits.length, 1);
  assert.equal(ftsHits[0]?.disambiguation, '1950s American doo-wop group');

  // Test post-bulk trigger restoration by updating Custom Local Artist
  db.prepare(`UPDATE catalog_artists SET origin = 'Bristol, UK' WHERE id = 'custom local artist'`).run();
  const postBulkTriggerHit = db.prepare(`
    SELECT a.name FROM catalog_fts_artists f
    JOIN catalog_artists a ON a.rowid = f.rowid
    WHERE catalog_fts_artists MATCH ?
  `).all(toFtsMatchQuery('Bristol')) as Array<{ name: string }>;
  assert.equal(postBulkTriggerHit.length, 1);
  assert.equal(postBulkTriggerHit[0]?.name, 'Custom Local Artist');
});

test('ingestMbArchiveFile streams compressed .jsonl.gz dump cleanly into catalog_albums', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(CATALOG_SCHEMA_SQL);
  const adapter = createNodeBulkAdapter(db);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fmsort-mb-'));
  const gzPath = path.join(tmpDir, 'release-group.jsonl.gz');
  const lines = [
    JSON.stringify({
      id: 'aaaa1111-1111-4111-8111-111111111111',
      title: 'Dots and Loops',
      'primary-type': 'Album',
      'first-release-date': '1997-09-22',
      'artist-credit': [{ name: 'Stereolab', artist: { id: 'bbbb2222-2222-4222-8222-222222222222', name: 'Stereolab' } }],
      genres: [{ name: 'post-rock', count: 20 }],
    }),
    JSON.stringify({
      id: 'cccc3333-3333-4333-8333-333333333333',
      title: 'Emperor Tomato Ketchup',
      'primary-type': 'Album',
      'first-release-date': '1996-04-09',
      'artist-credit': [{ name: 'Stereolab', artist: { id: 'bbbb2222-2222-4222-8222-222222222222', name: 'Stereolab' } }],
      genres: [{ name: 'krautrock', count: 15 }],
    }),
  ].join('\n');

  fs.writeFileSync(gzPath, zlib.gzipSync(lines));

  try {
    const res = await ingestMbArchiveFile({
      filePath: gzPath,
      dataset: 'release-group',
      db: adapter,
    });
    assert.equal(res.rowsWritten, 2);

    const hits = db.prepare(`
      SELECT al.title, al.year FROM catalog_fts_albums f
      JOIN catalog_albums al ON al.rowid = f.rowid
      WHERE catalog_fts_albums MATCH ?
    `).all(toFtsMatchQuery('Stereolab krautrock')) as Array<{ title: string; year: number }>;
    assert.equal(hits.length, 1);
    assert.equal(hits[0]?.title, 'Emperor Tomato Ketchup');
    assert.equal(hits[0]?.year, 1996);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ingestMbJsonLineStream release dataset ingests official tracklists, skips bootlegs/dupes, and preserves Deezer metadata', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(CATALOG_SCHEMA_SQL);
  const adapter = createNodeBulkAdapter(db);

  // Seed existing Deezer cover & release-group metadata that must NOT be wiped by release dump
  db.prepare(
    `INSERT INTO catalog_albums (id, man_code, artist_id, artist_name, title, year, record_type, cover_url, deezer_id, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    'mb:rg-geogaddi-1',
    'MAN-A-GEOGADDI',
    'mb:art-boc-real',
    'Boards of Canada',
    'Geogaddi',
    2002,
    'album',
    'https://e-cdns-images.dzcdn.net/images/cover/real-cover/250x250.jpg',
    987654,
    'continuous-enricher'
  );

  const releasePayload = [
    // Bootleg release -> must be skipped
    JSON.stringify({
      id: 'rel-bootleg-1',
      status: 'Bootleg',
      'release-group': {
        id: 'rg-bootleg-only',
        title: 'Fake Live Bootleg',
        'primary-type': 'Album',
        'artist-credit': [{ name: 'Boards of Canada', artist: { id: 'mb-boc', name: 'Boards of Canada' } }],
      },
      media: [{ position: 1, tracks: [{ position: 1, title: 'Bootleg Track', length: 120000 }] }],
    }),
    // Fake-release bucket artist -> must be skipped
    JSON.stringify({
      id: 'rel-fake-1',
      status: 'Official',
      'release-group': {
        id: 'rg-fake-only',
        title: 'Mistagged Fake Album',
        'primary-type': 'Album',
        'artist-credit': [
          {
            name: 'Boards of Canada',
            artist: { id: 'mb-boc-fake', name: 'Boards of Canada', disambiguation: 'for fake releases and mistagged recordings' },
          },
        ],
      },
      media: [{ position: 1, tracks: [{ position: 1, title: 'Fake Track', length: 120000 }] }],
    }),
    // First Official pressing of Geogaddi -> must populate label, barcode, track_count, and both tracks
    JSON.stringify({
      id: 'rel-geogaddi-uk',
      status: 'Official',
      barcode: '801061010126',
      date: '2002-02-18',
      'label-info': [{ 'catalog-number': 'WARPCD101', label: { name: 'Warp Records' } }],
      'cover-art-archive': { front: true, artwork: true },
      'release-group': {
        id: 'rg-geogaddi-1',
        title: 'Geogaddi',
        'primary-type': 'Album',
        'first-release-date': '2002-02-18',
        'artist-credit': [{ name: 'Boards of Canada', artist: { id: 'art-boc-real', name: 'Boards of Canada' } }],
      },
      media: [
        {
          position: 1,
          format: 'CD',
          tracks: [
            {
              position: 1,
              title: 'Ready Lets Go',
              length: 59000,
              recording: { id: 'rec-1', title: 'Ready Lets Go', isrcs: ['GBBPW0200101'] },
            },
            {
              position: 2,
              title: 'Music Is Math',
              length: 321000,
              recording: { id: 'rec-2', title: 'Music Is Math', isrcs: ['GBBPW0200102'] },
            },
          ],
        },
      ],
    }),
    // Duplicate US reissue of the SAME release-group -> must be skipped in O(1) without rewriting
    JSON.stringify({
      id: 'rel-geogaddi-us',
      status: 'Official',
      'release-group': {
        id: 'rg-geogaddi-1',
        title: 'Geogaddi',
        'primary-type': 'Album',
        'artist-credit': [{ name: 'Boards of Canada', artist: { id: 'art-boc-real', name: 'Boards of Canada' } }],
      },
      media: [{ position: 1, format: 'CD', tracks: [{ position: 1, title: 'Ready Lets Go (US)', length: 59000 }] }],
    }),
  ].join('\n');

  const res = await ingestMbJsonLineStream({
    dataset: 'release',
    stream: Readable.from([releasePayload]),
    db: adapter,
    batchSize: 10,
  });

  assert.equal(res.rowsProcessed, 4);
  assert.equal(res.rowsSkipped, 3);
  assert.equal(res.rowsWritten, 2);

  const album = db.prepare('SELECT * FROM catalog_albums WHERE id = ?').get('mb:rg-geogaddi-1') as any;
  assert.equal(album.cover_url, 'https://e-cdns-images.dzcdn.net/images/cover/real-cover/250x250.jpg');
  assert.equal(album.deezer_id, 987654);
  assert.equal(album.label, 'Warp Records');
  assert.equal(album.catalog_no, 'WARPCD101');
  assert.equal(album.barcode, '801061010126');
  assert.equal(album.track_count, 2);

  const tracks = db.prepare('SELECT * FROM catalog_tracks WHERE album_id = ? ORDER BY track_no ASC').all('mb:rg-geogaddi-1') as any[];
  assert.equal(tracks.length, 2);
  assert.equal(tracks[0]?.title, 'Ready Lets Go');
  assert.equal(tracks[0]?.isrc, 'GBBPW0200101');
  assert.equal(tracks[1]?.title, 'Music Is Math');
  assert.equal(tracks[1]?.len, 321);

  const ftsTrackHit = db.prepare(`
    SELECT t.title FROM catalog_fts_tracks f
    JOIN catalog_tracks t ON t.rowid = f.rowid
    WHERE catalog_fts_tracks MATCH ?
  `).all(toFtsMatchQuery('Music Is Math')) as Array<{ title: string }>;
  assert.equal(ftsTrackHit.length, 1);
});
