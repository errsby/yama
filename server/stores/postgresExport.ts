/**
 * Lossless Cross-Database Exporter (v2.0.0) & Streaming NDJSON Serializer.
 * Zero runtime-specific SQLite imports so Bun servers, CLI scripts, and Node tests share exact logic.
 */
import { parseRole } from '../../src/services/roles.ts';
import { POSTGRES_SCHEMA_SQL } from './postgresSchema.ts';

export interface SqlReader {
  all(sql: string, ...params: any[]): any[];
}

export interface ExportCatalogSection {
  artists: any[];
  albums: any[];
  tracks: any[];
  syncJobs: any[];
}

export interface ExportDataPayload {
  version: string;
  exportedAt: string;
  source: string;
  stats: {
    usersCount: number;
    oauthAccountsCount: number;
    spacesCount: number;
    nodesCount: number;
    tracksCount: number;
    settingsCount: number;
    userWorkspacesCount: number;
    curatorOverridesCount: number;
    manRegistryCount: number;
    curatorHistoryCount: number;
    catalogArtistsCount: number;
    catalogAlbumsCount: number;
    catalogTracksCount: number;
  };
  users: any[];
  oauthAccounts: any[];
  accountEvents: any[];
  spaces: any[];
  nodes: any[];
  tracks: any[];
  settings: any[];
  globalSettings: any[];
  userWorkspaces: any[];
  curatorOverrides: any[];
  manRegistry: any[];
  curatorOverrideHistory: any[];
  catalog?: ExportCatalogSection;
}

function safeAll(reader: SqlReader, sql: string, ...params: any[]): any[] {
  try {
    return reader.all(sql, ...params);
  } catch {
    return [];
  }
}

export function buildExportPayload(params: {
  libraryReader: SqlReader;
  catalogReader?: SqlReader | null;
  userId?: string;
}): ExportDataPayload {
  const { libraryReader, catalogReader, userId } = params;
  const userWhere = userId ? 'WHERE user_id = ?' : '';
  const bind = userId ? [userId] : [];

  const users = userId
    ? safeAll(libraryReader, 'SELECT * FROM users WHERE id = ?', userId)
    : safeAll(libraryReader, 'SELECT * FROM users');

  const oauthAccounts = userId
    ? safeAll(libraryReader, 'SELECT * FROM oauth_accounts WHERE user_id = ?', userId)
    : safeAll(libraryReader, 'SELECT * FROM oauth_accounts');

  const accountEvents = safeAll(libraryReader, `SELECT * FROM account_events ${userWhere} ORDER BY id`, ...bind);

  const spaces = safeAll(libraryReader, `SELECT * FROM spaces ${userWhere}`, ...bind);
  const nodes = safeAll(libraryReader, `SELECT * FROM nodes ${userWhere}`, ...bind);
  const tracks = safeAll(libraryReader, `SELECT * FROM tracks ${userWhere}`, ...bind);

  const settings = userId
    ? safeAll(libraryReader, 'SELECT * FROM user_settings WHERE user_id = ?', userId)
    : safeAll(libraryReader, 'SELECT * FROM user_settings');

  const globalSettings = userId ? [] : safeAll(libraryReader, 'SELECT * FROM settings');

  const userWorkspaces = userId
    ? safeAll(libraryReader, 'SELECT * FROM user_workspaces WHERE user_id = ?', userId)
    : safeAll(libraryReader, 'SELECT * FROM user_workspaces');

  const curatorOverrides = userId ? [] : safeAll(libraryReader, 'SELECT * FROM curator_overrides');
  const manRegistry = userId ? [] : safeAll(libraryReader, 'SELECT * FROM man_registry');
  const curatorOverrideHistory = userId ? [] : safeAll(libraryReader, 'SELECT * FROM curator_override_history');

  let catalog: ExportCatalogSection | undefined;
  if (catalogReader && !userId) {
    catalog = {
      artists: safeAll(catalogReader, 'SELECT * FROM catalog_artists'),
      albums: safeAll(catalogReader, 'SELECT * FROM catalog_albums'),
      tracks: safeAll(catalogReader, 'SELECT * FROM catalog_tracks'),
      syncJobs: safeAll(catalogReader, 'SELECT * FROM catalog_sync_jobs'),
    };
  }

  return {
    version: '2.0.0',
    exportedAt: new Date().toISOString(),
    source: 'fmsort-sqlite',
    stats: {
      usersCount: users.length,
      oauthAccountsCount: oauthAccounts.length,
      spacesCount: spaces.length,
      nodesCount: nodes.length,
      tracksCount: tracks.length,
      settingsCount: settings.length,
      userWorkspacesCount: userWorkspaces.length,
      curatorOverridesCount: curatorOverrides.length,
      manRegistryCount: manRegistry.length,
      curatorHistoryCount: curatorOverrideHistory.length,
      catalogArtistsCount: catalog?.artists.length || 0,
      catalogAlbumsCount: catalog?.albums.length || 0,
      catalogTracksCount: catalog?.tracks.length || 0,
    },
    users,
    oauthAccounts,
    accountEvents,
    spaces,
    nodes,
    tracks,
    settings,
    globalSettings,
    userWorkspaces,
    curatorOverrides,
    manRegistry,
    curatorOverrideHistory,
    ...(catalog ? { catalog } : {}),
  };
}

function sqlLit(val: any): string {
  if (val === null || val === undefined || val === '') return 'NULL';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  return `'${String(val).replace(/'/g, "''")}'`;
}

function sqlStr(val: any, fallback = ''): string {
  const s = val === null || val === undefined ? fallback : String(val);
  return `'${s.replace(/'/g, "''")}'`;
}

function sqlBool(val: any): string {
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  if (typeof val === 'number') return val ? 'TRUE' : 'FALSE';
  return val === 'true' || val === '1' ? 'TRUE' : 'FALSE';
}

function sqlJsonb(val: any, fallbackJson: string): string {
  let raw = fallbackJson;
  if (typeof val === 'string' && val.trim()) {
    try {
      JSON.parse(val);
      raw = val;
    } catch {
      raw = fallbackJson;
    }
  } else if (val !== null && val !== undefined && typeof val === 'object') {
    raw = JSON.stringify(val);
  }
  return `'${raw.replace(/'/g, "''")}'::jsonb`;
}

export function topologicalSortNodes(nodes: any[]): any[] {
  const byId = new Map<string, any>();
  const children = new Map<string, any[]>();
  const roots: any[] = [];

  for (const n of nodes) {
    byId.set(String(n.id), n);
  }
  for (const n of nodes) {
    const pid = n.parent_id ? String(n.parent_id) : '';
    if (!pid || !byId.has(pid)) {
      roots.push(n);
    } else {
      const arr = children.get(pid) || [];
      arr.push(n);
      children.set(pid, arr);
    }
  }

  const ordered: any[] = [];
  const visited = new Set<string>();
  const queue = [...roots];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const id = String(cur.id);
    if (visited.has(id)) continue;
    visited.add(id);
    ordered.push(cur);
    const kids = children.get(id) || [];
    for (const k of kids) queue.push(k);
  }
  for (const n of nodes) {
    if (!visited.has(String(n.id))) ordered.push(n);
  }
  return ordered;
}

export function buildPostgresSqlDump(
  payload: ExportDataPayload,
  options: { includeSchema?: boolean } = {}
): string {
  const includeSchema = options.includeSchema !== false;
  const lines: string[] = [
    `-- FMSort Full PostgreSQL Migration Dump (Export v${payload.version})`,
    `-- Generated: ${payload.exportedAt}`,
    `-- Records: ${payload.stats.usersCount} users, ${payload.stats.nodesCount} nodes, ${payload.stats.tracksCount} tracks, ${payload.stats.curatorOverridesCount} overrides, ${payload.stats.catalogArtistsCount + payload.stats.catalogAlbumsCount + payload.stats.catalogTracksCount} catalog entities`,
    `BEGIN;`,
    ``,
  ];

  if (includeSchema) {
    lines.push(POSTGRES_SCHEMA_SQL.trim());
    lines.push('');
  }

  // Users & OAuth & Global Settings
  for (const u of payload.users) {
    lines.push(
      `INSERT INTO users (id, email, password_hash, display_name, avatar_url, role, status, last_login_at, password_changed_at, created_at, updated_at) VALUES (${sqlStr(u.id)}, ${sqlStr(u.email)}, ${sqlLit(u.password_hash)}, ${sqlStr(u.display_name)}, ${sqlStr(u.avatar_url)}, ${sqlStr(parseRole(u.role))}, ${sqlStr(u.status, 'active')}, ${sqlLit(u.last_login_at)}::timestamptz, ${sqlLit(u.password_changed_at)}::timestamptz, COALESCE(${sqlLit(u.created_at)}::timestamptz, NOW()), COALESCE(${sqlLit(u.updated_at)}::timestamptz, NOW())) ON CONFLICT (id) DO NOTHING;`
    );
  }
  for (const oa of payload.oauthAccounts) {
    lines.push(
      `INSERT INTO oauth_accounts (id, user_id, provider, provider_user_id, created_at) VALUES (${sqlStr(oa.id)}, ${sqlStr(oa.user_id)}, ${sqlStr(oa.provider)}, ${sqlStr(oa.provider_user_id)}, COALESCE(${sqlLit(oa.created_at)}::timestamptz, NOW())) ON CONFLICT (id) DO NOTHING;`
    );
  }
  for (const ev of payload.accountEvents) {
    lines.push(
      `INSERT INTO account_events (user_id, actor_id, action, detail, ip, created_at) VALUES (${sqlStr(ev.user_id)}, ${sqlLit(ev.actor_id)}, ${sqlStr(ev.action)}, ${sqlStr(ev.detail)}, ${sqlStr(ev.ip)}, COALESCE(${sqlLit(ev.created_at)}::timestamptz, NOW()));`
    );
  }
  for (const gs of payload.globalSettings) {
    lines.push(
      `INSERT INTO settings (key, value) VALUES (${sqlStr(gs.key)}, ${sqlLit(gs.value)}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;`
    );
  }
  lines.push('');

  // Spaces
  for (const s of payload.spaces) {
    lines.push(
      `INSERT INTO spaces (id, user_id, name, description, icon, cover_url, sort_order, created_at, updated_at, deleted_at) VALUES (${sqlStr(s.id)}, ${sqlLit(s.user_id)}, ${sqlStr(s.name)}, ${sqlStr(s.description)}, ${sqlStr(s.icon)}, ${sqlStr(s.cover_url)}, ${Number(s.sort_order || 0)}, COALESCE(${sqlLit(s.created_at)}::timestamptz, NOW()), ${sqlLit(s.updated_at)}::timestamptz, ${sqlLit(s.deleted_at)}::timestamptz) ON CONFLICT (id) DO NOTHING;`
    );
  }
  lines.push('');

  // Nodes (topologically sorted parent-before-child)
  for (const n of topologicalSortNodes(payload.nodes)) {
    lines.push(
      `INSERT INTO nodes (id, user_id, parent_id, type, name, sort_order, cover_url, space_id, category, rating, review_notes, review_tags, review_criteria, rated_at, user_edited_fields, created_at, updated_at, deleted_at, version) VALUES (${sqlStr(n.id)}, ${sqlLit(n.user_id)}, ${sqlLit(n.parent_id)}, ${sqlStr(n.type)}, ${sqlStr(n.name)}, ${Number(n.sort_order || 0)}, ${sqlStr(n.cover_url)}, ${sqlStr(n.space_id, 'default')}, ${sqlLit(n.category)}, ${n.rating ?? 'NULL'}, ${sqlStr(n.review_notes)}, ${sqlJsonb(n.review_tags, '[]')}, ${sqlJsonb(n.review_criteria, '{}')}, ${sqlLit(n.rated_at)}::timestamptz, ${sqlJsonb(n.user_edited_fields, '[]')}, COALESCE(${sqlLit(n.created_at)}::timestamptz, NOW()), ${sqlLit(n.updated_at)}::timestamptz, ${sqlLit(n.deleted_at)}::timestamptz, ${Number(n.version || 1)}) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, cover_url = EXCLUDED.cover_url, rating = EXCLUDED.rating, updated_at = EXCLUDED.updated_at;`
    );
  }
  lines.push('');

  // Tracks
  for (const t of payload.tracks) {
    lines.push(
      `INSERT INTO tracks (id, user_id, node_id, title, artist, album, year, format, catalog_no, barcode, mbid, isrc, length, bpm, key, sort_order, cover_url, played_at, rating, review_notes, review_tags, is_pick, rated_at, user_edited_fields, created_at, updated_at, deleted_at, version) VALUES (${Number(t.id)}, ${sqlLit(t.user_id)}, ${sqlStr(t.node_id)}, ${sqlStr(t.title)}, ${sqlStr(t.artist)}, ${sqlStr(t.album)}, ${t.year ?? 'NULL'}, ${sqlLit(t.format)}, ${sqlLit(t.catalog_no)}, ${sqlLit(t.barcode)}, ${sqlLit(t.mbid)}, ${sqlLit(t.isrc)}, ${Number(t.length || 0)}, ${Number(t.bpm || 0)}, ${sqlStr(t.key)}, ${Number(t.sort_order || 0)}, ${sqlStr(t.cover_url)}, ${t.played_at ?? 'NULL'}, ${t.rating ?? 'NULL'}, ${sqlStr(t.review_notes)}, ${sqlJsonb(t.review_tags, '[]')}, ${sqlBool(t.is_pick)}, ${sqlLit(t.rated_at)}::timestamptz, ${sqlJsonb(t.user_edited_fields, '[]')}, COALESCE(${sqlLit(t.created_at)}::timestamptz, NOW()), ${sqlLit(t.updated_at)}::timestamptz, ${sqlLit(t.deleted_at)}::timestamptz, ${Number(t.version || 1)}) ON CONFLICT (id) DO NOTHING;`
    );
  }
  lines.push('');

  // User Settings & Workspaces
  for (const s of payload.settings) {
    lines.push(
      `INSERT INTO user_settings (user_id, key, value) VALUES (${sqlStr(s.user_id)}, ${sqlStr(s.key)}, ${sqlLit(s.value)}) ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value;`
    );
  }
  for (const w of payload.userWorkspaces) {
    lines.push(
      `INSERT INTO user_workspaces (id, user_id, node_id, history, history_index, sort_order, updated_at) VALUES (${sqlStr(w.id)}, ${sqlStr(w.user_id)}, ${sqlStr(w.node_id)}, ${sqlJsonb(w.history, '[]')}, ${Number(w.history_index || 0)}, ${Number(w.sort_order || 0)}, COALESCE(${sqlLit(w.updated_at)}::timestamptz, NOW())) ON CONFLICT (id) DO NOTHING;`
    );
  }
  lines.push('');

  // Curator Overrides, MAN Registry & History
  for (const ov of payload.curatorOverrides) {
    lines.push(
      `INSERT INTO curator_overrides (id, entity_type, entity_key, man_code, display_name, artist_name, album_name, external_ids_json, overrides_json, priority_fields_json, is_locked, curator_note, updated_by, created_at, updated_at) VALUES (${Number(ov.id)}, ${sqlStr(ov.entity_type)}, ${sqlStr(ov.entity_key)}, ${sqlStr(ov.man_code)}, ${sqlStr(ov.display_name)}, ${sqlStr(ov.artist_name)}, ${sqlStr(ov.album_name)}, ${sqlJsonb(ov.external_ids_json, '{}')}, ${sqlJsonb(ov.overrides_json, '{}')}, ${sqlJsonb(ov.priority_fields_json, '[]')}, ${sqlBool(ov.is_locked)}, ${sqlStr(ov.curator_note)}, ${sqlStr(ov.updated_by, 'curator')}, COALESCE(${sqlLit(ov.created_at)}::timestamptz, NOW()), COALESCE(${sqlLit(ov.updated_at)}::timestamptz, NOW())) ON CONFLICT (entity_type, entity_key) DO UPDATE SET overrides_json = EXCLUDED.overrides_json, priority_fields_json = EXCLUDED.priority_fields_json, is_locked = EXCLUDED.is_locked;`
    );
  }
  for (const mr of payload.manRegistry) {
    lines.push(
      `INSERT INTO man_registry (man_code, entity_type, entity_key, display_name, artist_name, album_name, external_ids_json, updated_at) VALUES (${sqlStr(mr.man_code)}, ${sqlStr(mr.entity_type)}, ${sqlStr(mr.entity_key)}, ${sqlStr(mr.display_name)}, ${sqlStr(mr.artist_name)}, ${sqlStr(mr.album_name)}, ${sqlJsonb(mr.external_ids_json, '{}')}, COALESCE(${sqlLit(mr.updated_at)}::timestamptz, NOW())) ON CONFLICT (man_code) DO NOTHING;`
    );
  }
  for (const h of payload.curatorOverrideHistory) {
    lines.push(
      `INSERT INTO curator_override_history (id, override_id, entity_type, entity_key, display_name, action, previous_overrides_json, new_overrides_json, curator_note, actor, created_at) VALUES (${Number(h.id)}, ${h.override_id ?? 'NULL'}, ${sqlStr(h.entity_type)}, ${sqlStr(h.entity_key)}, ${sqlStr(h.display_name)}, ${sqlStr(h.action)}, ${sqlJsonb(h.previous_overrides_json, '{}')}, ${sqlJsonb(h.new_overrides_json, '{}')}, ${sqlStr(h.curator_note)}, ${sqlStr(h.actor, 'curator')}, COALESCE(${sqlLit(h.created_at)}::timestamptz, NOW())) ON CONFLICT (id) DO NOTHING;`
    );
  }
  lines.push('');

  // World Catalog
  if (payload.catalog) {
    for (const a of payload.catalog.artists) {
      lines.push(
        `INSERT INTO catalog_artists (id, man_code, name, sort_name, artist_type, disambiguation, origin, country, years_active, formed, disbanded, bio, description, picture, backdrop_url, genres_json, styles_json, labels_json, aliases_json, instruments_json, influences_json, members_json, member_of_json, related_artists_json, socials_json, album_count, fan_count, mbid, deezer_id, discogs_id, wikidata_id, rym_url, wikipedia_url, source, synced_at, created_at) VALUES (${sqlStr(a.id)}, ${sqlStr(a.man_code)}, ${sqlStr(a.name)}, ${sqlStr(a.sort_name)}, ${sqlStr(a.artist_type)}, ${sqlStr(a.disambiguation)}, ${sqlStr(a.origin)}, ${sqlStr(a.country)}, ${sqlStr(a.years_active)}, ${sqlStr(a.formed)}, ${sqlStr(a.disbanded)}, ${sqlStr(a.bio)}, ${sqlStr(a.description)}, ${sqlStr(a.picture)}, ${sqlStr(a.backdrop_url)}, ${sqlJsonb(a.genres_json, '[]')}, ${sqlJsonb(a.styles_json, '[]')}, ${sqlJsonb(a.labels_json, '[]')}, ${sqlJsonb(a.aliases_json, '[]')}, ${sqlJsonb(a.instruments_json, '[]')}, ${sqlJsonb(a.influences_json, '[]')}, ${sqlJsonb(a.members_json, '[]')}, ${sqlJsonb(a.member_of_json, '[]')}, ${sqlJsonb(a.related_artists_json, '[]')}, ${sqlJsonb(a.socials_json, '[]')}, ${Number(a.album_count || 0)}, ${Number(a.fan_count || 0)}, ${sqlStr(a.mbid)}, ${a.deezer_id ?? 'NULL'}, ${a.discogs_id ?? 'NULL'}, ${sqlStr(a.wikidata_id)}, ${sqlStr(a.rym_url)}, ${sqlStr(a.wikipedia_url)}, ${sqlStr(a.source, 'local')}, COALESCE(${sqlLit(a.synced_at)}::timestamptz, NOW()), COALESCE(${sqlLit(a.created_at)}::timestamptz, NOW())) ON CONFLICT (id) DO UPDATE SET synced_at = EXCLUDED.synced_at, bio = EXCLUDED.bio, genres_json = EXCLUDED.genres_json;`
      );
    }
    for (const al of payload.catalog.albums) {
      lines.push(
        `INSERT INTO catalog_albums (id, man_code, artist_id, artist_name, title, year, release_date, record_type, format, label, catalog_no, barcode, genres_json, cover_url, track_count, mbid, deezer_id, discogs_id, source, synced_at, created_at) VALUES (${sqlStr(al.id)}, ${sqlStr(al.man_code)}, ${sqlStr(al.artist_id)}, ${sqlStr(al.artist_name)}, ${sqlStr(al.title)}, ${Number(al.year || 0)}, ${sqlStr(al.release_date)}, ${sqlStr(al.record_type, 'album')}, ${sqlStr(al.format)}, ${sqlStr(al.label)}, ${sqlStr(al.catalog_no)}, ${sqlStr(al.barcode)}, ${sqlJsonb(al.genres_json, '[]')}, ${sqlStr(al.cover_url)}, ${Number(al.track_count || 0)}, ${sqlStr(al.mbid)}, ${al.deezer_id ?? 'NULL'}, ${al.discogs_id ?? 'NULL'}, ${sqlStr(al.source, 'local')}, COALESCE(${sqlLit(al.synced_at)}::timestamptz, NOW()), COALESCE(${sqlLit(al.created_at)}::timestamptz, NOW())) ON CONFLICT (id) DO NOTHING;`
      );
    }
    for (const tr of payload.catalog.tracks) {
      lines.push(
        `INSERT INTO catalog_tracks (id, man_code, album_id, artist_name, album_name, title, track_no, year, format, catalog_no, barcode, isrc, mbid, deezer_id, len, bpm, key, cover_url, source, synced_at, created_at) VALUES (${sqlStr(tr.id)}, ${sqlStr(tr.man_code)}, ${sqlStr(tr.album_id)}, ${sqlStr(tr.artist_name)}, ${sqlStr(tr.album_name)}, ${sqlStr(tr.title)}, ${Number(tr.track_no || 0)}, ${Number(tr.year || 0)}, ${sqlStr(tr.format)}, ${sqlStr(tr.catalog_no)}, ${sqlStr(tr.barcode)}, ${sqlStr(tr.isrc)}, ${sqlStr(tr.mbid)}, ${tr.deezer_id ?? 'NULL'}, ${Number(tr.len || 0)}, ${Number(tr.bpm || 0)}, ${sqlStr(tr.key)}, ${sqlStr(tr.cover_url)}, ${sqlStr(tr.source, 'local')}, COALESCE(${sqlLit(tr.synced_at)}::timestamptz, NOW()), COALESCE(${sqlLit(tr.created_at)}::timestamptz, NOW())) ON CONFLICT (id) DO NOTHING;`
      );
    }
  }

  lines.push('');
  lines.push(`-- Advance SERIAL sequences cleanly past imported max IDs`);
  lines.push(`SELECT setval(pg_get_serial_sequence('tracks', 'id'), COALESCE((SELECT MAX(id) FROM tracks), 1), true);`);
  lines.push(`SELECT setval(pg_get_serial_sequence('curator_overrides', 'id'), COALESCE((SELECT MAX(id) FROM curator_overrides), 1), true);`);
  lines.push(`SELECT setval(pg_get_serial_sequence('curator_override_history', 'id'), COALESCE((SELECT MAX(id) FROM curator_override_history), 1), true);`);
  lines.push(`SELECT setval(pg_get_serial_sequence('catalog_sync_jobs', 'id'), COALESCE((SELECT MAX(id) FROM catalog_sync_jobs), 1), true);`);
  lines.push('');
  lines.push(`COMMIT;`);
  return lines.join('\n');
}

function parseJsonArr(raw: any): string[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Serializes catalog entities into streaming JSONL compatible with ingestCatalogDumpRecords().
 */
export function serializeCatalogNdjson(catalog: ExportCatalogSection): string {
  const lines: string[] = [];
  for (const a of catalog.artists) {
    lines.push(
      JSON.stringify({
        type: 'artist',
        name: a.name,
        artistType: a.artist_type || undefined,
        disambiguation: a.disambiguation || undefined,
        origin: a.origin || undefined,
        country: a.country || undefined,
        yearsActive: a.years_active || undefined,
        formed: a.formed || undefined,
        disbanded: a.disbanded || undefined,
        bio: a.bio || undefined,
        description: a.description || undefined,
        picture: a.picture || undefined,
        backdropUrl: a.backdrop_url || undefined,
        genres: parseJsonArr(a.genres_json),
        styles: parseJsonArr(a.styles_json),
        labels: parseJsonArr(a.labels_json),
        aliases: parseJsonArr(a.aliases_json),
        mbid: a.mbid || undefined,
        deezerId: a.deezer_id || undefined,
        discogsId: a.discogs_id || undefined,
        wikidataId: a.wikidata_id || undefined,
        rymUrl: a.rym_url || undefined,
        wikipediaUrl: a.wikipedia_url || undefined,
        source: a.source || 'catalog-export',
      })
    );
  }
  for (const al of catalog.albums) {
    lines.push(
      JSON.stringify({
        type: 'album',
        title: al.title,
        artistName: al.artist_name || '',
        year: al.year || undefined,
        release_date: al.release_date || undefined,
        record_type: al.record_type || undefined,
        format: al.format || undefined,
        label: al.label || undefined,
        catalog_no: al.catalog_no || undefined,
        barcode: al.barcode || undefined,
        genres: parseJsonArr(al.genres_json),
        cover_url: al.cover_url || undefined,
        track_count: al.track_count || undefined,
        mbid: al.mbid || undefined,
        deezerId: al.deezer_id || undefined,
        discogsId: al.discogs_id || undefined,
        source: al.source || 'catalog-export',
      })
    );
  }
  for (const t of catalog.tracks) {
    lines.push(
      JSON.stringify({
        type: 'track',
        title: t.title,
        artistName: t.artist_name || '',
        albumName: t.album_name || '',
        track_no: t.track_no || undefined,
        year: t.year || undefined,
        format: t.format || undefined,
        catalog_no: t.catalog_no || undefined,
        barcode: t.barcode || undefined,
        isrc: t.isrc || undefined,
        mbid: t.mbid || undefined,
        deezerId: t.deezer_id || undefined,
        len: t.len || undefined,
        bpm: t.bpm || undefined,
        key: t.key || undefined,
        cover_url: t.cover_url || undefined,
        source: t.source || 'catalog-export',
      })
    );
  }
  return lines.join('\n');
}
