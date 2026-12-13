import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { CATALOG_SCHEMA_SQL } from '../server/catalogSchema.ts';
import { POSTGRES_SCHEMA_SQL } from '../server/stores/postgresSchema.ts';
import {
  buildExportPayload,
  buildPostgresSqlDump,
  serializeCatalogNdjson,
  topologicalSortNodes,
  type SqlReader,
} from '../server/stores/postgresExport.ts';
import {
  generateSessionToken,
  hasCuratorPrivilege,
  resolveRequestUser,
} from '../server/authContext.ts';

function nodeSqlReader(db: DatabaseSync): SqlReader {
  return {
    all(sql: string, ...params: any[]) {
      return db.prepare(sql).all(...params) as any[];
    },
  };
}

function createSampleLibraryDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT, display_name TEXT NOT NULL, avatar_url TEXT DEFAULT '', role TEXT DEFAULT 'user', created_at TEXT, updated_at TEXT);
    CREATE TABLE oauth_accounts (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, provider TEXT NOT NULL, provider_user_id TEXT NOT NULL, created_at TEXT);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE user_settings (user_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT, PRIMARY KEY (user_id, key));
    CREATE TABLE user_workspaces (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, node_id TEXT NOT NULL, history TEXT, history_index INTEGER, sort_order INTEGER, updated_at TEXT);
    CREATE TABLE spaces (id TEXT PRIMARY KEY, user_id TEXT, name TEXT NOT NULL, description TEXT, icon TEXT, cover_url TEXT, sort_order INTEGER, created_at TEXT, updated_at TEXT, deleted_at TEXT);
    CREATE TABLE nodes (
      id TEXT PRIMARY KEY, user_id TEXT, parent_id TEXT, type TEXT NOT NULL, name TEXT NOT NULL,
      sort_order INTEGER, cover_url TEXT, space_id TEXT, category TEXT,
      rating REAL, review_notes TEXT, review_tags TEXT, review_criteria TEXT, rated_at TEXT,
      user_edited_fields TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT, version INTEGER
    );
    CREATE TABLE tracks (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, node_id TEXT NOT NULL,
      title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT NOT NULL, year INTEGER,
      format TEXT, catalog_no TEXT, barcode TEXT, mbid TEXT, isrc TEXT,
      length INTEGER, bpm REAL, key TEXT, sort_order INTEGER, cover_url TEXT,
      played_at INTEGER, rating REAL, review_notes TEXT, review_tags TEXT, is_pick INTEGER,
      rated_at TEXT, user_edited_fields TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT, version INTEGER
    );
    CREATE TABLE curator_overrides (
      id INTEGER PRIMARY KEY AUTOINCREMENT, entity_type TEXT NOT NULL, entity_key TEXT NOT NULL,
      man_code TEXT, display_name TEXT NOT NULL, artist_name TEXT, album_name TEXT,
      external_ids_json TEXT, overrides_json TEXT, priority_fields_json TEXT, is_locked INTEGER,
      curator_note TEXT, updated_by TEXT, created_at TEXT, updated_at TEXT
    );
    CREATE TABLE man_registry (
      man_code TEXT PRIMARY KEY, entity_type TEXT NOT NULL, entity_key TEXT NOT NULL,
      display_name TEXT NOT NULL, artist_name TEXT, album_name TEXT, external_ids_json TEXT, updated_at TEXT
    );
    CREATE TABLE curator_override_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT, override_id INTEGER, entity_type TEXT NOT NULL,
      entity_key TEXT NOT NULL, display_name TEXT NOT NULL, action TEXT NOT NULL,
      previous_overrides_json TEXT, new_overrides_json TEXT, curator_note TEXT, actor TEXT, created_at TEXT
    );
  `);

  db.prepare(`INSERT INTO users VALUES (?, ?, NULL, ?, '', ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`)
    .run('usr_local_admin', 'local@fmsort.app', 'Local Admin', 'admin');
  db.prepare(`INSERT INTO spaces VALUES ('default', 'usr_local_admin', 'Main', '', '', '', 0, '2026-01-01T00:00:00Z', NULL, NULL)`).run();
  db.prepare(`INSERT INTO settings VALUES ('catalog_provider_mode', 'hybrid')`).run();
  db.prepare(`INSERT INTO user_settings VALUES ('usr_local_admin', 'rate_scale', '5stars')`).run();

  // Insert child/grandchild BEFORE root to verify topological parent-before-child export order!
  db.prepare(`
    INSERT INTO nodes VALUES ('node_grandchild', 'usr_local_admin', 'node_child', 'Album', 'Loveless', 0, '', 'default', 'Collection', 5.0, 'Classic', '["shoegaze"]', '{"sound":5}', '2026-02-01T00:00:00Z', '["cover_url"]', '2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z', NULL, 2)
  `).run();
  db.prepare(`
    INSERT INTO nodes VALUES ('node_child', 'usr_local_admin', 'node_root', 'Artist', 'My Bloody Valentine', 0, '', 'default', NULL, NULL, '', '[]', '{}', NULL, '[]', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', NULL, 1)
  `).run();
  db.prepare(`
    INSERT INTO nodes VALUES ('node_root', 'usr_local_admin', NULL, 'Folder', 'Shoegaze', 0, '', 'default', 'Crate', NULL, '', '[]', '{}', NULL, '[]', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', NULL, 1)
  `).run();

  db.prepare(`
    INSERT INTO tracks (user_id, node_id, title, artist, album, year, format, isrc, length, bpm, sort_order, cover_url, played_at, rating, review_notes, review_tags, is_pick, user_edited_fields, created_at, version)
    VALUES ('usr_local_admin', 'node_grandchild', 'Only Shallow', 'My Bloody Valentine', 'Loveless', 1991, 'FLAC', 'GBCRE9100001', 257, 120, 0, '', 1765000000, 5.0, 'Fuzzy opener', '["loud"]', 1, '["title"]', '2026-01-01T00:00:00Z', 1)
  `).run();

  db.prepare(`
    INSERT INTO curator_overrides (entity_type, entity_key, man_code, display_name, artist_name, album_name, external_ids_json, overrides_json, priority_fields_json, is_locked, curator_note, updated_by, created_at, updated_at)
    VALUES ('artist', 'the passions', 'MAN-A-DEAD1234', 'The Passions', 'The Passions', '', '{}', '{"bio":"UK post-punk band"}', '["bio","picture"]', 1, 'Fix Beach Boys wiki mixup', 'curator', '2026-02-01T00:00:00Z', '2026-02-01T00:00:00Z')
  `).run();
  db.prepare(`
    INSERT INTO man_registry VALUES ('MAN-A-DEAD1234', 'artist', 'the passions', 'The Passions', 'The Passions', '', '{}', '2026-02-01T00:00:00Z')
  `).run();
  db.prepare(`
    INSERT INTO curator_override_history (override_id, entity_type, entity_key, display_name, action, previous_overrides_json, new_overrides_json, curator_note, actor, created_at)
    VALUES (1, 'artist', 'the passions', 'The Passions', 'upsert', '{}', '{"bio":"UK post-punk band"}', 'Fix Beach Boys wiki mixup', 'curator', '2026-02-01T00:00:00Z')
  `).run();

  return db;
}

test('POSTGRES_SCHEMA_SQL includes all 001-009 tables, world catalog tables, and TSVECTOR/GIN indexes', () => {
  const requiredTables = [
    'users',
    'sessions',
    'oauth_accounts',
    'settings',
    'user_settings',
    'user_workspaces',
    'spaces',
    'nodes',
    'tracks',
    'curator_overrides',
    'man_registry',
    'curator_override_history',
    'catalog_artists',
    'catalog_albums',
    'catalog_tracks',
    'catalog_sync_jobs',
  ];
  for (const tbl of requiredTables) {
    assert.ok(
      POSTGRES_SCHEMA_SQL.includes(`CREATE TABLE IF NOT EXISTS ${tbl}`),
      `Expected POSTGRES_SCHEMA_SQL to define table ${tbl}`
    );
  }
  assert.ok(POSTGRES_SCHEMA_SQL.includes('TSVECTOR GENERATED ALWAYS AS'));
  assert.ok(POSTGRES_SCHEMA_SQL.includes('USING GIN(search_tsv)'));
  assert.ok(POSTGRES_SCHEMA_SQL.includes('priority_fields_json JSONB'));
  assert.ok(POSTGRES_SCHEMA_SQL.includes('user_edited_fields JSONB'));
});

test('topologicalSortNodes emits ancestors before descendants across arbitrary crate depth', () => {
  const sorted = topologicalSortNodes([
    { id: 'c', parent_id: 'b' },
    { id: 'b', parent_id: 'a' },
    { id: 'a', parent_id: null },
  ]);
  assert.deepEqual(
    sorted.map(n => n.id),
    ['a', 'b', 'c']
  );
});

test('lossless exporter builds v2.0.0 payload, Postgres DDL+data SQL, and valid catalog NDJSON', () => {
  const libDb = createSampleLibraryDb();
  const catDb = new DatabaseSync(':memory:');
  catDb.exec(CATALOG_SCHEMA_SQL);
  catDb.prepare(`
    INSERT INTO catalog_artists (id, man_code, name, origin, genres_json, source)
    VALUES ('the passions', 'MAN-A-DEAD1234', 'The Passions', 'London, UK', '["Post-Punk"]', 'curator')
  `).run();
  catDb.prepare(`
    INSERT INTO catalog_albums (id, man_code, artist_id, artist_name, title, year, label, source)
    VALUES ('the passions::thirty thousand feet', 'MAN-R-BEEF1234', 'the passions', 'The Passions', 'Thirty Thousand Feet Over China', 1981, 'Polydor', 'curator')
  `).run();

  const payload = buildExportPayload({
    libraryReader: nodeSqlReader(libDb),
    catalogReader: nodeSqlReader(catDb),
  });

  assert.equal(payload.version, '2.0.0');
  assert.equal(payload.stats.usersCount, 1);
  assert.equal(payload.stats.nodesCount, 3);
  assert.equal(payload.stats.tracksCount, 1);
  assert.equal(payload.stats.curatorOverridesCount, 1);
  assert.equal(payload.stats.catalogArtistsCount, 1);
  assert.equal(payload.stats.catalogAlbumsCount, 1);

  const sql = buildPostgresSqlDump(payload, { includeSchema: true });
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS curator_overrides'));
  assert.ok(sql.includes("INSERT INTO curator_overrides"));
  assert.ok(sql.includes("'[\"bio\",\"picture\"]'::jsonb"));
  assert.ok(sql.includes("SELECT setval(pg_get_serial_sequence('tracks', 'id')"));

  // Ensure parent-before-child insertion order in generated SQL
  const idxRoot = sql.indexOf("VALUES ('node_root'");
  const idxChild = sql.indexOf("VALUES ('node_child'");
  const idxGrand = sql.indexOf("VALUES ('node_grandchild'");
  assert.ok(idxRoot > 0 && idxRoot < idxChild && idxChild < idxGrand);

  // Verify NDJSON export symmetry
  assert.ok(payload.catalog);
  const ndjsonLines = serializeCatalogNdjson(payload.catalog)
    .split('\n')
    .map(l => JSON.parse(l));
  assert.equal(ndjsonLines.length, 2);
  assert.equal(ndjsonLines[0].type, 'artist');
  assert.equal(ndjsonLines[0].name, 'The Passions');
  assert.equal(ndjsonLines[1].type, 'album');
  assert.equal(ndjsonLines[1].label, 'Polydor');
});

test('authContext supports single-user default and enforces session + role checks when enabled', () => {
  const emptyHeaders = new Headers();
  const localUser = resolveRequestUser({ headers: emptyHeaders, authRequired: false });
  assert.equal(localUser?.userId, 'usr_local_admin');
  assert.equal(hasCuratorPrivilege(localUser), true);

  const denied = resolveRequestUser({ headers: emptyHeaders, authRequired: true });
  assert.equal(denied, null);

  const { rawToken, tokenHash } = generateSessionToken();
  const sessionStore = {
    getSessionUser(hash: string) {
      if (hash !== tokenHash) return null;
      return {
        user_id: 'usr_2',
        email: 'curator@fmsort.app',
        display_name: 'Lead Curator',
        role: 'curator',
        expires_at: new Date(Date.now() + 60_000).toISOString(),
      };
    },
  };

  const authed = resolveRequestUser({
    headers: new Headers({ authorization: `Bearer ${rawToken}` }),
    sessionStore,
    authRequired: true,
  });
  assert.equal(authed?.userId, 'usr_2');
  assert.equal(authed?.authenticated, true);
  assert.equal(hasCuratorPrivilege(authed), true);

  const authedFromCookie = resolveRequestUser({
    headers: new Headers({ cookie: `foo=bar; fmsort_session=${encodeURIComponent(rawToken)}` }),
    sessionStore,
    authRequired: true,
  });
  assert.equal(authedFromCookie?.userId, 'usr_2');
});
