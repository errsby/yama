/**
 * Pure PostgreSQL 15+ Target Schema (fmsort.db migrations 001–012 + world catalog.db).
 * Zero runtime imports so it can be emitted directly via CLI, HTTP export, or tested in Node.
 */

export const POSTGRES_SCHEMA_SQL = `
-- ============================================================================
-- FMSort Production PostgreSQL Schema (Accounts, Library, Rate Mode, Curator, World Catalog)
-- Target: PostgreSQL 15+
-- ============================================================================

-- 1. Accounts & Auth
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT,
  display_name TEXT NOT NULL,
  avatar_url TEXT DEFAULT '',
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('administrator', 'curator', 'elevated', 'user')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  last_login_at TIMESTAMPTZ,
  password_changed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  last_seen_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS account_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS account_events (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL,
  actor_id TEXT,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_account_events_user ON account_events(user_id, id);

CREATE TABLE IF NOT EXISTS oauth_accounts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  provider_user_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(provider, provider_user_id)
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT,
  PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS user_workspaces (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL,
  history JSONB NOT NULL DEFAULT '[]'::jsonb,
  history_index INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. User Spaces, Crates/Nodes, & Library Tracks (001-009)
CREATE TABLE IF NOT EXISTS spaces (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  icon TEXT DEFAULT '',
  cover_url TEXT DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS nodes (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES nodes(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  cover_url TEXT DEFAULT '',
  space_id TEXT DEFAULT 'default' REFERENCES spaces(id) ON DELETE SET DEFAULT,
  category TEXT,
  rating DOUBLE PRECISION,
  review_notes TEXT DEFAULT '',
  review_tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  review_criteria JSONB NOT NULL DEFAULT '{}'::jsonb,
  rated_at TIMESTAMPTZ,
  user_edited_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  system_key TEXT DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_pg_nodes_sync ON nodes(user_id, updated_at, deleted_at);
CREATE INDEX IF NOT EXISTS idx_pg_nodes_category ON nodes(category);
CREATE INDEX IF NOT EXISTS idx_pg_nodes_user_system_key ON nodes(user_id, system_key);

CREATE TABLE IF NOT EXISTS user_media (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('avatar', 'cover')),
  filename TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_user_media_user_kind ON user_media(user_id, kind);
CREATE INDEX IF NOT EXISTS idx_pg_user_media_sha ON user_media(sha256);

CREATE TABLE IF NOT EXISTS tracks (
  id SERIAL PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  album TEXT NOT NULL,
  year INTEGER,
  format TEXT,
  catalog_no TEXT,
  barcode TEXT,
  mbid TEXT,
  isrc TEXT,
  length INTEGER NOT NULL DEFAULT 0,
  bpm DOUBLE PRECISION NOT NULL DEFAULT 0,
  key TEXT DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  cover_url TEXT DEFAULT '',
  played_at BIGINT,
  rating DOUBLE PRECISION,
  review_notes TEXT DEFAULT '',
  review_tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_pick BOOLEAN NOT NULL DEFAULT FALSE,
  rated_at TIMESTAMPTZ,
  user_edited_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_pg_tracks_sync ON tracks(user_id, updated_at, deleted_at);
CREATE INDEX IF NOT EXISTS idx_pg_tracks_node ON tracks(node_id);

-- 3. Global Curator Overrides, MAN Registry & History (008-009)
CREATE TABLE IF NOT EXISTS curator_overrides (
  id SERIAL PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('artist', 'album', 'track')),
  entity_key TEXT NOT NULL,
  man_code TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL,
  artist_name TEXT DEFAULT '',
  album_name TEXT DEFAULT '',
  external_ids_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  overrides_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  priority_fields_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  curator_note TEXT DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT 'curator',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(entity_type, entity_key)
);

CREATE INDEX IF NOT EXISTS idx_pg_curator_overrides_man ON curator_overrides(man_code);

CREATE TABLE IF NOT EXISTS man_registry (
  man_code TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('artist', 'album', 'track')),
  entity_key TEXT NOT NULL,
  display_name TEXT NOT NULL,
  artist_name TEXT DEFAULT '',
  album_name TEXT DEFAULT '',
  external_ids_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_man_registry_type_key ON man_registry(entity_type, entity_key);

CREATE TABLE IF NOT EXISTS curator_override_history (
  id SERIAL PRIMARY KEY,
  override_id INTEGER,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('artist', 'album', 'track')),
  entity_key TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  previous_overrides_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  new_overrides_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  curator_note TEXT DEFAULT '',
  actor TEXT NOT NULL DEFAULT 'curator',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. World Music Catalog & Postgres Full-Text Search (replaces SQLite FTS5)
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
  genres_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  styles_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  labels_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  aliases_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  instruments_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  influences_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  members_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  member_of_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  related_artists_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  socials_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  album_count INTEGER DEFAULT 0,
  fan_count INTEGER DEFAULT 0,
  mbid TEXT DEFAULT '',
  deezer_id BIGINT,
  discogs_id BIGINT,
  wikidata_id TEXT DEFAULT '',
  rym_url TEXT DEFAULT '',
  wikipedia_url TEXT DEFAULT '',
  source TEXT NOT NULL DEFAULT 'local',
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  search_tsv TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('simple', coalesce(name,'') || ' ' || coalesce(disambiguation,'') || ' ' || coalesce(origin,'') || ' ' || coalesce(genres_json::text,'') || ' ' || coalesce(styles_json::text,'') || ' ' || coalesce(aliases_json::text,''))
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_pg_catalog_artists_tsv ON catalog_artists USING GIN(search_tsv);
CREATE INDEX IF NOT EXISTS idx_pg_catalog_artists_man ON catalog_artists(man_code);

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
  genres_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  cover_url TEXT DEFAULT '',
  track_count INTEGER DEFAULT 0,
  mbid TEXT DEFAULT '',
  deezer_id BIGINT,
  discogs_id BIGINT,
  source TEXT NOT NULL DEFAULT 'local',
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  search_tsv TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(artist_name,'') || ' ' || coalesce(label,'') || ' ' || coalesce(catalog_no,'') || ' ' || coalesce(genres_json::text,''))
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_pg_catalog_albums_tsv ON catalog_albums USING GIN(search_tsv);
CREATE INDEX IF NOT EXISTS idx_pg_catalog_albums_man ON catalog_albums(man_code);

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
  deezer_id BIGINT,
  len INTEGER DEFAULT 0,
  bpm DOUBLE PRECISION DEFAULT 0,
  key TEXT DEFAULT '',
  cover_url TEXT DEFAULT '',
  source TEXT NOT NULL DEFAULT 'local',
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  search_tsv TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(artist_name,'') || ' ' || coalesce(album_name,'') || ' ' || coalesce(isrc,''))
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_pg_catalog_tracks_tsv ON catalog_tracks USING GIN(search_tsv);
CREATE INDEX IF NOT EXISTS idx_pg_catalog_tracks_isrc ON catalog_tracks(isrc);
CREATE INDEX IF NOT EXISTS idx_pg_catalog_tracks_man ON catalog_tracks(man_code);

CREATE TABLE IF NOT EXISTS catalog_sync_jobs (
  id SERIAL PRIMARY KEY,
  source TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed',
  summary TEXT NOT NULL DEFAULT '',
  items_added INTEGER NOT NULL DEFAULT 0,
  items_updated INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  error TEXT DEFAULT '',
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;
