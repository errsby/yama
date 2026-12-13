import { Database } from 'bun:sqlite';
import fs, { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  db as libraryDb,
  getAllTracks,
  getFullTree, getLibraryOwnerIds,
  getSetting,
  setSetting,
  type NodeRecord,
} from './db';
import { type CatalogProviderMode } from './catalogSchema';
import { COMPACT_COMPAT_VIEWS_SQL, COMPACT_FTS_SQL, COMPACT_INDEXES_SQL, COMPACT_TABLES_SQL } from './catalogCompactSchema';
import { ftsTerms, publicId, readAlbum, readArtistProfile, readDiscoverArtist, searchCatalog, uuidFromBlob } from './catalogStore';
import { artistKey, deleteCatalogRow, setColumns, upsertAlbum, upsertArtist, upsertTrack, type ArtistInput } from './catalogWrite';
import { registerManEntity } from './curatorOverrides';
import { computeManCode, normalizeCuratorKey } from '../src/services/curatorTypes';
import type { ArtistProfileData } from '../src/services/artistProfileShared';
import { getArtistProfile } from './artistProfile';
import {
  getDeezerArtistDetails,
  getDeezerCooldownRemainingMs,
  getDeezerReleaseDetails,
  searchDeezerArtists,
  searchDeezerReleases,
  searchDeezerTracks,
} from './deezer';
import {
  downloadAndIngestMbLatest,
  getMbImportProgress,
  ingestMbArchiveFile,
  listLocalMbDumpFiles,
  type MbBulkDbAdapter,
  type MbEntityDataset,
} from './importers/musicbrainzDump';
import { createContinuousEnricher, type EnricherStatus } from './importers/continuousEnricher';
import { reconcileArtist, type ReconcileSources } from './importers/catalogReconcile';

export const CATALOG_DB_PATH = 'data/catalog.db';
/** Compact artists.id position; the old wide-layout rowid position (catalog_enricher_cursor_rowid) is not reused. */
const ENRICHER_CURSOR_KEY = 'catalog_enricher_cursor_compact';
const CATALOG_BUSY_TIMEOUT_MS = 30000;

mkdirSync(dirname(CATALOG_DB_PATH), { recursive: true });

export const catalogDb = new Database(CATALOG_DB_PATH, { create: true });
catalogDb.exec('PRAGMA journal_mode = WAL;');
catalogDb.exec('PRAGMA synchronous = NORMAL;');
catalogDb.exec(`PRAGMA busy_timeout = ${CATALOG_BUSY_TIMEOUT_MS};`);
catalogDb.exec('PRAGMA journal_size_limit = 33554432;');
catalogDb.exec('PRAGMA cache_size = -16384;');
catalogDb.exec('PRAGMA foreign_keys = ON;');

/** World Sync's guessed cover URL. About a third do not exist; see catalogCovers.ts. */
export const CAA_GUESS = /^https?:\/\/coverartarchive\.org\/release-group\/([0-9a-f-]{36})\/front-250$/;

/** Rewrites a guessed cover URL to the self-healing endpoint; every other URL passes through. */
export function coverUrlForClient(url: string | null | undefined): string {
  const mbid = url?.match(CAA_GUESS)?.[1];
  return mbid ? `/api/media/cover/${mbid}` : url || '';
}

let catalogInitialized = false;

/** Catalog jobs log, unchanged from the wide layout. */
const SYNC_JOBS_SQL = `
  CREATE TABLE IF NOT EXISTS catalog_sync_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'completed',
    summary TEXT NOT NULL DEFAULT '',
    items_added INTEGER NOT NULL DEFAULT 0,
    items_updated INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`;
// Only the process that actually ran the harvester may persist its cursor/stats; any other process
// holds a stale copy from startup and would rewind the harvester's progress on exit.
let enricherStartedHere = false;

const MAINTENANCE_PAUSE_KEY = 'catalog_maintenance_until';

/** Asks the harvester (in any process) to pause until the given epoch ms; 0 resumes it. */
export function setCatalogMaintenancePause(untilMs: number) {
  setSetting(MAINTENANCE_PAUSE_KEY, String(untilMs));
}

function getCatalogMaintenancePauseMs(): number {
  return Math.max(0, Number(getSetting(MAINTENANCE_PAUSE_KEY) || 0) - Date.now());
}

export function flushCatalogPersistence(truncateWal = false) {
  try {
    if (enricherStartedHere) {
      setSetting(ENRICHER_CURSOR_KEY, String(enricherCursorRowId || 0));
      const st = continuousEnricher.getStatus();
      setSetting(
        'catalog_enricher_stats_json',
        JSON.stringify({
          artistsProcessed: st.artistsProcessed,
          rowsFilled: st.rowsFilled,
          albumsAdded: st.albumsAdded,
          tracksAdded: st.tracksAdded,
          relatedDiscovered: st.relatedDiscovered,
          errorsCount: st.errorsCount,
        })
      );
    }
    // Truncating waits for every reader; on shutdown a long-running one must not push us past systemd's kill timeout
    if (truncateWal) catalogDb.exec('PRAGMA busy_timeout = 3000;');
    catalogDb.exec(truncateWal ? 'PRAGMA wal_checkpoint(TRUNCATE);' : 'PRAGMA wal_checkpoint(PASSIVE);');
    if (truncateWal) catalogDb.exec(`PRAGMA busy_timeout = ${CATALOG_BUSY_TIMEOUT_MS};`);
  } catch (err) {
    console.warn('[CatalogDB] Checkpoint/flush warning:', err);
  }
}

export function initCatalogDb() {
  if (catalogInitialized) return;
  const layout = catalogDb
    .query("SELECT SUM(name = 'catalog_artists' AND type = 'table') AS wide, SUM(name = 'artists') AS compact FROM sqlite_master")
    .get() as { wide: number | null; compact: number | null };
  if (layout.wide && !layout.compact) {
    // Never add compact tables to an old wide catalog: convert it first (AGENT_HANDOFF.md, "Catalog switch")
    throw new Error(`${CATALOG_DB_PATH} uses the old wide layout; this server needs the compact catalog`);
  }
  catalogDb.exec(COMPACT_TABLES_SQL);
  const trackListCols = catalogDb.query('PRAGMA table_info(album_tracks)').all() as Array<{ name: string }>;
  if (!trackListCols.some(c => c.name === 'deezer_id')) {
    // Per-release Deezer track ids (added after the first compact build); NULL costs nothing on existing rows
    catalogDb.exec('ALTER TABLE album_tracks ADD COLUMN deezer_id INTEGER;');
  }
  catalogDb.exec(COMPACT_INDEXES_SQL);
  catalogDb.exec(COMPACT_FTS_SQL);
  catalogDb.exec(SYNC_JOBS_SQL);
  catalogDb.exec(COMPACT_COMPAT_VIEWS_SQL);
  catalogInitialized = true;

  // Restore saved enricher cursor so harvests resume across restarts
  const savedCursor = Number(getSetting(ENRICHER_CURSOR_KEY) || '0');
  if (Number.isFinite(savedCursor) && savedCursor > 0) {
    enricherCursorRowId = savedCursor;
  }

  // Auto-seed once on first initialization if catalog_artists is completely empty
  const anyArtist = catalogDb.query('SELECT 1 FROM artists LIMIT 1').get();
  if (!anyArtist) {
    try {
      seedCatalogFromLibrary();
    } catch (err) {
      console.warn('[CatalogDB] Initial library seed skipped:', err);
    }
  }

  // Cleanly flush cursor + WAL on exit
  const onExit = () => {
    continuousEnricher.stop();
    flushCatalogPersistence(true);
  };
  process.once('SIGINT', onExit);
  process.once('SIGTERM', onExit);

  // Resume background continuous harvester automatically if it was left running before restart
  if (process.env.DISABLE_IN_PROCESS_ENRICHER !== 'true' && getSetting('catalog_enricher_auto_resume') === 'true') {
    let savedConcurrency = 4;
    let savedInterval = 250;
    let savedAlbumDetails = 30;
    try {
      const cfg = JSON.parse(getSetting('catalog_enricher_config_json') || '{}');
      if (cfg.concurrency) savedConcurrency = Number(cfg.concurrency);
      if (cfg.intervalMs) savedInterval = Number(cfg.intervalMs);
      if (cfg.albumDetailsLimit !== undefined) savedAlbumDetails = Number(cfg.albumDetailsLimit);
    } catch {}
    setTimeout(() => {
      try {
        startCatalogEnricher({
          concurrency: savedConcurrency,
          intervalMs: savedInterval,
          albumDetailsLimit: savedAlbumDetails,
        });
      } catch {}
    }, 1500);
  }
}

/**
 * Pages render from the local catalogue only; online sources are used by smart healing (server/heal/) to
 * fix the catalogue, never to render. The old 'online' and 'hybrid' modes need CATALOG_ONLINE_MODES=true.
 */
export function getCatalogProviderMode(): CatalogProviderMode {
  const raw = getSetting('catalog_provider_mode');
  if (process.env.CATALOG_ONLINE_MODES === 'true' && (raw === 'online' || raw === 'hybrid')) return raw;
  return 'local';
}

export function setCatalogProviderMode(mode: CatalogProviderMode): CatalogProviderMode {
  setSetting('catalog_provider_mode', mode);
  return mode;
}

function safeJsonArray<T = any>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as T[];
    } catch {}
  }
  return [];
}

export function logSyncJob(params: {
  source: string;
  status?: string;
  summary: string;
  itemsAdded: number;
  itemsUpdated: number;
  durationMs: number;
  error?: string;
}) {
  initCatalogDb();
  catalogDb
    .prepare(`
      INSERT INTO catalog_sync_jobs (source, status, summary, items_added, items_updated, duration_ms, error)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      params.source,
      params.status || 'completed',
      params.summary,
      params.itemsAdded,
      params.itemsUpdated,
      params.durationMs,
      params.error || ''
    );
}

/** Sources whose rows are not worth a MAN registry entry (bulk background work). */
const BULK_SOURCES = new Set(['continuous-enricher', 'related-discovery']);

export function upsertCatalogArtist(
  input: Partial<ArtistProfileData> & { name: string; source?: string; mbid?: string; discogsId?: number; wikidataId?: string }
): { id: string; manCode: string; inserted: boolean } {
  initCatalogDb();
  const cleanName = input.name.trim();
  const key = artistKey(cleanName);
  if (!key) throw new Error('Artist name is required');
  const manCode = computeManCode('artist', key);
  const { row, inserted } = upsertArtist(catalogDb, input as ArtistInput);

  if (!BULK_SOURCES.has(input.source || '')) {
    try {
      registerManEntity({
        entityType: 'artist',
        entityKey: key,
        displayName: cleanName,
        artistName: cleanName,
        externalIds: { deezerId: input.deezerId, mbid: input.mbid },
      });
    } catch {}
  }
  return { id: String(publicId(row as any)), manCode, inserted };
}

export function upsertCatalogAlbum(input: {
  title: string;
  artistName?: string;
  year?: number;
  release_date?: string;
  record_type?: string;
  format?: string;
  label?: string;
  catalog_no?: string;
  barcode?: string;
  genres?: string[];
  cover_url?: string;
  track_count?: number;
  mbid?: string;
  deezerId?: number;
  discogsId?: number;
  source?: string;
}): { id: string; manCode: string; inserted: boolean } {
  initCatalogDb();
  const title = input.title.trim();
  const artistName = (input.artistName || '').trim();
  const key = normalizeCuratorKey('album', { artist: artistName, title });
  if (!key) throw new Error('Album title is required');
  const manCode = computeManCode('album', key);
  const { row, inserted } = upsertAlbum(catalogDb, { ...input, barcode: input.barcode === '—' ? undefined : input.barcode });

  if (!BULK_SOURCES.has(input.source || '')) {
    try {
      registerManEntity({
        entityType: 'album',
        entityKey: key,
        displayName: title,
        artistName,
        albumName: title,
        externalIds: { deezerId: input.deezerId, mbid: input.mbid },
      });
    } catch {}
  }
  return { id: String(publicId(row as any)), manCode, inserted };
}

export function upsertCatalogTrack(input: {
  title: string;
  artistName?: string;
  albumName?: string;
  track_no?: number;
  year?: number;
  format?: string;
  catalog_no?: string;
  barcode?: string;
  isrc?: string;
  mbid?: string;
  deezerId?: number;
  len?: number;
  bpm?: number;
  key?: string;
  cover_url?: string;
  source?: string;
}): { id: string; manCode: string; inserted: boolean } {
  initCatalogDb();
  const title = input.title.trim();
  const artistName = (input.artistName || '').trim();
  const key = normalizeCuratorKey('track', { artist: artistName, title });
  if (!key) throw new Error('Track title is required');
  // Library tracks keep "deezer-123" in their MBID field; only real MusicBrainz ids are stored as MBIDs
  const deezerFromMb = Number(String(input.mbid || '').match(/^deezer-(\d+)$/)?.[1]) || undefined;
  const { row, inserted } = upsertTrack(catalogDb, {
    ...input,
    deezerId: input.deezerId ?? deezerFromMb,
    mbid: deezerFromMb ? undefined : input.mbid,
  });
  return { id: row.mbid ? `mb:${uuidFromBlob(row.mbid)}` : String(row.deezer_id || `rec:${row.id}`), manCode: computeManCode('track', key), inserted };
}

export function seedCatalogFromLibrary(): {
  artistsAdded: number;
  albumsAdded: number;
  tracksAdded: number;
  durationMs: number;
} {
  initCatalogDb();
  const started = Date.now();
  const owners = getLibraryOwnerIds();
  const tree = owners.flatMap(id => getFullTree(id));
  const tracks = owners.flatMap(id => getAllTracks(id));

  let artistsAdded = 0;
  let albumsAdded = 0;
  let tracksAdded = 0;

  catalogDb.transaction(() => {
    const walk = (nodes: NodeRecord[], currentArtist = '') => {
      for (const node of nodes) {
        let nextArtist = currentArtist;
        if (node.type === 'Artist' && node.name) {
          nextArtist = node.name;
          const res = upsertCatalogArtist({
            name: node.name,
            picture: node.cover_url || node.tracks?.[0]?.cover_url || '',
            source: 'library-seed',
          });
          if (res.inserted) artistsAdded++;
        } else if (node.type === 'Album' && node.name) {
          const artistName = currentArtist || node.tracks?.[0]?.a || '';
          const firstTr = node.tracks?.[0];
          const res = upsertCatalogAlbum({
            title: node.name,
            artistName,
            year: firstTr?.y || 0,
            format: firstTr?.f || '',
            catalog_no: firstTr?.c || '',
            barcode: firstTr?.bc || '',
            cover_url: node.cover_url || firstTr?.cover_url || '',
            track_count: node.tracks?.length || 0,
            source: 'library-seed',
          });
          if (res.inserted) albumsAdded++;
        }
        if (node.children) walk(node.children, nextArtist);
      }
    };
    walk(tree);

    for (let i = 0; i < tracks.length; i++) {
      const tr = tracks[i];
      if (!tr) continue;
      if (tr.a) {
        const arRes = upsertCatalogArtist({
          name: tr.a,
          picture: tr.cover_url || '',
          source: 'library-seed',
        });
        if (arRes.inserted) artistsAdded++;
      }
      if (tr.al) {
        const alRes = upsertCatalogAlbum({
          title: tr.al,
          artistName: tr.a,
          year: tr.y,
          format: tr.f,
          catalog_no: tr.c,
          barcode: tr.bc,
          cover_url: tr.cover_url,
          source: 'library-seed',
        });
        if (alRes.inserted) albumsAdded++;
      }
      if (tr.t) {
        const trRes = upsertCatalogTrack({
          title: tr.t,
          artistName: tr.a,
          albumName: tr.al,
          track_no: tr.sort_order || i + 1,
          year: tr.y,
          format: tr.f,
          catalog_no: tr.c,
          barcode: tr.bc,
          isrc: tr.isrc,
          mbid: tr.mb,
          len: tr.len,
          bpm: tr.bpm,
          key: tr.key,
          cover_url: tr.cover_url,
          source: 'library-seed',
        });
        if (trRes.inserted) tracksAdded++;
      }
    }
  })();

  const durationMs = Date.now() - started;
  logSyncJob({
    source: 'library-seed',
    summary: `Indexed local library into catalog.db (${artistsAdded} artists, ${albumsAdded} albums, ${tracksAdded} tracks)`,
    itemsAdded: artistsAdded + albumsAdded + tracksAdded,
    itemsUpdated: 0,
    durationMs,
  });

  return { artistsAdded, albumsAdded, tracksAdded, durationMs };
}

export function harvestArtistProfileIntoCatalog(profile: ArtistProfileData, source = 'online-harvest') {
  if (!profile?.name) return;
  try {
    const mbMatch = profile.musicbrainzUrl?.match(/\/artist\/([0-9a-f-]+)/i);
    const dgMatch = profile.discogsUrl?.match(/\/artist\/(\d+)/);
    const wdSocial = (profile.socials || []).find(s => s?.url?.includes('wikidata.org/wiki/'));
    const wdMatch = wdSocial?.url?.match(/\/wiki\/(Q\d+)/i);

    upsertCatalogArtist({
      ...profile,
      mbid: mbMatch?.[1] || undefined,
      discogsId: dgMatch?.[1] ? Number(dgMatch[1]) : undefined,
      wikidataId: wdMatch?.[1]?.toUpperCase() || undefined,
      source,
    });
  } catch {}
}

export function getCatalogArtistProfile(artistName: string, targetDb: Database = catalogDb): ArtistProfileData | null {
  if (targetDb === catalogDb) initCatalogDb();
  return readArtistProfile(targetDb, artistName);
}

export function getCatalogDiscoverArtistDetails(idOrName: string, targetDb: Database = catalogDb) {
  if (targetDb === catalogDb) initCatalogDb();
  return readDiscoverArtist(targetDb, idOrName);
}

export function getCatalogAlbumDetails(idOrKey: string) {
  initCatalogDb();
  return readAlbum(catalogDb, idOrKey);
}

export function searchCatalogLocal(rawQuery: string, limitPerType = 12): {
  artists: any[];
  albums: any[];
  tracks: any[];
  elapsedMs: number;
} {
  initCatalogDb();
  return searchCatalog(catalogDb, rawQuery, limitPerType);
}

export function rebuildCatalogFtsIndex(): { durationMs: number } {
  initCatalogDb();
  const started = Date.now();
  catalogDb.exec(`
    INSERT INTO fts_artists(fts_artists) VALUES('rebuild');
    INSERT INTO fts_albums(fts_albums) VALUES('rebuild');
    INSERT INTO fts_recordings(fts_recordings) VALUES('rebuild');
    ANALYZE;
  `);
  const durationMs = Date.now() - started;
  logSyncJob({
    source: 'fts-rebuild',
    summary: `Rebuilt all 3 FTS5 indexes & ran ANALYZE in ${durationMs}ms`,
    itemsAdded: 0,
    itemsUpdated: 0,
    durationMs,
  });
  return { durationMs };
}

export function ingestCatalogDumpRecords(
  records: any[],
  sourceLabel = 'dump-import'
): { added: number; updated: number; durationMs: number } {
  initCatalogDb();
  const started = Date.now();
  let added = 0;
  let updated = 0;

  catalogDb.transaction(() => {
    for (const item of records) {
      if (!item || typeof item !== 'object') continue;
      const kind = String(item.entityType || item.type || '').toLowerCase();
      if (kind === 'artist' || (item.name && !item.title)) {
        const res = upsertCatalogArtist({ ...item, name: String(item.name), source: sourceLabel });
        if (res.inserted) added++;
        else updated++;
      } else if (kind === 'album' || kind === 'release' || (item.title && !item.album && !item.albumName && item.tracks !== undefined)) {
        const res = upsertCatalogAlbum({
          title: String(item.title),
          artistName: item.artistName || item.artist || '',
          year: Number(item.year || 0),
          release_date: item.release_date,
          record_type: item.record_type,
          format: item.format,
          label: item.label,
          catalog_no: item.catalog_no,
          barcode: item.barcode,
          genres: Array.isArray(item.genres) ? item.genres : undefined,
          cover_url: item.cover_url || item.cover || item.thumb || '',
          track_count: Array.isArray(item.tracks) ? item.tracks.length : item.track_count,
          mbid: item.mbid,
          deezerId: item.deezerId,
          source: sourceLabel,
        });
        if (res.inserted) added++;
        else updated++;

        if (Array.isArray(item.tracks)) {
          for (let idx = 0; idx < item.tracks.length; idx++) {
            const tr = item.tracks[idx];
            if (!tr?.title) continue;
            const trRes = upsertCatalogTrack({
              title: String(tr.title),
              artistName: tr.artist || item.artistName || item.artist || '',
              albumName: String(item.title),
              track_no: idx + 1,
              year: Number(tr.year || item.year || 0),
              format: tr.format || item.format,
              isrc: tr.isrc,
              len: Number(tr.length || tr.len || tr.duration || 0),
              cover_url: tr.cover_url || item.cover_url || '',
              source: sourceLabel,
            });
            if (trRes.inserted) added++;
            else updated++;
          }
        }
      } else if (item.title) {
        const res = upsertCatalogTrack({
          title: String(item.title),
          artistName: item.artistName || item.artist || '',
          albumName: item.albumName || item.album || '',
          year: Number(item.year || 0),
          format: item.format,
          catalog_no: item.catalog_no,
          barcode: item.barcode,
          isrc: item.isrc,
          mbid: item.mbid,
          len: Number(item.len || item.length || item.duration || 0),
          bpm: Number(item.bpm || 0),
          key: item.key,
          cover_url: item.cover_url || item.cover || '',
          source: sourceLabel,
        });
        if (res.inserted) added++;
        else updated++;
      }
    }
  })();

  const durationMs = Date.now() - started;
  logSyncJob({
    source: sourceLabel,
    summary: `Ingested ${records.length} records (${added} added, ${updated} updated) in ${durationMs}ms`,
    itemsAdded: added,
    itemsUpdated: updated,
    durationMs,
  });

  return { added, updated, durationMs };
}

// ============================================================================
// phpMyAdmin-style Admin Introspection, Table Browser, Row Editor, SQL Console
// ============================================================================

export type AdminDbName = 'catalog' | 'library';

/** Compact catalog tables (see catalogCompactSchema.ts). Ids, MBIDs and term links are shown, not edited as text. */
const ALLOWED_TABLES: Record<AdminDbName, Record<string, { pk: string; editableCols: string[] }>> = {
  catalog: {
    artists: {
      pk: 'id',
      editableCols: [
        'name', 'sort_name', 'disambiguation', 'origin', 'country', 'years_active', 'formed', 'disbanded', 'bio',
        'description', 'picture', 'backdrop_url', 'styles_json', 'labels_json', 'aliases_json', 'rym_url',
        'wikipedia_url', 'wikidata_id', 'deezer_id', 'discogs_id', 'album_count', 'fan_count',
      ],
    },
    albums: {
      pk: 'id',
      editableCols: ['title', 'credit', 'artist', 'date', 'type', 'catalog_no', 'barcode', 'cover', 'track_count', 'deezer_id', 'discogs_id'],
    },
    recordings: {
      pk: 'id',
      editableCols: ['title', 'credit', 'album', 'len', 'isrc', 'deezer_id', 'bpm', 'key'],
    },
    credits: { pk: 'id', editableCols: ['name', 'artist'] },
    album_tracks: { pk: 'album', editableCols: [] },
    terms: { pk: 'id', editableCols: [] },
    catalog_sync_jobs: { pk: 'id', editableCols: [] },
  },
  library: {
    curator_overrides: {
      pk: 'id',
      editableCols: ['display_name', 'artist_name', 'album_name', 'overrides_json', 'priority_fields_json', 'is_locked', 'curator_note'],
    },
    man_registry: {
      pk: 'man_code',
      editableCols: ['display_name', 'artist_name', 'album_name'],
    },
    curator_override_history: {
      pk: 'id',
      editableCols: [],
    },
    nodes: {
      pk: 'id',
      editableCols: ['name', 'type', 'cover_url', 'category', 'sort_order'],
    },
    tracks: {
      pk: 'id',
      editableCols: ['title', 'artist', 'album', 'year', 'format', 'catalog_no', 'barcode', 'isrc', 'length', 'bpm', 'key', 'cover_url'],
    },
    settings: {
      pk: 'key',
      editableCols: ['value'],
    },
  },
};

const FTS_FOR_TABLE: Record<string, string> = { artists: 'fts_artists', albums: 'fts_albums', recordings: 'fts_recordings' };
const BIG_TABLES = new Set(['artists', 'albums', 'recordings', 'credits', 'album_tracks']);

/** Blobs as text: MBIDs as UUIDs, Deezer cover hashes as hex. */
function displayRow(row: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = v instanceof Uint8Array ? (k === 'mbid' ? uuidFromBlob(v) : Buffer.from(v).toString('hex')) : v;
  }
  return out;
}

function getTargetDb(dbName: AdminDbName): Database {
  initCatalogDb();
  return dbName === 'catalog' ? catalogDb : libraryDb;
}

function getFileSizeBytes(filePath: string): number {
  try {
    return fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
  } catch {
    return 0;
  }
}

let cachedOverviewCounts: { expiresAt: number; data: Record<string, number> } | null = null;

function getEstimatedOrExactCount(d: Database, table: string): number {
  try {
    // O(1) instant MAX(rowid) avoids multi-second COUNT(*) scans on multi-million row tables during polling
    if (table === 'album_tracks') {
      // WITHOUT ROWID: no MAX(rowid); ANALYZE's row estimate instead of a 43M-row count
      const stat = d.query("SELECT stat FROM sqlite_stat1 WHERE tbl = 'album_tracks' LIMIT 1").get() as { stat: string } | null;
      const estimate = Number(String(stat?.stat || '').split(' ')[0] || 0);
      if (estimate > 0) return estimate;
    }
    if (BIG_TABLES.has(table)) {
      const maxRow = d.query(`SELECT COALESCE(MAX(rowid), 0) AS cnt FROM ${table}`).get() as any;
      const maxId = Number(maxRow?.cnt || 0);
      if (maxId > 100000) return maxId;
    }
    const row = d.query(`SELECT COUNT(*) as cnt FROM ${table}`).get() as any;
    return Number(row?.cnt || 0);
  } catch {
    return 0;
  }
}

export function getDbOverviewStats() {
  initCatalogDb();
  const now = Date.now();
  if (!cachedOverviewCounts || now > cachedOverviewCounts.expiresAt) {
    cachedOverviewCounts = {
      expiresAt: now + 15000,
      data: {
        artists: getEstimatedOrExactCount(catalogDb, 'artists'),
        albums: getEstimatedOrExactCount(catalogDb, 'albums'),
        recordings: getEstimatedOrExactCount(catalogDb, 'recordings'),
        album_tracks: getEstimatedOrExactCount(catalogDb, 'album_tracks'),
        catalog_sync_jobs: getEstimatedOrExactCount(catalogDb, 'catalog_sync_jobs'),
        nodes: getEstimatedOrExactCount(libraryDb, 'nodes'),
        tracks: getEstimatedOrExactCount(libraryDb, 'tracks'),
        curator_overrides: getEstimatedOrExactCount(libraryDb, 'curator_overrides'),
        man_registry: getEstimatedOrExactCount(libraryDb, 'man_registry'),
      },
    };
  }

  const syncJobs = catalogDb
    .query('SELECT * FROM catalog_sync_jobs ORDER BY id DESC LIMIT 15')
    .all() as any[];

  return {
    providerMode: getCatalogProviderMode(),
    catalogDbSizeBytes: getFileSizeBytes(CATALOG_DB_PATH) + getFileSizeBytes(`${CATALOG_DB_PATH}-wal`),
    libraryDbSizeBytes: getFileSizeBytes('data/fmsort.db') + getFileSizeBytes('data/fmsort.db-wal'),
    counts: cachedOverviewCounts.data,
    tables: {
      catalog: Object.keys(ALLOWED_TABLES.catalog),
      library: Object.keys(ALLOWED_TABLES.library),
    },
    syncJobs,
  };
}

export function browseAdminTable(params: {
  dbName: AdminDbName;
  table: string;
  q?: string;
  limit?: number;
  offset?: number;
  sortCol?: string;
  sortDir?: 'ASC' | 'DESC';
}) {
  const tableCfg = ALLOWED_TABLES[params.dbName]?.[params.table];
  if (!tableCfg) {
    throw new Error(`Unsupported table "${params.table}" on "${params.dbName}"`);
  }

  const targetDb = getTargetDb(params.dbName);
  const colInfos = targetDb.query(`PRAGMA table_info(${params.table})`).all() as any[];
  const columns = colInfos.map(c => ({
    name: String(c.name),
    type: String(c.type || ''),
    pk: Boolean(c.pk),
  }));

  const limit = Math.min(100, Math.max(1, params.limit ?? 35));
  const offset = Math.max(0, params.offset ?? 0);
  const q = (params.q || '').trim();

  const validColNames = new Set(columns.map(c => c.name));
  const defaultSort = params.dbName === 'catalog' ? (params.table === 'album_tracks' ? 'album' : 'id') : tableCfg.pk;
  const sortCol = params.sortCol && validColNames.has(params.sortCol) ? params.sortCol : defaultSort;
  const sortDir = params.sortDir === 'ASC' ? 'ASC' : 'DESC';

  // Search index for the three searchable tables instead of a LIKE scan over millions of rows
  const ftsTable = params.dbName === 'catalog' ? FTS_FOR_TABLE[params.table] : undefined;
  if (q && ftsTable) {
    const ftsQ = ftsTerms(q);
    if (ftsQ) {
      const rows = targetDb
        .query(`SELECT t.* FROM ${params.table} t WHERE t.id IN (SELECT rowid FROM ${ftsTable} WHERE ${ftsTable} MATCH ? ORDER BY rowid LIMIT 250) ORDER BY t.id LIMIT ? OFFSET ?`)
        .all(ftsQ, limit, offset) as any[];
      const total = rows.length < limit ? offset + rows.length : Math.max(offset + rows.length, 250);
      return { dbName: params.dbName, table: params.table, pk: tableCfg.pk, editableCols: tableCfg.editableCols, columns, total, limit, offset, rows: rows.map(displayRow) };
    }
  }
  if (q && params.dbName === 'catalog' && BIG_TABLES.has(params.table)) {
    // A LIKE over millions of rows would block the server; look up by id instead
    const rows = /^\d+$/.test(q)
      ? (targetDb.query(`SELECT * FROM ${params.table} WHERE ${tableCfg.pk} = ? LIMIT ?`).all(Number(q), limit) as any[])
      : [];
    return { dbName: params.dbName, table: params.table, pk: tableCfg.pk, editableCols: tableCfg.editableCols, columns, total: rows.length, limit, offset, rows: rows.map(displayRow) };
  }

  let whereSql = '';
  const bindParams: any[] = [];
  if (q) {
    const searchableCols = columns
      .filter(c => !c.type || /TEXT|CHAR|CLOB/i.test(c.type) || c.name === tableCfg.pk)
      .slice(0, 8);
    if (searchableCols.length > 0) {
      whereSql = `WHERE (${searchableCols.map(c => `CAST(${c.name} AS TEXT) LIKE ?`).join(' OR ')})`;
      const pattern = `%${q}%`;
      for (let i = 0; i < searchableCols.length; i++) bindParams.push(pattern);
    }
  }

  const total = whereSql
    ? Number((targetDb.query(`SELECT COUNT(*) as cnt FROM ${params.table} ${whereSql}`).get(...bindParams) as any)?.cnt || 0)
    : getEstimatedOrExactCount(targetDb, params.table);

  const rows = (
    targetDb.query(`SELECT * FROM ${params.table} ${whereSql} ORDER BY ${sortCol} ${sortDir} LIMIT ? OFFSET ?`).all(...bindParams, limit, offset) as any[]
  ).map(displayRow);

  return {
    dbName: params.dbName,
    table: params.table,
    pk: tableCfg.pk,
    editableCols: tableCfg.editableCols,
    columns,
    total,
    limit,
    offset,
    rows,
  };
}

export function updateAdminRow(params: {
  dbName: AdminDbName;
  table: string;
  pkValue: string | number;
  patch: Record<string, any>;
}) {
  const tableCfg = ALLOWED_TABLES[params.dbName]?.[params.table];
  if (!tableCfg) throw new Error(`Unsupported table "${params.table}"`);
  if (tableCfg.editableCols.length === 0) throw new Error(`Table "${params.table}" is read-only`);

  const targetDb = getTargetDb(params.dbName);
  const allowedSet = new Set(tableCfg.editableCols);
  const patch: Record<string, any> = {};
  for (const [k, v] of Object.entries(params.patch)) if (allowedSet.has(k)) patch[k] = v === '' ? null : v;
  if (Object.keys(patch).length === 0) throw new Error('No editable columns provided');

  if (params.dbName === 'catalog') {
    if ('cover' in patch && typeof patch.cover === 'string' && /^[0-9a-f]{32}$/.test(patch.cover)) patch.cover = Buffer.from(patch.cover, 'hex');
    setColumns(targetDb, params.table as 'artists' | 'albums' | 'recordings' | 'credits', Number(params.pkValue), patch);
    return { success: true };
  }
  const cols = Object.keys(patch);
  targetDb
    .prepare(`UPDATE ${params.table} SET ${cols.map(c => `${c} = ?`).join(', ')} WHERE ${tableCfg.pk} = ?`)
    .run(...(cols.map(c => patch[c]) as any[]), params.pkValue);
  return { success: true };
}

export function deleteAdminRow(params: {
  dbName: AdminDbName;
  table: string;
  pkValue: string | number;
}) {
  const tableCfg = ALLOWED_TABLES[params.dbName]?.[params.table];
  if (!tableCfg) throw new Error(`Unsupported table "${params.table}"`);
  if (tableCfg.editableCols.length === 0) throw new Error(`Table "${params.table}" is read-only`);
  const targetDb = getTargetDb(params.dbName);
  if (params.dbName === 'catalog') {
    deleteCatalogRow(targetDb, params.table as 'artists' | 'albums' | 'recordings' | 'credits', Number(params.pkValue));
    return { success: true };
  }
  targetDb.prepare(`DELETE FROM ${params.table} WHERE ${tableCfg.pk} = ?`).run(params.pkValue);
  return { success: true };
}

export function executeAdminSql(params: {
  dbName: AdminDbName;
  sql: string;
  allowWrite?: boolean;
}) {
  const sql = params.sql.trim();
  if (!sql) throw new Error('SQL query cannot be empty');

  // Block multi-statement injections separated by semicolons when allowWrite is false
  const firstToken = sql.replace(/^--.*$/gm, '').trim().split(/\s+/)[0]?.toUpperCase() || '';
  const isReadStmt = firstToken === 'SELECT' || firstToken === 'PRAGMA' || firstToken === 'EXPLAIN' || firstToken === 'WITH';

  if (!isReadStmt && !params.allowWrite) {
    throw new Error(`Write/DDL statement ("${firstToken}") requires "Allow Write SQL" to be enabled`);
  }

  const targetDb = getTargetDb(params.dbName);
  const started = Date.now();

  if (isReadStmt) {
    const stmt = targetDb.query(sql);
    const allRows = stmt.all() as any[];
    const truncated = allRows.length > 500;
    const rows = truncated ? allRows.slice(0, 500) : allRows;
    const columns = rows.length > 0 && rows[0] ? Object.keys(rows[0]) : [];
    return {
      isRead: true,
      columns,
      rows,
      rowCount: allRows.length,
      truncated,
      elapsedMs: Date.now() - started,
    };
  }

  targetDb.exec(sql);
  return {
    isRead: false,
    columns: ['status'],
    rows: [{ status: 'Executed successfully' }],
    rowCount: 1,
    truncated: false,
    elapsedMs: Date.now() - started,
  };
}

// ============================================================================
// MusicBrainz World Dump Sync Integration
// ============================================================================

/**
 * The MusicBrainz dump importer writes the old wide tables row by row; the compact catalog is built from a
 * merged copy instead (see AGENT_HANDOFF.md, "Compact catalog"). Refused rather than writing tables that are gone.
 */
export const MB_DUMP_IMPORT_UNAVAILABLE =
  'MusicBrainz dump import is not available on the compact catalog yet. World Sync data is already folded in; new dumps need a catalog rebuild.';

export function getMbBulkAdapter(): MbBulkDbAdapter {
  throw new Error(MB_DUMP_IMPORT_UNAVAILABLE);
}

export function getMusicBrainzSyncStatus() {
  return getMbImportProgress();
}

export async function runMusicBrainzDumpImport(params: {
  dataset: MbEntityDataset;
  filePath?: string;
  limit?: number;
  batchSize?: number;
}) {
  const adapter = getMbBulkAdapter(); // throws: see MB_DUMP_IMPORT_UNAVAILABLE
  const result = params.filePath
    ? await ingestMbArchiveFile({
        filePath: params.filePath,
        dataset: params.dataset,
        db: adapter,
        limit: params.limit,
        batchSize: params.batchSize,
        trackProgress: true,
      })
    : await downloadAndIngestMbLatest({
        dataset: params.dataset,
        db: adapter,
        limit: params.limit,
        batchSize: params.batchSize,
      });

  logSyncJob({
    source: `musicbrainz:${params.dataset}`,
    summary: `Imported ${result.rowsWritten} ${params.dataset} rows (processed ${result.rowsProcessed}, skipped ${result.rowsSkipped}, FTS rebuild ${result.ftsRebuildMs}ms)`,
    itemsAdded: result.rowsWritten,
    itemsUpdated: 0,
    durationMs: result.durationMs,
  });

  return result;
}

export function listAvailableMbDumps() {
  return listLocalMbDumpFiles('data/dumps');
}

// ============================================================================
// Continuous Background World Enricher
// ============================================================================

let enricherCursorRowId = 0;

function loadSavedEnricherStats() {
  try {
    const raw = getSetting('catalog_enricher_stats_json');
    if (raw) return JSON.parse(raw);
  } catch {}
  return undefined;
}

/** Deezer swallows some rate limits into empty results; treat those as failures so the artist is retried. */
async function deezerOrThrow<T>(request: Promise<T>): Promise<T> {
  const value = await request;
  if (getDeezerCooldownRemainingMs() > 0) throw new Error('Deezer rate limit');
  return value;
}

const reconcileSources: ReconcileSources = {
  searchDeezerArtists: name => deezerOrThrow(searchDeezerArtists(name)),
  fetchDeezerArtist: id => deezerOrThrow(getDeezerArtistDetails(id)),
  async fetchDeezerAlbum(id) {
    const details = await deezerOrThrow(
      getDeezerReleaseDetails(id, { skipTrackIsrcFanout: true }).catch(() => null) // one missing album is not fatal
    );
    if (!details) return null;
    return {
      ...details,
      tracks: details.tracks.map(t => ({ ...t, id: Number(t.mbid?.replace('deezer-', '')) || undefined })),
    };
  },
  fetchProfile(artist) {
    if (!artist.wikipedia_url && !artist.wikidata_id) return Promise.resolve(null);
    return getArtistProfile(artist.name, {
      deepHarvest: true,
      skipDiscogs: true,
      skipDeezer: true,
      knownMeta: {
        mbid: artist.mbid,
        wikipediaUrl: artist.wikipedia_url || undefined,
        wikidataId: artist.wikidata_id || undefined,
        discogsId: artist.discogs_id || undefined,
        bio: artist.bio || undefined,
        genres: safeJsonArray<string>(artist.genres_json),
      },
    });
  },
};

const HARVEST_IDLE_RESCAN_MS = 60 * 60 * 1000;
let harvestIdleUntil = 0;

const continuousEnricher = createContinuousEnricher({
  initialStats: loadSavedEnricherStats(),

  /**
   * Next World Sync artist not yet reconciled, limited to notable ones (known link or Deezer match);
   * the other ~2.6M MusicBrainz artists are mostly non-performing stubs.
   */
  pickNextArtist(excludeIds: Set<string>) {
    initCatalogDb();
    if (Date.now() < harvestIdleUntil) return null;
    const startCursor = enricherCursorRowId;
    for (let wrapped = startCursor === 0; ; ) {
      // Row ids follow popularity, so the best-known artists are reconciled first
      const rows = catalogDb
        .query(`
          SELECT id, name FROM artists
          WHERE id > ? AND mbid IS NOT NULL AND enriched IS NULL
            AND (wikipedia_url IS NOT NULL OR wikidata_id IS NOT NULL OR deezer_id IS NOT NULL)
          ORDER BY id LIMIT 50
        `)
        .all(enricherCursorRowId) as Array<{ id: number; name: string }>;
      for (const r of rows) {
        enricherCursorRowId = r.id;
        if (!excludeIds.has(String(r.id))) return { id: String(r.id), name: r.name };
      }
      if (rows.length > 0) continue;
      enricherCursorRowId = 0;
      if (wrapped) {
        harvestIdleUntil = Date.now() + HARVEST_IDLE_RESCAN_MS; // all done: avoid full scans every few seconds
        return null;
      }
      wrapped = true;
    }
  },

  processArtist(candidate, options) {
    return reconcileArtist(catalogDb, Number(candidate.id), reconcileSources, options);
  },

  shouldPauseMs() {
    return Math.max(getDeezerCooldownRemainingMs(), getCatalogMaintenancePauseMs());
  },

  onCheckpoint(st: EnricherStatus) {
    logSyncJob({
      source: 'continuous-enricher',
      summary: `Background pull (${st.concurrency}x): ${st.artistsProcessed} artists processed, ${st.rowsFilled} rows filled, +${st.albumsAdded} albums, +${st.tracksAdded} tracks`,
      itemsAdded: st.albumsAdded + st.tracksAdded,
      itemsUpdated: st.rowsFilled,
      durationMs: st.startedAt ? Date.now() - st.startedAt : 0,
    });
    flushCatalogPersistence(false);
  },
});

export function startCatalogEnricher(
  options?: number | { intervalMs?: number; concurrency?: number; albumDetailsLimit?: number }
): EnricherStatus {
  initCatalogDb();
  enricherStartedHere = true;
  const opts = typeof options === 'number' ? { intervalMs: options } : options || {};
  setSetting('catalog_enricher_auto_resume', 'true');
  setSetting(
    'catalog_enricher_config_json',
    JSON.stringify({
      concurrency: opts.concurrency ?? 4,
      intervalMs: opts.intervalMs ?? 250,
      albumDetailsLimit: opts.albumDetailsLimit ?? 30,
    })
  );
  return continuousEnricher.start(opts);
}

export function stopCatalogEnricher(): EnricherStatus {
  setSetting('catalog_enricher_auto_resume', 'false');
  const st = continuousEnricher.stop();
  flushCatalogPersistence(true);
  return st;
}

export function getCatalogEnricherStatus(): EnricherStatus & {
  cursorRowId: number;
  maxArtistRowId: number;
  progressPercent: number;
} {
  initCatalogDb();
  const maxRow = catalogDb.query('SELECT COALESCE(MAX(id), 0) AS maxRowId FROM artists').get() as any;
  const maxArtistRowId = Number(maxRow?.maxRowId || 0);
  const local = continuousEnricher.getStatus();
  if (local.running) {
    const cursorRowId = Number(enricherCursorRowId || 0);
    return {
      ...local,
      cursorRowId,
      maxArtistRowId,
      progressPercent: maxArtistRowId > 0 ? Math.min(100, Math.round((cursorRowId / maxArtistRowId) * 1000) / 10) : 0,
    };
  }
  try {
    const rawHb = getSetting('catalog_enricher_heartbeat_json');
    if (rawHb) {
      const hb = JSON.parse(rawHb);
      if (hb && hb.running && Date.now() - Number(hb.heartbeatAt || 0) < 15000) {
        const cursorRowId = Number(hb.cursorRowId || getSetting(ENRICHER_CURSOR_KEY) || 0);
        return {
          running: Boolean(hb.running),
          concurrency: Number(hb.concurrency) || local.concurrency,
          intervalMs: Number(hb.intervalMs) || local.intervalMs,
          startedAt: hb.startedAt ?? null,
          currentArtist: hb.currentArtist ?? null,
          artistsProcessed: Number(hb.artistsProcessed) || 0,
          rowsFilled: Number(hb.rowsFilled) || 0,
          albumsAdded: Number(hb.albumsAdded) || 0,
          tracksAdded: Number(hb.tracksAdded) || 0,
          relatedDiscovered: Number(hb.relatedDiscovered) || 0,
          errorsCount: Number(hb.errorsCount) || 0,
          lastError: hb.lastError ?? null,
          lastUpdatedAt: hb.lastUpdatedAt ?? null,
          cursorRowId,
          maxArtistRowId,
          progressPercent: maxArtistRowId > 0 ? Math.min(100, Math.round((cursorRowId / maxArtistRowId) * 1000) / 10) : 0,
        };
      }
    }
  } catch {}
  const savedCursor = Number(enricherCursorRowId || getSetting(ENRICHER_CURSOR_KEY) || 0);
  return {
    ...local,
    cursorRowId: savedCursor,
    maxArtistRowId,
    progressPercent: maxArtistRowId > 0 ? Math.min(100, Math.round((savedCursor / maxArtistRowId) * 1000) / 10) : 0,
  };
}
