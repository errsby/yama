/**
 * Compact catalog layout (data/catalog.db).
 *
 * - A recording is stored once; `album_tracks` links it to every release it appears on.
 * - MusicBrainz ids are 16-byte blobs, repeated strings (labels, formats, genres) live in `terms`, and
 *   anything derivable (MAN codes of tracks, cover URLs, track artist/album text) is not stored.
 * - Row ids are assigned in popularity order by the builder, so full-text matches, which come back in row id
 *   order, are already ranked and a bounded LIMIT returns the best-known results without sorting.
 */
export const COMPACT_TABLES_SQL = `
  CREATE TABLE IF NOT EXISTS terms (id INTEGER PRIMARY KEY, value TEXT NOT NULL UNIQUE);

  CREATE TABLE IF NOT EXISTS artists (
    id INTEGER PRIMARY KEY,
    mbid BLOB,
    man INTEGER,
    name TEXT NOT NULL,
    sort_name TEXT, artist_type INTEGER, disambiguation TEXT, origin TEXT, country TEXT,
    years_active TEXT, formed TEXT, disbanded TEXT, bio TEXT, description TEXT,
    picture TEXT, backdrop_url TEXT, genres INTEGER,
    styles_json TEXT, labels_json TEXT, aliases_json TEXT, instruments_json TEXT, influences_json TEXT,
    members_json TEXT, member_of_json TEXT, related_artists_json TEXT, socials_json TEXT,
    album_count INTEGER, fan_count INTEGER, deezer_id INTEGER, discogs_id INTEGER,
    wikidata_id TEXT, rym_url TEXT, wikipedia_url TEXT,
    enriched INTEGER
  );

  CREATE TABLE IF NOT EXISTS albums (
    id INTEGER PRIMARY KEY,
    mbid BLOB,
    man INTEGER,
    artist INTEGER,
    credit TEXT,          -- NULL when identical to the artist's name
    title TEXT NOT NULL,
    date INTEGER,         -- yyyymmdd, zeros where unknown
    type INTEGER, format INTEGER, label INTEGER, genres INTEGER,
    catalog_no TEXT, barcode TEXT,
    cover,                -- blob: Deezer image hash; text: other URL ('' = none exists); NULL: guess from mbid
    track_count INTEGER, deezer_id INTEGER, discogs_id INTEGER
  );

  CREATE TABLE IF NOT EXISTS credits (id INTEGER PRIMARY KEY, name TEXT NOT NULL, artist INTEGER);

  CREATE TABLE IF NOT EXISTS recordings (
    id INTEGER PRIMARY KEY,
    mbid BLOB,
    credit INTEGER NOT NULL,
    title TEXT NOT NULL,
    album INTEGER,        -- the release shown for this recording
    len INTEGER, isrc TEXT, deezer_id INTEGER, bpm REAL, key TEXT
  );

  CREATE TABLE IF NOT EXISTS album_tracks (
    album INTEGER NOT NULL,
    pos INTEGER NOT NULL, -- disc * 10000 + track
    recording INTEGER NOT NULL,
    title TEXT, credit INTEGER, len INTEGER, -- only where this release differs from the recording
    deezer_id INTEGER,    -- this release's Deezer track, only where it differs from the recording's
    PRIMARY KEY (album, pos)
  ) WITHOUT ROWID;
`;

export const COMPACT_INDEXES_SQL = `
  CREATE UNIQUE INDEX IF NOT EXISTS artists_mbid ON artists(mbid) WHERE mbid IS NOT NULL;
  CREATE INDEX IF NOT EXISTS artists_name ON artists(LOWER(name));
  CREATE INDEX IF NOT EXISTS artists_man ON artists(man);
  CREATE INDEX IF NOT EXISTS artists_deezer ON artists(deezer_id) WHERE deezer_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS albums_mbid ON albums(mbid) WHERE mbid IS NOT NULL;
  CREATE INDEX IF NOT EXISTS albums_artist ON albums(artist);
  CREATE INDEX IF NOT EXISTS albums_man ON albums(man);
  CREATE INDEX IF NOT EXISTS albums_deezer ON albums(deezer_id) WHERE deezer_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS credits_artist ON credits(artist) WHERE artist IS NOT NULL;
  CREATE INDEX IF NOT EXISTS credits_name ON credits(LOWER(name));
  CREATE INDEX IF NOT EXISTS recordings_credit ON recordings(credit);
  CREATE INDEX IF NOT EXISTS recordings_isrc ON recordings(isrc) WHERE isrc IS NOT NULL;
  CREATE INDEX IF NOT EXISTS recordings_deezer ON recordings(deezer_id) WHERE deezer_id IS NOT NULL;
`;

/** detail=none + columnsize=0 keep only "which rows contain this word", a fraction of the default index. */
export const ftsOptions = (content: string) =>
  `content='${content}', content_rowid='id', tokenize='unicode61 remove_diacritics 2', detail=none, columnsize=0, prefix='1 2 3'`;

/**
 * The artist words indexed for an album: its credit line, plus the main artist's name when that differs, so
 * "RXKNephew Block List" finds the album credited to "RXK NEPHEW". Needs `albums al LEFT JOIN artists ar`.
 */
export const ALBUM_FTS_ARTIST = `CASE WHEN al.credit IS NULL THEN COALESCE(ar.name, '')
    WHEN ar.name IS NULL OR LOWER(ar.name) = LOWER(al.credit) THEN al.credit
    ELSE al.credit || ' ' || ar.name END`;
export const ALBUM_FTS_FROM = `albums al LEFT JOIN artists ar ON ar.id = al.artist`;

/**
 * The artist words indexed for a recording: its credit, plus the main artist's name when that differs. The main
 * artist is the credit's own artist, or, for an unlinked credit spelled like its release's credit, that release's
 * artist. Needs RECORDING_FTS_FROM.
 */
export const RECORDING_FTS_ARTIST = `CASE WHEN ca.name IS NOT NULL AND LOWER(ca.name) <> LOWER(c.name) THEN c.name || ' ' || ca.name
    WHEN c.artist IS NULL AND al.credit IS NOT NULL AND LOWER(al.credit) = LOWER(c.name)
      AND ar.name IS NOT NULL AND LOWER(ar.name) <> LOWER(c.name) THEN c.name || ' ' || ar.name
    ELSE c.name END`;
export const RECORDING_FTS_FROM = `recordings r JOIN credits c ON c.id = r.credit LEFT JOIN artists ca ON ca.id = c.artist
    LEFT JOIN albums al ON al.id = r.album LEFT JOIN artists ar ON ar.id = al.artist`;

/** The source views' definitions; an existing catalog gets these through server/rebuildCatalogFts.ts. */
export const FTS_ALBUMS_SRC_SELECT = `SELECT al.id, al.title, ${ALBUM_FTS_ARTIST} AS artist FROM ${ALBUM_FTS_FROM}`;
export const FTS_RECORDINGS_SRC_SELECT = `SELECT r.id, r.title, ${RECORDING_FTS_ARTIST} AS artist FROM ${RECORDING_FTS_FROM}`;

export const COMPACT_FTS_SQL = `
  CREATE VIEW IF NOT EXISTS fts_artists_src AS
    SELECT id, name, COALESCE(aliases_json, '') AS aliases FROM artists;
  CREATE VIEW IF NOT EXISTS fts_albums_src AS
    ${FTS_ALBUMS_SRC_SELECT};
  CREATE VIEW IF NOT EXISTS fts_recordings_src AS
    ${FTS_RECORDINGS_SRC_SELECT};
  CREATE VIRTUAL TABLE IF NOT EXISTS fts_artists USING fts5(name, aliases, ${ftsOptions('fts_artists_src')});
  CREATE VIRTUAL TABLE IF NOT EXISTS fts_albums USING fts5(title, artist, ${ftsOptions('fts_albums_src')});
  CREATE VIRTUAL TABLE IF NOT EXISTS fts_recordings USING fts5(title, artist, ${ftsOptions('fts_recordings_src')});
`;

export const RECORD_TYPES = ['album', 'single', 'ep', 'compilation', 'live', 'broadcast', 'other'];

const uuid = (col: string) =>
  `LOWER(SUBSTR(HEX(${col}),1,8)||'-'||SUBSTR(HEX(${col}),9,4)||'-'||SUBSTR(HEX(${col}),13,4)||'-'||SUBSTR(HEX(${col}),17,4)||'-'||SUBSTR(HEX(${col}),21))`;
const man = (prefix: string, col: string) => `CASE WHEN ${col} IS NOT NULL THEN 'MAN-${prefix}-'||PRINTF('%08X', ${col}) ELSE '' END`;
const dateText = (col: string) =>
  `CASE WHEN COALESCE(${col},0) = 0 THEN '' WHEN ${col} % 10000 = 0 THEN PRINTF('%04d', ${col}/10000)
        WHEN ${col} % 100 = 0 THEN PRINTF('%04d-%02d', ${col}/10000, ${col}/100%100)
        ELSE PRINTF('%04d-%02d-%02d', ${col}/10000, ${col}/100%100, ${col}%100) END`;
const recordType = (col: string) => `CASE ${col} ${RECORD_TYPES.map((t, i) => `WHEN ${i} THEN '${t}'`).join(' ')} ELSE 'album' END`;

/**
 * Read-only views in the shape of the old wide tables, for the exporters and hand-written SQL.
 * They cost no space; writes go through catalogWrite.ts.
 */
export const COMPACT_COMPAT_VIEWS_SQL = `
  DROP VIEW IF EXISTS catalog_artists;
  CREATE VIEW catalog_artists AS
    SELECT CASE WHEN a.mbid IS NOT NULL THEN 'mb:'||${uuid('a.mbid')} ELSE 'cat:'||a.id END AS id,
      ${man('A', 'a.man')} AS man_code, a.name, COALESCE(a.sort_name,'') AS sort_name, COALESCE(ty.value,'') AS artist_type,
      COALESCE(a.disambiguation,'') AS disambiguation, COALESCE(a.origin,'') AS origin, COALESCE(a.country,'') AS country,
      COALESCE(a.years_active,'') AS years_active, COALESCE(a.formed,'') AS formed, COALESCE(a.disbanded,'') AS disbanded,
      COALESCE(a.bio,'') AS bio, COALESCE(a.description,'') AS description, COALESCE(a.picture,'') AS picture,
      COALESCE(a.backdrop_url,'') AS backdrop_url, COALESCE(g.value,'[]') AS genres_json,
      COALESCE(a.styles_json,'[]') AS styles_json, COALESCE(a.labels_json,'[]') AS labels_json,
      COALESCE(a.aliases_json,'[]') AS aliases_json, COALESCE(a.instruments_json,'[]') AS instruments_json,
      COALESCE(a.influences_json,'[]') AS influences_json, COALESCE(a.members_json,'[]') AS members_json,
      COALESCE(a.member_of_json,'[]') AS member_of_json, COALESCE(a.related_artists_json,'[]') AS related_artists_json,
      COALESCE(a.socials_json,'[]') AS socials_json, COALESCE(a.album_count,0) AS album_count, COALESCE(a.fan_count,0) AS fan_count,
      CASE WHEN a.mbid IS NOT NULL THEN ${uuid('a.mbid')} ELSE '' END AS mbid, a.deezer_id, a.discogs_id,
      COALESCE(a.wikidata_id,'') AS wikidata_id, COALESCE(a.rym_url,'') AS rym_url, COALESCE(a.wikipedia_url,'') AS wikipedia_url,
      CASE WHEN a.mbid IS NOT NULL THEN 'musicbrainz' ELSE 'catalog' END AS source, NULL AS synced_at, NULL AS created_at
    FROM artists a LEFT JOIN terms ty ON ty.id = a.artist_type LEFT JOIN terms g ON g.id = a.genres;

  DROP VIEW IF EXISTS catalog_albums;
  CREATE VIEW catalog_albums AS
    SELECT CASE WHEN al.mbid IS NOT NULL THEN 'mb:'||${uuid('al.mbid')} ELSE 'cat:'||al.id END AS id,
      ${man('L', 'al.man')} AS man_code,
      CASE WHEN ar.mbid IS NOT NULL THEN 'mb:'||${uuid('ar.mbid')} WHEN ar.id IS NOT NULL THEN 'cat:'||ar.id ELSE '' END AS artist_id,
      COALESCE(al.credit, ar.name, '') AS artist_name, al.title, COALESCE(al.date,0)/10000 AS year,
      ${dateText('al.date')} AS release_date, ${recordType('al.type')} AS record_type, COALESCE(f.value,'') AS format,
      COALESCE(l.value,'') AS label, COALESCE(al.catalog_no,'') AS catalog_no, COALESCE(al.barcode,'') AS barcode,
      COALESCE(g.value,'[]') AS genres_json,
      CASE TYPEOF(al.cover)
        WHEN 'blob' THEN 'https://cdn-images.dzcdn.net/images/cover/'||LOWER(HEX(al.cover))||'/500x500-000000-80-0-0.jpg'
        WHEN 'text' THEN al.cover
        ELSE CASE WHEN al.mbid IS NOT NULL THEN 'https://coverartarchive.org/release-group/'||${uuid('al.mbid')}||'/front-250' ELSE '' END
      END AS cover_url,
      COALESCE(al.track_count,0) AS track_count, CASE WHEN al.mbid IS NOT NULL THEN ${uuid('al.mbid')} ELSE '' END AS mbid,
      al.deezer_id, al.discogs_id, CASE WHEN al.mbid IS NOT NULL THEN 'musicbrainz' ELSE 'catalog' END AS source,
      NULL AS synced_at, NULL AS created_at
    FROM albums al LEFT JOIN artists ar ON ar.id = al.artist LEFT JOIN terms f ON f.id = al.format
      LEFT JOIN terms l ON l.id = al.label LEFT JOIN terms g ON g.id = al.genres;

  DROP VIEW IF EXISTS catalog_tracks;
  CREATE VIEW catalog_tracks AS
    SELECT CASE WHEN r.mbid IS NOT NULL THEN 'mb:'||${uuid('r.mbid')} ELSE 'rec:'||r.id END AS id, '' AS man_code,
      CASE WHEN al.mbid IS NOT NULL THEN 'mb:'||${uuid('al.mbid')} WHEN al.id IS NOT NULL THEN 'cat:'||al.id ELSE '' END AS album_id,
      c.name AS artist_name, COALESCE(al.title,'') AS album_name, r.title,
      COALESCE((SELECT p.pos % 10000 FROM album_tracks p WHERE p.album = r.album AND p.recording = r.id LIMIT 1), 0) AS track_no,
      COALESCE(al.date,0)/10000 AS year, '' AS format, '' AS catalog_no, '' AS barcode, COALESCE(r.isrc,'') AS isrc,
      CASE WHEN r.mbid IS NOT NULL THEN ${uuid('r.mbid')} ELSE '' END AS mbid, r.deezer_id, COALESCE(r.len,0) AS len,
      COALESCE(r.bpm,0) AS bpm, COALESCE(r.key,'') AS key, '' AS cover_url,
      CASE WHEN r.mbid IS NOT NULL THEN 'musicbrainz' ELSE 'catalog' END AS source, NULL AS synced_at, NULL AS created_at
    FROM recordings r JOIN credits c ON c.id = r.credit LEFT JOIN albums al ON al.id = r.album;
`;
