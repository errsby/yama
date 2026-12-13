/**
 * Pure SQLite + FTS5 Schema & Safe Search Query Helpers for the Local-First World Catalog (data/catalog.db).
 * Zero Node/Bun runtime imports so both Bun server and Node test harness execute identical SQL.
 */

export type CatalogProviderMode = 'hybrid' | 'local' | 'online';

export const DROP_CATALOG_FTS_TRIGGERS_SQL = `
  DROP TRIGGER IF EXISTS trg_catalog_artists_ai;
  DROP TRIGGER IF EXISTS trg_catalog_artists_ad;
  DROP TRIGGER IF EXISTS trg_catalog_artists_au;
  DROP TRIGGER IF EXISTS trg_catalog_albums_ai;
  DROP TRIGGER IF EXISTS trg_catalog_albums_ad;
  DROP TRIGGER IF EXISTS trg_catalog_albums_au;
  DROP TRIGGER IF EXISTS trg_catalog_tracks_ai;
  DROP TRIGGER IF EXISTS trg_catalog_tracks_ad;
  DROP TRIGGER IF EXISTS trg_catalog_tracks_au;
`;

export const CATALOG_FTS_TRIGGERS_SQL = `
  CREATE TRIGGER IF NOT EXISTS trg_catalog_artists_ai AFTER INSERT ON catalog_artists BEGIN
    INSERT INTO catalog_fts_artists(rowid, name, disambiguation, origin, genres_json, styles_json, aliases_json)
    VALUES (new.rowid, new.name, new.disambiguation, new.origin, new.genres_json, new.styles_json, new.aliases_json);
  END;

  CREATE TRIGGER IF NOT EXISTS trg_catalog_artists_ad AFTER DELETE ON catalog_artists BEGIN
    INSERT INTO catalog_fts_artists(catalog_fts_artists, rowid, name, disambiguation, origin, genres_json, styles_json, aliases_json)
    VALUES ('delete', old.rowid, old.name, old.disambiguation, old.origin, old.genres_json, old.styles_json, old.aliases_json);
  END;

  CREATE TRIGGER IF NOT EXISTS trg_catalog_artists_au AFTER UPDATE ON catalog_artists BEGIN
    INSERT INTO catalog_fts_artists(catalog_fts_artists, rowid, name, disambiguation, origin, genres_json, styles_json, aliases_json)
    VALUES ('delete', old.rowid, old.name, old.disambiguation, old.origin, old.genres_json, old.styles_json, old.aliases_json);
    INSERT INTO catalog_fts_artists(rowid, name, disambiguation, origin, genres_json, styles_json, aliases_json)
    VALUES (new.rowid, new.name, new.disambiguation, new.origin, new.genres_json, new.styles_json, new.aliases_json);
  END;

  CREATE TRIGGER IF NOT EXISTS trg_catalog_albums_ai AFTER INSERT ON catalog_albums BEGIN
    INSERT INTO catalog_fts_albums(rowid, title, artist_name, label, catalog_no, genres_json)
    VALUES (new.rowid, new.title, new.artist_name, new.label, new.catalog_no, new.genres_json);
  END;

  CREATE TRIGGER IF NOT EXISTS trg_catalog_albums_ad AFTER DELETE ON catalog_albums BEGIN
    INSERT INTO catalog_fts_albums(catalog_fts_albums, rowid, title, artist_name, label, catalog_no, genres_json)
    VALUES ('delete', old.rowid, old.title, old.artist_name, old.label, old.catalog_no, old.genres_json);
  END;

  CREATE TRIGGER IF NOT EXISTS trg_catalog_albums_au AFTER UPDATE ON catalog_albums BEGIN
    INSERT INTO catalog_fts_albums(catalog_fts_albums, rowid, title, artist_name, label, catalog_no, genres_json)
    VALUES ('delete', old.rowid, old.title, old.artist_name, old.label, old.catalog_no, old.genres_json);
    INSERT INTO catalog_fts_albums(rowid, title, artist_name, label, catalog_no, genres_json)
    VALUES (new.rowid, new.title, new.artist_name, new.label, new.catalog_no, new.genres_json);
  END;

  CREATE TRIGGER IF NOT EXISTS trg_catalog_tracks_ai AFTER INSERT ON catalog_tracks BEGIN
    INSERT INTO catalog_fts_tracks(rowid, title, artist_name, album_name, isrc)
    VALUES (new.rowid, new.title, new.artist_name, new.album_name, new.isrc);
  END;

  CREATE TRIGGER IF NOT EXISTS trg_catalog_tracks_ad AFTER DELETE ON catalog_tracks BEGIN
    INSERT INTO catalog_fts_tracks(catalog_fts_tracks, rowid, title, artist_name, album_name, isrc)
    VALUES ('delete', old.rowid, old.title, old.artist_name, old.album_name, old.isrc);
  END;

  CREATE TRIGGER IF NOT EXISTS trg_catalog_tracks_au AFTER UPDATE ON catalog_tracks BEGIN
    INSERT INTO catalog_fts_tracks(catalog_fts_tracks, rowid, title, artist_name, album_name, isrc)
    VALUES ('delete', old.rowid, old.title, old.artist_name, old.album_name, old.isrc);
    INSERT INTO catalog_fts_tracks(rowid, title, artist_name, album_name, isrc)
    VALUES (new.rowid, new.title, new.artist_name, new.album_name, new.isrc);
  END;
`;

export const CATALOG_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS catalog_artists (
    id TEXT PRIMARY KEY,
    man_code TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL,
    sort_name TEXT NOT NULL DEFAULT '',
    artist_type TEXT DEFAULT '',
    disambiguation TEXT DEFAULT '',
    origin TEXT DEFAULT '',
    country TEXT DEFAULT '',
    years_active TEXT DEFAULT '',
    formed TEXT DEFAULT '',
    disbanded TEXT DEFAULT '',
    bio TEXT DEFAULT '',
    description TEXT DEFAULT '',
    picture TEXT DEFAULT '',
    backdrop_url TEXT DEFAULT '',
    genres_json TEXT NOT NULL DEFAULT '[]',
    styles_json TEXT NOT NULL DEFAULT '[]',
    labels_json TEXT NOT NULL DEFAULT '[]',
    aliases_json TEXT NOT NULL DEFAULT '[]',
    instruments_json TEXT NOT NULL DEFAULT '[]',
    influences_json TEXT NOT NULL DEFAULT '[]',
    members_json TEXT NOT NULL DEFAULT '[]',
    member_of_json TEXT NOT NULL DEFAULT '[]',
    related_artists_json TEXT NOT NULL DEFAULT '[]',
    socials_json TEXT NOT NULL DEFAULT '[]',
    album_count INTEGER DEFAULT 0,
    fan_count INTEGER DEFAULT 0,
    mbid TEXT DEFAULT '',
    deezer_id INTEGER,
    discogs_id INTEGER,
    wikidata_id TEXT DEFAULT '',
    rym_url TEXT DEFAULT '',
    wikipedia_url TEXT DEFAULT '',
    source TEXT NOT NULL DEFAULT 'local',
    synced_at TEXT NOT NULL DEFAULT (datetime('now')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_catalog_artists_name ON catalog_artists(LOWER(name));
  CREATE INDEX IF NOT EXISTS idx_catalog_artists_man ON catalog_artists(man_code);
  CREATE INDEX IF NOT EXISTS idx_catalog_artists_mbid ON catalog_artists(mbid);
  CREATE INDEX IF NOT EXISTS idx_catalog_artists_deezer ON catalog_artists(deezer_id) WHERE deezer_id IS NOT NULL;

  CREATE TABLE IF NOT EXISTS catalog_albums (
    id TEXT PRIMARY KEY,
    man_code TEXT NOT NULL DEFAULT '',
    artist_id TEXT DEFAULT '',
    artist_name TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    year INTEGER DEFAULT 0,
    release_date TEXT DEFAULT '',
    record_type TEXT DEFAULT 'album',
    format TEXT DEFAULT '',
    label TEXT DEFAULT '',
    catalog_no TEXT DEFAULT '',
    barcode TEXT DEFAULT '',
    genres_json TEXT NOT NULL DEFAULT '[]',
    cover_url TEXT DEFAULT '',
    track_count INTEGER DEFAULT 0,
    mbid TEXT DEFAULT '',
    deezer_id INTEGER,
    discogs_id INTEGER,
    source TEXT NOT NULL DEFAULT 'local',
    synced_at TEXT NOT NULL DEFAULT (datetime('now')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_catalog_albums_artist_title ON catalog_albums(LOWER(artist_name), LOWER(title));
  CREATE INDEX IF NOT EXISTS idx_catalog_albums_artist_id ON catalog_albums(artist_id);
  CREATE INDEX IF NOT EXISTS idx_catalog_albums_deezer ON catalog_albums(deezer_id) WHERE deezer_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_catalog_albums_man ON catalog_albums(man_code);

  CREATE TABLE IF NOT EXISTS catalog_tracks (
    id TEXT PRIMARY KEY,
    man_code TEXT NOT NULL DEFAULT '',
    album_id TEXT DEFAULT '',
    artist_name TEXT NOT NULL DEFAULT '',
    album_name TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    track_no INTEGER DEFAULT 0,
    year INTEGER DEFAULT 0,
    format TEXT DEFAULT '',
    catalog_no TEXT DEFAULT '',
    barcode TEXT DEFAULT '',
    isrc TEXT DEFAULT '',
    mbid TEXT DEFAULT '',
    deezer_id INTEGER,
    len INTEGER DEFAULT 0,
    bpm REAL DEFAULT 0,
    key TEXT DEFAULT '',
    cover_url TEXT DEFAULT '',
    source TEXT NOT NULL DEFAULT 'local',
    synced_at TEXT NOT NULL DEFAULT (datetime('now')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_catalog_tracks_artist_title ON catalog_tracks(LOWER(artist_name), LOWER(title));
  CREATE INDEX IF NOT EXISTS idx_catalog_tracks_album_id ON catalog_tracks(album_id);
  CREATE INDEX IF NOT EXISTS idx_catalog_tracks_isrc ON catalog_tracks(isrc);
  CREATE INDEX IF NOT EXISTS idx_catalog_tracks_man ON catalog_tracks(man_code);

  -- World Sync artists the harvester has finished (server-local bookkeeping, not exported)
  CREATE TABLE IF NOT EXISTS catalog_enrichment (
    artist_id TEXT PRIMARY KEY,
    deezer_matched INTEGER NOT NULL DEFAULT 0,
    enriched_at TEXT NOT NULL DEFAULT (datetime('now'))
  ) WITHOUT ROWID;

  CREATE TABLE IF NOT EXISTS catalog_sync_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'completed',
    summary TEXT NOT NULL DEFAULT '',
    items_added INTEGER NOT NULL DEFAULT 0,
    items_updated INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    error TEXT DEFAULT '',
    started_at TEXT NOT NULL DEFAULT (datetime('now')),
    finished_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- FTS5 Virtual Indexes (External Content Tables + Auto-Sync Triggers)
  CREATE VIRTUAL TABLE IF NOT EXISTS catalog_fts_artists USING fts5(
    name,
    disambiguation,
    origin,
    genres_json,
    styles_json,
    aliases_json,
    content='catalog_artists',
    content_rowid='rowid',
    tokenize='unicode61 remove_diacritics 1'
  );

  CREATE VIRTUAL TABLE IF NOT EXISTS catalog_fts_albums USING fts5(
    title,
    artist_name,
    label,
    catalog_no,
    genres_json,
    content='catalog_albums',
    content_rowid='rowid',
    tokenize='unicode61 remove_diacritics 1'
  );

  CREATE VIRTUAL TABLE IF NOT EXISTS catalog_fts_tracks USING fts5(
    title,
    artist_name,
    album_name,
    isrc,
    content='catalog_tracks',
    content_rowid='rowid',
    tokenize='unicode61 remove_diacritics 1'
  );

  ${CATALOG_FTS_TRIGGERS_SQL}
`;

/**
 * Converts user input into safe FTS5 prefix terms so quotes, exclamation marks, hyphens,
 * and boolean words never trigger SQLite FTS5 syntax errors.
 */
export function toFtsMatchQuery(rawQuery: string): string {
  const tokens = rawQuery
    .trim()
    .split(/[\s"'()*.:^~!@#$%&+=<>{}[\]\\/|?,;-]+/)
    .map(t => t.trim())
    .filter(t => t.length > 0);

  if (tokens.length === 0) return '';
  if (tokens.length === 1) {
    const t = tokens[0]!;
    return t.length >= 2 ? `"${t}"*` : `"${t}"`;
  }
  // Exact match earlier tokens and prefix-match the final token to avoid scanning huge stopword trees
  return tokens
    .map((t, idx) => (idx === tokens.length - 1 && t.length >= 2 ? `"${t}"*` : `"${t}"`))
    .join(' ');
}
