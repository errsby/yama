import type { Migration } from './types';

/**
 * Live: concerts and festivals, who is going, and the places used to search near one (server/live/README.md).
 *
 * live_listings: one row per show per provider, as normalized (never edited by hand). live_events: the show
 * people see, worked out from its listings; merged duplicates redirect with merged_into. local_date and
 * local_time are the venue's own; past_after is the moment (ms) it stops being upcoming.
 * live_refresh: what was last fetched for an area, an artist, a show or a whole feed, and what is queued.
 * live_attendance: account-only. audience NULL follows the account's Shows privacy setting.
 * live_notices: which alerts an account already got, so none repeats.
 */
export const migration022: Migration = {
  id: '022_live_events',
  description: 'Live: shows, venues, places, attendance and the refresh queue',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS live_places (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL,
        alt_keys TEXT NOT NULL DEFAULT '',
        region TEXT NOT NULL DEFAULT '',
        country TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        population INTEGER NOT NULL DEFAULT 0,
        tz TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_live_places_key ON live_places(name_key, population DESC);
      CREATE INDEX IF NOT EXISTS idx_live_places_lat ON live_places(lat, lng);

      CREATE TABLE IF NOT EXISTS live_venues (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL,
        address TEXT NOT NULL DEFAULT '',
        city TEXT NOT NULL DEFAULT '',
        region TEXT NOT NULL DEFAULT '',
        country TEXT NOT NULL DEFAULT '',
        lat REAL,
        lng REAL,
        tz TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_live_venues_key ON live_venues(name_key);
      CREATE TABLE IF NOT EXISTS live_venue_ids (
        provider TEXT NOT NULL,
        external_id TEXT NOT NULL,
        venue_id TEXT NOT NULL REFERENCES live_venues(id) ON DELETE CASCADE,
        PRIMARY KEY (provider, external_id)
      );

      CREATE TABLE IF NOT EXISTS live_events (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'concert',
        name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'scheduled',
        local_date TEXT NOT NULL,
        end_date TEXT,
        local_time TEXT,
        previous_date TEXT,
        tz TEXT NOT NULL DEFAULT '',
        starts_at INTEGER NOT NULL,
        past_after INTEGER NOT NULL,
        venue_id TEXT REFERENCES live_venues(id),
        lat REAL,
        lng REAL,
        genre TEXT NOT NULL DEFAULT '',
        image_url TEXT NOT NULL DEFAULT '',
        price_min REAL,
        price_max REAL,
        currency TEXT NOT NULL DEFAULT '',
        on_sale_at INTEGER,
        sale_state TEXT NOT NULL DEFAULT '',
        hay TEXT NOT NULL DEFAULT '',
        merged_into TEXT,
        announced INTEGER NOT NULL DEFAULT 1,
        fixture INTEGER NOT NULL DEFAULT 0,
        first_seen_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_live_events_date ON live_events(local_date, id) WHERE merged_into IS NULL;
      CREATE INDEX IF NOT EXISTS idx_live_events_geo ON live_events(lat, lng, local_date) WHERE merged_into IS NULL;
      CREATE INDEX IF NOT EXISTS idx_live_events_venue ON live_events(venue_id, local_date);
      CREATE INDEX IF NOT EXISTS idx_live_events_seen ON live_events(first_seen_at);

      CREATE TABLE IF NOT EXISTS live_listings (
        provider TEXT NOT NULL,
        external_id TEXT NOT NULL,
        event_id TEXT NOT NULL REFERENCES live_events(id) ON DELETE CASCADE,
        url TEXT NOT NULL DEFAULT '',
        data TEXT NOT NULL,
        seen_at INTEGER NOT NULL,
        PRIMARY KEY (provider, external_id)
      );
      CREATE INDEX IF NOT EXISTS idx_live_listings_event ON live_listings(event_id);

      CREATE TABLE IF NOT EXISTS live_event_artists (
        event_id TEXT NOT NULL REFERENCES live_events(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL,
        mbid TEXT NOT NULL DEFAULT '',
        headliner INTEGER NOT NULL DEFAULT 0,
        image_url TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (event_id, position)
      );
      CREATE INDEX IF NOT EXISTS idx_live_event_artists_key ON live_event_artists(name_key);
      CREATE INDEX IF NOT EXISTS idx_live_event_artists_mbid ON live_event_artists(mbid) WHERE mbid <> '';

      CREATE TABLE IF NOT EXISTS live_refresh (
        key TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        params TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'idle',
        priority INTEGER NOT NULL DEFAULT 5,
        queued_at INTEGER,
        run_after INTEGER NOT NULL DEFAULT 0,
        fetched_at INTEGER,
        found INTEGER NOT NULL DEFAULT 0,
        tries INTEGER NOT NULL DEFAULT 0,
        error TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_live_refresh_queue ON live_refresh(status, priority, run_after);

      CREATE TABLE IF NOT EXISTS live_attendance (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        event_id TEXT NOT NULL REFERENCES live_events(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        audience TEXT,
        company INTEGER NOT NULL DEFAULT 0,
        rating REAL,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        PRIMARY KEY (user_id, event_id)
      );
      CREATE INDEX IF NOT EXISTS idx_live_attendance_event ON live_attendance(event_id);

      CREATE TABLE IF NOT EXISTS live_notices (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        key TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, key)
      );
    `);
  },
};
