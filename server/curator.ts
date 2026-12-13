import { execFile } from 'node:child_process';
import { getAllTracks, getFullTree, getLibraryOwnerIds, initDb, type NodeRecord, type TrackRecord } from './db';
import { getArtistProfile } from './artistProfile';
import {
  browseAdminTable,
  deleteAdminRow,
  executeAdminSql,
  getCatalogEnricherStatus,
  getCatalogProviderMode,
  getDbOverviewStats,
  harvestArtistProfileIntoCatalog,
  ingestCatalogDumpRecords,
  initCatalogDb,
  listAvailableMbDumps,
  searchCatalogLocal,
  seedCatalogFromLibrary,
  setCatalogProviderMode,
  startCatalogEnricher,
  stopCatalogEnricher,
  updateAdminRow,
  upsertCatalogAlbum,
  upsertCatalogArtist,
  upsertCatalogTrack,
  type AdminDbName,
} from './catalogDb';
import { clientIp, handleAuthAndMediaRoute } from './authRoutes';
import { curatorSignInPage } from './curatorSignIn';
import { handleControlRoute } from './controlRoutes';
import type { CatalogProviderMode } from './catalogSchema';
import {
  getActiveCatalogJob,
  getIntegrityJobStatus,
  getMbImportJobStatus,
  runFtsRebuildJob,
  runIntegrityJob,
  runMbImportJob,
} from './catalogJobRunner';
import { inferMbDatasetFromPath, type MbEntityDataset } from './importers/musicbrainzDump';
import { assertSqlAvoidsAccounts } from './accounts';
import { hasCuratorPrivilege, resolveRequestUser } from './authContext';
import { sqliteSessionStore } from './stores/sqliteStores';
import { POSTGRES_SCHEMA_SQL } from './stores/postgresSchema';
import { exportCatalogToNdjson, exportDatabaseToJson, exportToPostgresSql } from './exportMigration';
import {
  getDeezerArtistDetails,
  getDeezerReleaseDetails,
  searchDeezerArtists,
  searchDeezerReleases,
  searchDeezerTracks,
} from './deezer';
import {
  getCuratorOverride,
  getCuratorStats,
  listCuratorHistory,
  listCuratorOverrides,
  registerManEntity,
  resetAllCuratorOverridesForEntity,
  resetCuratorOverrideFields,
  resolveManCode,
  revertCuratorOverrideToHistory,
  saveCuratorMediaUpload,
  serveCuratorMedia,
  upsertCuratorOverride,
} from './curatorOverrides';
import {
  computeManCode,
  normalizeCuratorKey,
  normalizeManInput,
  type CuratorEntityType,
} from '../src/services/curatorTypes';

const DEFAULT_CURATOR_PORT = process.env.PORT_CURATOR ? parseInt(process.env.PORT_CURATOR, 10) : 3002;

function json(data: any, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    },
  });
}

function errorJson(message: string, status = 400) {
  return json({ error: message }, status);
}

/**
 * Open to everyone who can reach the port unless CURATOR_AUTH_REQUIRED is on; then it takes the
 * Curator or Administrator role.
 */
function resolveCuratorSession(req: Request) {
  const authRequired =
    process.env.CURATOR_AUTH_REQUIRED === 'true' || process.env.CURATOR_AUTH_REQUIRED === '1';
  const user = resolveRequestUser({
    headers: req.headers,
    sessionStore: sqliteSessionStore,
    authRequired,
  });
  const unlocked = authRequired ? hasCuratorPrivilege(user) : true;
  return {
    unlocked,
    user,
    actor: user?.userId || 'curator',
    signedInAs: user?.authenticated ? user.displayName : '',
  };
}

function collectLibraryEntities(): {
  artists: Map<string, { name: string; cover_url?: string }>;
  albums: Map<string, { title: string; artist: string; year?: number; cover_url?: string; format?: string }>;
  tracks: Map<string, TrackRecord>;
} {
  const tree = getLibraryOwnerIds().flatMap(id => getFullTree(id));
  const artists = new Map<string, { name: string; cover_url?: string }>();
  const albums = new Map<string, { title: string; artist: string; year?: number; cover_url?: string; format?: string }>();
  const tracks = new Map<string, TrackRecord>();

  const walk = (nodes: NodeRecord[], currentArtist = '') => {
    for (const node of nodes) {
      let nextArtist = currentArtist;
      if (node.type === 'Artist' && node.name) {
        nextArtist = node.name;
        const k = normalizeCuratorKey('artist', { name: node.name });
        if (k && !artists.has(k)) {
          artists.set(k, { name: node.name, cover_url: node.cover_url });
        }
      } else if (node.type === 'Album' && node.name) {
        const artistName = currentArtist || node.tracks?.[0]?.a || '';
        const k = normalizeCuratorKey('album', { artist: artistName, title: node.name });
        if (k && !albums.has(k)) {
          albums.set(k, {
            title: node.name,
            artist: artistName,
            year: node.tracks?.[0]?.y || undefined,
            cover_url: node.cover_url || node.tracks?.[0]?.cover_url,
            format: node.tracks?.[0]?.f || undefined,
          });
        }
      }
      if (node.children) walk(node.children, nextArtist);
    }
  };
  walk(tree);

  for (const tr of getAllTracks()) {
    if (tr.a) {
      const ak = normalizeCuratorKey('artist', { name: tr.a });
      if (ak && !artists.has(ak)) artists.set(ak, { name: tr.a, cover_url: tr.cover_url });
    }
    if (tr.al) {
      const alk = normalizeCuratorKey('album', { artist: tr.a, title: tr.al });
      if (alk && !albums.has(alk)) {
        albums.set(alk, { title: tr.al, artist: tr.a, year: tr.y, cover_url: tr.cover_url, format: tr.f });
      }
    }
    if (tr.t) {
      const tk = normalizeCuratorKey('track', { artist: tr.a, title: tr.t });
      if (tk && !tracks.has(tk)) tracks.set(tk, tr);
    }
  }

  return { artists, albums, tracks };
}

async function fetchOnlineBaseline(
  entityType: CuratorEntityType,
  params: {
    key: string;
    name?: string;
    title?: string;
    artist?: string;
    album?: string;
    deezerId?: number;
  }
): Promise<Record<string, any> | null> {
  try {
    if (entityType === 'artist') {
      const targetName = (params.name || params.artist || params.key).trim();
      if (!targetName) return null;
      const profile = await getArtistProfile(targetName);
      return profile;
    }

    if (entityType === 'album') {
      if (params.deezerId) {
        const details = await getDeezerReleaseDetails(params.deezerId);
        if (details) return details;
      }
      const parts = params.key.split(':::');
      const artist = (params.artist || (parts.length > 1 ? parts[0] : '') || '').trim();
      const title = (params.title || params.album || (parts.length > 1 ? parts[1] : parts[0]) || '').trim();
      const query = [artist, title].filter(Boolean).join(' ');
      if (query) {
        const results = await searchDeezerReleases(query);
        const match =
          results.find(
            r =>
              r.title.toLowerCase() === title.toLowerCase() &&
              (!artist || r.artist.toLowerCase() === artist.toLowerCase())
          ) || results[0];
        if (match?.id) {
          const detail = await getDeezerReleaseDetails(match.id).catch(() => null);
          if (detail) return detail;
          return match;
        }
      }
      const lib = collectLibraryEntities().albums.get(params.key.toLowerCase());
      return lib || null;
    }

    const parts = params.key.split(':::');
    const artist = (params.artist || (parts.length > 1 ? parts[0] : '') || '').trim();
    const title = (params.title || (parts.length > 1 ? parts[1] : parts[0]) || '').trim();
    const query = [artist, title].filter(Boolean).join(' ');
    if (query) {
      const results = await searchDeezerTracks(query);
      const match =
        results.find(
          r =>
            r.title.toLowerCase() === title.toLowerCase() &&
            (!artist || r.artist.toLowerCase() === artist.toLowerCase())
        ) || results[0];
      if (match) {
        return {
          title: match.title,
          artist: match.artist,
          album: match.album,
          cover_url: match.cover,
          year: match.year || 0,
          len: match.duration || 0,
          isrc: match.isrc || '',
          deezerId: match.id,
        };
      }
    }
    const libTrack = collectLibraryEntities().tracks.get(params.key.toLowerCase());
    if (libTrack) {
      return {
        title: libTrack.t,
        artist: libTrack.a,
        album: libTrack.al,
        cover_url: libTrack.cover_url,
        year: libTrack.y,
        len: libTrack.len,
        bpm: libTrack.bpm,
        key: libTrack.key,
        format: libTrack.f,
        isrc: libTrack.isrc,
        mbid: libTrack.mb,
        catalog_no: libTrack.c,
        barcode: libTrack.bc,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function startCuratorServer(port = DEFAULT_CURATOR_PORT) {
  try {
    const server = Bun.serve({
      hostname: process.env.HOST || '0.0.0.0',
      port,
      async fetch(req: Request) {
        const url = new URL(req.url);
        const path = url.pathname;
        const method = req.method;

        if (method === 'OPTIONS') {
          return new Response(null, {
            headers: {
              'Access-Control-Allow-Origin': '*',
              'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
              'Access-Control-Allow-Headers': 'Content-Type, Authorization',
            },
          });
        }

        const session = resolveCuratorSession(req);
        if (!session.unlocked) {
          // The session cookie covers this host on every port, so signing in here also signs in to the app
          if (path === '/api/auth/login' && method === 'POST') {
            const ip = clientIp(req, server.requestIP(req)?.address);
            const resp = await handleAuthAndMediaRoute({ req, url, path, method, user: null, authRequired: true, ip });
            if (resp) return resp;
          }
          if (method === 'GET' && !path.startsWith('/api/') && !path.startsWith('/assets/')) {
            return new Response(curatorSignInPage(session.signedInAs), {
              status: 401,
              headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
            });
          }
          return errorJson('Curator authentication required', 401);
        }

        try {
          // 0. Control page: status, backups and account management
          const control = await handleControlRoute({
            req,
            path,
            method,
            user: session.user,
            ip: clientIp(req, server.requestIP(req)?.address),
          });
          if (control) return control;

          // 1. Uploaded curator media serving
          const mediaMatch = path.match(/^\/api\/media\/curator\/([^/]+)$/);
          if (mediaMatch?.[1] && method === 'GET') {
            const resp = serveCuratorMedia(mediaMatch[1]);
            if (resp) return resp;
            return errorJson('Media not found', 404);
          }

          // 2. Upload media image
          if (path === '/api/curator/media' && method === 'POST') {
            const form = await req.formData();
            const file = form.get('file');
            if (!(file instanceof File)) {
              return errorJson('Missing image file field "file"');
            }
            const saved = await saveCuratorMediaUpload(file);
            return json({ success: true, ...saved });
          }

          // 3. Status & Stats
          if (path === '/api/curator/status' && method === 'GET') {
            return json({
              service: 'fmsort-curator',
              port,
              unlocked: session.unlocked,
              actor: session.actor,
              stats: getCuratorStats(),
            });
          }

          // 4. List Overrides
          if (path === '/api/curator/overrides' && method === 'GET') {
            const typeParam = (url.searchParams.get('type') || 'all') as CuratorEntityType | 'all';
            const q = url.searchParams.get('q') || '';
            const items = listCuratorOverrides({ type: typeParam, q });
            return json({ items, stats: getCuratorStats() });
          }

          // 5. Upsert Override Fields
          if (path === '/api/curator/overrides' && method === 'PUT') {
            const body = await req.json();
            const entityType = body.entityType as CuratorEntityType;
            if (entityType !== 'artist' && entityType !== 'album' && entityType !== 'track') {
              return errorJson('Invalid entityType (must be artist, album, or track)');
            }
            const entityKey = String(
              body.entityKey ||
                normalizeCuratorKey(entityType, {
                  name: body.displayName || body.name,
                  title: body.title || body.displayName,
                  artist: body.artistName || body.artist,
                  album: body.albumName || body.album,
                })
            )
              .trim()
              .toLowerCase();

            if (!entityKey) return errorJson('Could not determine entityKey');

            const record = upsertCuratorOverride({
              entityType,
              entityKey,
              displayName: String(body.displayName || body.name || body.title || entityKey),
              artistName: body.artistName || '',
              albumName: body.albumName || '',
              externalIds: body.externalIds,
              overrides: body.overrides || {},
              priorityFields: Array.isArray(body.priorityFields) ? body.priorityFields.map(String) : undefined,
              replaceAllFields: Boolean(body.replaceAllFields),
              isLocked: body.isLocked,
              curatorNote: body.curatorNote,
              actor: session.actor,
            });

            return json({
              success: true,
              override: record,
              stats: getCuratorStats(),
              history: listCuratorHistory({ entityType, entityKey, limit: 20 }),
            });
          }

          // 6. Reset Specific Fields
          if (path === '/api/curator/overrides/reset-fields' && method === 'POST') {
            const body = await req.json();
            const entityType = body.entityType as CuratorEntityType;
            const entityKey = String(body.entityKey || '').trim().toLowerCase();
            const fields = Array.isArray(body.fields) ? body.fields.map(String) : [];
            if (!entityType || !entityKey || fields.length === 0) {
              return errorJson('Missing entityType, entityKey, or fields');
            }
            const record = resetCuratorOverrideFields({
              entityType,
              entityKey,
              fields,
              actor: session.actor,
            });
            return json({
              success: true,
              override: record,
              stats: getCuratorStats(),
              history: listCuratorHistory({ entityType, entityKey, limit: 20 }),
            });
          }

          // 7. Reset All Overrides for Entity
          if (path === '/api/curator/overrides/reset' && method === 'POST') {
            const body = await req.json();
            const entityType = body.entityType as CuratorEntityType;
            const entityKey = String(body.entityKey || '').trim().toLowerCase();
            if (!entityType || !entityKey) {
              return errorJson('Missing entityType or entityKey');
            }
            const deleted = resetAllCuratorOverridesForEntity({
              entityType,
              entityKey,
              actor: session.actor,
            });
            return json({
              success: true,
              deleted,
              override: null,
              stats: getCuratorStats(),
              history: listCuratorHistory({ entityType, entityKey, limit: 20 }),
            });
          }

          // 8. Revert to History Snapshot
          if (path === '/api/curator/overrides/revert' && method === 'POST') {
            const body = await req.json();
            const historyId = parseInt(String(body.historyId || ''), 10);
            if (!historyId || Number.isNaN(historyId)) {
              return errorJson('Invalid historyId');
            }
            const result = revertCuratorOverrideToHistory(historyId, session.actor);
            return json({
              success: true,
              override: result.restored,
              stats: getCuratorStats(),
              history: listCuratorHistory({
                entityType: result.entityType,
                entityKey: result.entityKey,
                limit: 20,
              }),
            });
          }

          // 9. History List
          if (path === '/api/curator/history' && method === 'GET') {
            const entityType = url.searchParams.get('entityType') as CuratorEntityType | null;
            const entityKey = url.searchParams.get('entityKey') || undefined;
            const limit = parseInt(url.searchParams.get('limit') || '40', 10);
            const items = listCuratorHistory({
              entityType: entityType || undefined,
              entityKey,
              limit: Number.isFinite(limit) ? limit : 40,
            });
            return json({ items });
          }

          // 9b. Register & Resolve MAN (Music Authority Number)
          if (path === '/api/curator/man/register' && method === 'POST') {
            const body = await req.json();
            const entityType = body.entityType as CuratorEntityType;
            if (entityType !== 'artist' && entityType !== 'album' && entityType !== 'track') {
              return errorJson('Invalid entityType');
            }
            const registered = registerManEntity({
              entityType,
              entityKey: body.entityKey,
              displayName: String(body.displayName || body.name || body.title || ''),
              artistName: body.artistName || '',
              albumName: body.albumName || '',
              externalIds: body.externalIds,
            });
            return json({ success: true, ...registered });
          }

          const manMatch = path.match(/^\/api\/curator\/man\/([^/]+)$/);
          if (manMatch?.[1] && method === 'GET') {
            const resolved = resolveManCode(decodeURIComponent(manMatch[1]));
            if (!resolved) {
              return errorJson('MAN code not found in curator registry or local library', 404);
            }
            return json(resolved);
          }

          // 10. Inspect Entity (Live Online Baseline + Active Override + History)
          if (path === '/api/curator/entity' && method === 'GET') {
            const entityType = url.searchParams.get('type') as CuratorEntityType;
            const name = url.searchParams.get('name') || '';
            const title = url.searchParams.get('title') || '';
            const artist = url.searchParams.get('artist') || '';
            const album = url.searchParams.get('album') || '';
            const deezerIdParam = url.searchParams.get('deezerId');
            const deezerId = deezerIdParam ? parseInt(deezerIdParam, 10) : undefined;

            if (entityType !== 'artist' && entityType !== 'album' && entityType !== 'track') {
              return errorJson('Invalid entity type');
            }

            const key = (
              url.searchParams.get('key') ||
              normalizeCuratorKey(entityType, { name, title, artist, album })
            )
              .trim()
              .toLowerCase();

            if (!key) return errorJson('Missing entity key or name/title');

            const [baseline, override, history] = await Promise.all([
              fetchOnlineBaseline(entityType, {
                key,
                name: name || artist,
                title,
                artist,
                album,
                deezerId: deezerId && !Number.isNaN(deezerId) ? deezerId : undefined,
              }),
              Promise.resolve(getCuratorOverride(entityType, key)),
              Promise.resolve(listCuratorHistory({ entityType, entityKey: key, limit: 25 })),
            ]);

            const manCode = computeManCode(entityType, key);
            registerManEntity({
              entityType,
              entityKey: key,
              displayName: name || title || override?.display_name || key,
              artistName: artist || name || override?.artist_name || '',
              albumName: album || (entityType === 'album' ? title : '') || override?.album_name || '',
            });

            return json({
              entityType,
              entityKey: key,
              manCode,
              baseline,
              override,
              history,
            });
          }

          // 11. Catalog Browser (Library + Live Online Search + MAN Lookup for Curators)
          if (path === '/api/curator/catalog' && method === 'GET') {
            const q = (url.searchParams.get('q') || '').trim();
            const qLower = q.toLowerCase();
            const lib = collectLibraryEntities();

            const manHit = normalizeManInput(q) ? resolveManCode(q) : null;
            const manCatalogEntry = manHit
              ? {
                  entityType: manHit.entityType,
                  entityKey: manHit.entityKey,
                  manCode: manHit.man_code,
                  displayName: manHit.displayName,
                  artistName: manHit.artistName,
                  albumName: manHit.albumName,
                  coverUrl: getCuratorOverride(manHit.entityType, manHit.entityKey)?.overrides?.picture ||
                    getCuratorOverride(manHit.entityType, manHit.entityKey)?.overrides?.cover_url ||
                    '',
                  deezerId: manHit.externalIds?.deezerId,
                  source: 'man' as const,
                  hasOverride: Boolean(getCuratorOverride(manHit.entityType, manHit.entityKey)),
                }
              : null;

            const localArtists = Array.from(lib.artists.entries())
              .filter(([key, v]) => {
                const mc = computeManCode('artist', key).toLowerCase();
                return !qLower || v.name.toLowerCase().includes(qLower) || mc.includes(qLower);
              })
              .slice(0, 20)
              .map(([key, v]) => ({
                entityType: 'artist' as const,
                entityKey: key,
                manCode: computeManCode('artist', key),
                displayName: v.name,
                artistName: v.name,
                coverUrl: v.cover_url || '',
                source: 'library',
                hasOverride: Boolean(getCuratorOverride('artist', key)),
              }));

            const localAlbums = Array.from(lib.albums.entries())
              .filter(([key, v]) => {
                const mc = computeManCode('album', key).toLowerCase();
                return (
                  !qLower ||
                  v.title.toLowerCase().includes(qLower) ||
                  v.artist.toLowerCase().includes(qLower) ||
                  mc.includes(qLower)
                );
              })
              .slice(0, 20)
              .map(([key, v]) => ({
                entityType: 'album' as const,
                entityKey: key,
                manCode: computeManCode('album', key),
                displayName: v.title,
                artistName: v.artist,
                albumName: v.title,
                year: v.year,
                coverUrl: v.cover_url || '',
                source: 'library',
                hasOverride: Boolean(getCuratorOverride('album', key)),
              }));

            const localTracks = Array.from(lib.tracks.entries())
              .filter(([key, v]) => {
                const mc = computeManCode('track', key).toLowerCase();
                return (
                  !qLower ||
                  v.t.toLowerCase().includes(qLower) ||
                  v.a.toLowerCase().includes(qLower) ||
                  v.al.toLowerCase().includes(qLower) ||
                  mc.includes(qLower)
                );
              })
              .slice(0, 20)
              .map(([key, v]) => ({
                entityType: 'track' as const,
                entityKey: key,
                manCode: computeManCode('track', key),
                displayName: v.t,
                artistName: v.a,
                albumName: v.al,
                year: v.y,
                coverUrl: v.cover_url || '',
                source: 'library',
                hasOverride: Boolean(getCuratorOverride('track', key)),
              }));

            let catArtists: any[] = [];
            let catAlbums: any[] = [];
            let catTracks: any[] = [];

            if (q && !manHit) {
              const catRes = searchCatalogLocal(q, 15);
              catArtists = catRes.artists.map((a: any) => {
                const key = normalizeCuratorKey('artist', { name: a.name });
                return {
                  entityType: 'artist' as const,
                  entityKey: key,
                  manCode: a.manCode || computeManCode('artist', key),
                  displayName: a.name,
                  artistName: a.name,
                  coverUrl: a.picture || a.cover_url || '',
                  source: a.source || 'catalog-db',
                  hasOverride: Boolean(getCuratorOverride('artist', key)),
                };
              });
              catAlbums = catRes.albums.map((al: any) => {
                const key = normalizeCuratorKey('album', { artist: al.artist, title: al.title });
                return {
                  entityType: 'album' as const,
                  entityKey: key,
                  manCode: al.manCode || computeManCode('album', key),
                  displayName: al.title,
                  artistName: al.artist,
                  albumName: al.title,
                  year: al.year,
                  coverUrl: al.cover_url || '',
                  source: al.source || 'catalog-db',
                  hasOverride: Boolean(getCuratorOverride('album', key)),
                };
              });
              catTracks = catRes.tracks.map((tr: any) => {
                const key = normalizeCuratorKey('track', { artist: tr.artist, title: tr.title });
                return {
                  entityType: 'track' as const,
                  entityKey: key,
                  manCode: tr.manCode || computeManCode('track', key),
                  displayName: tr.title,
                  artistName: tr.artist,
                  albumName: tr.album,
                  year: tr.year,
                  coverUrl: tr.cover_url || '',
                  source: tr.source || 'catalog-db',
                  hasOverride: Boolean(getCuratorOverride('track', key)),
                };
              });
            }

            let onlineArtists: any[] = [];
            let onlineAlbums: any[] = [];
            let onlineTracks: any[] = [];

            if (q.length >= 2 && !manHit) {
              const [dzArtists, dzAlbums, dzTracks] = await Promise.all([
                searchDeezerArtists(q).catch(() => []),
                searchDeezerReleases(q).catch(() => []),
                searchDeezerTracks(q).catch(() => []),
              ]);

              onlineArtists = dzArtists.slice(0, 8).map(a => {
                const key = normalizeCuratorKey('artist', { name: a.name });
                return {
                  entityType: 'artist' as const,
                  entityKey: key,
                  manCode: computeManCode('artist', key),
                  displayName: a.name,
                  artistName: a.name,
                  coverUrl: a.thumb || '',
                  deezerId: a.id,
                  source: 'online',
                  hasOverride: Boolean(getCuratorOverride('artist', key)),
                };
              });

              onlineAlbums = dzAlbums.slice(0, 8).map(al => {
                const key = normalizeCuratorKey('album', { artist: al.artist, title: al.title });
                return {
                  entityType: 'album' as const,
                  entityKey: key,
                  manCode: computeManCode('album', key),
                  displayName: al.title,
                  artistName: al.artist,
                  albumName: al.title,
                  year: al.year,
                  coverUrl: al.thumb || '',
                  deezerId: al.id,
                  source: 'online',
                  hasOverride: Boolean(getCuratorOverride('album', key)),
                };
              });

              onlineTracks = dzTracks.slice(0, 8).map(tr => {
                const key = normalizeCuratorKey('track', { artist: tr.artist, title: tr.title });
                return {
                  entityType: 'track' as const,
                  entityKey: key,
                  manCode: computeManCode('track', key),
                  displayName: tr.title,
                  artistName: tr.artist,
                  albumName: tr.album,
                  year: tr.year,
                  coverUrl: tr.cover || '',
                  deezerId: tr.id,
                  source: 'online',
                  hasOverride: Boolean(getCuratorOverride('track', key)),
                };
              });
            }

            const dedup = (items: any[]) => {
              const seen = new Set<string>();
              return items.filter(it => {
                const sig = `${it.entityType}:${it.entityKey}`;
                if (seen.has(sig)) return false;
                seen.add(sig);
                return true;
              });
            };

            return json({
              artists: dedup([
                ...(manCatalogEntry?.entityType === 'artist' ? [manCatalogEntry] : []),
                ...localArtists,
                ...catArtists,
                ...onlineArtists,
              ]).slice(0, 24),
              albums: dedup([
                ...(manCatalogEntry?.entityType === 'album' ? [manCatalogEntry] : []),
                ...localAlbums,
                ...catAlbums,
                ...onlineAlbums,
              ]).slice(0, 24),
              tracks: dedup([
                ...(manCatalogEntry?.entityType === 'track' ? [manCatalogEntry] : []),
                ...localTracks,
                ...catTracks,
                ...onlineTracks,
              ]).slice(0, 24),
            });
          }

          // =========================================================================
          // phpMyAdmin-style DB Explorer, Indexer & Provider Mode Controls
          // =========================================================================

          if (path === '/api/curator/db/overview' && method === 'GET') {
            return json(getDbOverviewStats());
          }

          if (path === '/api/curator/db/provider-mode' && method === 'POST') {
            const body = await req.json().catch(() => ({}));
            const rawMode = String(body?.mode || '').toLowerCase();
            if (rawMode !== 'hybrid' && rawMode !== 'local' && rawMode !== 'online') {
              return errorJson('mode must be hybrid, local, or online');
            }
            const mode = setCatalogProviderMode(rawMode as CatalogProviderMode);
            return json({ success: true, mode });
          }

          if (path === '/api/curator/db/table' && method === 'GET') {
            const dbName = (url.searchParams.get('db') === 'library' ? 'library' : 'catalog') as AdminDbName;
            const table = (url.searchParams.get('table') || 'artists').trim();
            const q = url.searchParams.get('q') || '';
            const limit = Number(url.searchParams.get('limit') || '50');
            const offset = Number(url.searchParams.get('offset') || '0');
            const sortCol = url.searchParams.get('sortCol') || undefined;
            const sortDir = url.searchParams.get('sortDir') === 'ASC' ? 'ASC' : 'DESC';
            return json(
              browseAdminTable({
                dbName,
                table,
                q,
                limit,
                offset,
                sortCol,
                sortDir,
              })
            );
          }

          if (path === '/api/curator/db/row' && method === 'POST') {
            const body = await req.json().catch(() => ({}));
            const table = String(body?.table || '');
            const data = body?.data && typeof body.data === 'object' ? body.data : {};
            if (table === 'artists' || table === 'catalog_artists') {
              if (!data.name) return errorJson('Artist name is required');
              return json({ success: true, ...upsertCatalogArtist(data) });
            }
            if (table === 'albums' || table === 'catalog_albums') {
              if (!data.title) return errorJson('Album title is required');
              return json({ success: true, ...upsertCatalogAlbum(data) });
            }
            if (table === 'recordings' || table === 'catalog_tracks') {
              if (!data.title) return errorJson('Track title is required');
              return json({ success: true, ...upsertCatalogTrack(data) });
            }
            return errorJson('Direct row insert is supported on artists, albums, and recordings');
          }

          if (path === '/api/curator/db/row' && method === 'PATCH') {
            const body = await req.json().catch(() => ({}));
            const dbName = (body?.db === 'library' ? 'library' : 'catalog') as AdminDbName;
            const table = String(body?.table || '').trim();
            const pkValue = body?.pkValue;
            const patch = body?.patch && typeof body.patch === 'object' ? body.patch : {};
            if (!table || pkValue === undefined || pkValue === null || pkValue === '') {
              return errorJson('table and pkValue are required');
            }
            return json(updateAdminRow({ dbName, table, pkValue, patch }));
          }

          if (path === '/api/curator/db/row' && method === 'DELETE') {
            const body = await req.json().catch(() => ({}));
            const dbName = (body?.db === 'library' ? 'library' : 'catalog') as AdminDbName;
            const table = String(body?.table || '').trim();
            const pkValue = body?.pkValue;
            if (!table || pkValue === undefined || pkValue === null || pkValue === '') {
              return errorJson('table and pkValue are required');
            }
            return json(deleteAdminRow({ dbName, table, pkValue }));
          }

          if (path === '/api/curator/db/seed-library' && method === 'POST') {
            return json({ success: true, ...seedCatalogFromLibrary() });
          }

          if (path === '/api/curator/db/sync-topic' && method === 'POST') {
            const body = await req.json().catch(() => ({}));
            const query = String(body?.query || '').trim();
            const enrichProfiles = body?.enrichProfiles !== false;
            if (!query) return errorJson('query is required');
            const startedAt = Date.now();
            const [artists, albums, tracks] = await Promise.all([
              searchDeezerArtists(query).catch(() => []),
              searchDeezerReleases(query).catch(() => []),
              searchDeezerTracks(query).catch(() => []),
            ]);
            let added = 0;
            let profilesEnriched = 0;
            for (const a of artists.slice(0, 15)) {
              const res = upsertCatalogArtist({
                name: a.name,
                picture: a.thumb,
                albumCount: a.nb_album,
                deezerId: a.id,
                source: 'topic-sync',
              });
              if (res.inserted) added++;
            }
            for (const al of albums.slice(0, 20)) {
              const res = upsertCatalogAlbum({
                title: al.title,
                artistName: al.artist || '',
                year: al.year,
                format: al.format,
                label: al.label,
                catalog_no: al.catalog_no,
                barcode: al.barcode,
                cover_url: al.thumb,
                track_count: al.track_count,
                deezerId: typeof al.id === 'number' ? al.id : undefined,
                source: 'topic-sync',
              });
              if (res.inserted) added++;
            }
            for (const t of tracks.slice(0, 25)) {
              const res = upsertCatalogTrack({
                title: t.title,
                artistName: t.artist || '',
                albumName: t.album || '',
                year: t.year,
                isrc: t.isrc,
                deezerId: typeof t.id === 'number' ? t.id : undefined,
                len: t.duration,
                cover_url: t.cover,
                source: 'topic-sync',
              });
              if (res.inserted) added++;
            }
            if (enrichProfiles) {
              for (const a of artists.slice(0, 3)) {
                try {
                  const prof = await getArtistProfile(a.name);
                  if (prof?.name) {
                    harvestArtistProfileIntoCatalog(prof, 'topic-sync');
                    profilesEnriched++;
                  }
                } catch {}
              }
            }
            return json({
              success: true,
              query,
              artistsFetched: artists.length,
              albumsFetched: albums.length,
              tracksFetched: tracks.length,
              profilesEnriched,
              newRowsInserted: added,
              durationMs: Date.now() - startedAt,
            });
          }

          if (path === '/api/curator/db/import-dump' && method === 'POST') {
            const body = await req.json().catch(() => ({}));
            const sourceLabel = String(body?.sourceLabel || 'dump-import');
            let records: any[] = [];
            if (Array.isArray(body?.records)) {
              records = body.records;
            } else if (typeof body?.rawText === 'string') {
              const trimmed = body.rawText.trim();
              if (trimmed.startsWith('[')) {
                const parsed = JSON.parse(trimmed);
                if (!Array.isArray(parsed)) return errorJson('JSON dump must be an array of records');
                records = parsed;
              } else {
                const lines = trimmed.split(/\r?\n/).map((l: string) => l.trim()).filter(Boolean);
                records = lines.map((line: string) => JSON.parse(line));
              }
            } else {
              return errorJson('Provide records array or rawText (JSON array / JSONL)');
            }
            return json({ success: true, ...ingestCatalogDumpRecords(records, sourceLabel) });
          }

          if (path === '/api/curator/db/rebuild-fts' && method === 'POST') {
            const busyJob = getActiveCatalogJob();
            if (busyJob) return errorJson(`Another catalog job is already running (${busyJob})`, 409);
            server.timeout(req, 0); // takes minutes on the full catalog; default idle timeout is 10s
            return json({ success: true, ...(await runFtsRebuildJob()) });
          }

          if (path === '/api/curator/db/sql' && method === 'POST') {
            const body = await req.json().catch(() => ({}));
            const dbName = (body?.db === 'library' ? 'library' : 'catalog') as AdminDbName;
            const sql = String(body?.sql || '');
            assertSqlAvoidsAccounts(sql);
            const allowWrite = Boolean(body?.allowWrite);
            return json(executeAdminSql({ dbName, sql, allowWrite }));
          }

          if (path === '/api/curator/db/schema/postgres' && method === 'GET') {
            return new Response(POSTGRES_SCHEMA_SQL.trim(), {
              headers: {
                'Content-Type': 'text/plain; charset=utf-8',
                'Content-Disposition': 'attachment; filename="fmsort_postgres_schema.sql"',
                'Access-Control-Allow-Origin': '*',
              },
            });
          }

          if (path === '/api/curator/db/mb-dumps' && method === 'GET') {
            return json({ dumpsDir: 'data/dumps', files: listAvailableMbDumps() });
          }

          if (path === '/api/curator/db/pick-dump-file' && method === 'POST') {
            if (process.platform !== 'darwin') {
              return errorJson('Native file dialog is only supported on macOS', 501);
            }
            const pickedPath = await new Promise<string | null>((resolve, reject) => {
              execFile(
                'osascript',
                [
                  '-e',
                  'POSIX path of (choose file with prompt "Select MusicBrainz dump archive (.tar.xz, .jsonl, .gz)")',
                ],
                (err, stdout, stderr) => {
                  if (err) {
                    if (String(stderr || err.message || '').includes('User canceled') || (err as any).code === 1) {
                      resolve(null);
                      return;
                    }
                    reject(err);
                    return;
                  }
                  const trimmed = (stdout || '').trim();
                  resolve(trimmed || null);
                }
              );
            });
            if (!pickedPath) {
              return json({ cancelled: true, filePath: null });
            }
            return json({
              cancelled: false,
              filePath: pickedPath,
              inferredDataset: inferMbDatasetFromPath(pickedPath),
            });
          }

          if (path === '/api/curator/db/enricher' && method === 'GET') {
            return json(getCatalogEnricherStatus());
          }

          if (path === '/api/curator/db/enricher' && method === 'POST') {
            const body = await req.json().catch(() => ({}));
            const action = String(body?.action || '').toLowerCase();
            if (action === 'start') {
              const intervalMs = body?.intervalMs ? Number(body.intervalMs) : undefined;
              const concurrency = body?.concurrency ? Number(body.concurrency) : undefined;
              return json(startCatalogEnricher({ intervalMs, concurrency }));
            }
            if (action === 'stop') {
              return json(stopCatalogEnricher());
            }
            return errorJson('action must be start or stop');
          }

          if (path === '/api/curator/db/mb-sync' && method === 'GET') {
            return json(getMbImportJobStatus());
          }

          if (path === '/api/curator/db/mb-sync' && method === 'POST') {
            const busyJob = getActiveCatalogJob();
            if (busyJob) return errorJson(`Another catalog job is already running (${busyJob})`, 409);
            const body = await req.json().catch(() => ({}));
            const rawDs = String(body?.dataset || 'artist').trim();
            if (rawDs !== 'artist' && rawDs !== 'release-group' && rawDs !== 'release' && rawDs !== 'recording') {
              return errorJson('dataset must be artist, release-group, release, or recording');
            }
            const dataset = rawDs as MbEntityDataset;
            const filePath = typeof body?.filePath === 'string' && body.filePath.trim() ? body.filePath.trim() : undefined;
            const limit = body?.limit ? Number(body.limit) : undefined;

            // Fire-and-forget background ingestion; UI polls GET /api/curator/db/mb-sync
            void runMbImportJob({ dataset, filePath, limit }).catch(err => {
              console.error('[Curator MB Sync Error]', err);
            });

            return json({ started: true, dataset, status: getMbImportJobStatus() }, 202);
          }

          if (path === '/api/curator/db/integrity' && method === 'GET') {
            return json(getIntegrityJobStatus());
          }

          if (path === '/api/curator/db/integrity' && method === 'POST') {
            const busyJob = getActiveCatalogJob();
            if (busyJob) return errorJson(`Another catalog job is already running (${busyJob})`, 409);
            const body = await req.json().catch(() => ({}));
            const deep = Boolean(body?.deep);

            void runIntegrityJob(deep).catch(err => {
              console.error('[Curator Integrity Check Error]', err);
            });

            return json({ started: true, status: getIntegrityJobStatus() }, 202);
          }

          if (path === '/api/curator/db/export' && method === 'GET') {
            const format = (url.searchParams.get('format') || 'json').toLowerCase();
            const userId = url.searchParams.get('userId') || undefined;
            const includeSchema = url.searchParams.get('includeSchema') !== 'false';

            if (format === 'catalog-jsonl' || format === 'jsonl' || format === 'ndjson') {
              const ndjson = exportCatalogToNdjson();
              return new Response(ndjson, {
                headers: {
                  'Content-Type': 'application/x-ndjson; charset=utf-8',
                  'Content-Disposition': 'attachment; filename="fmsort_catalog_world.jsonl"',
                  'Access-Control-Allow-Origin': '*',
                },
              });
            }

            const payload = exportDatabaseToJson('data/fmsort.db', userId, 'data/catalog.db');
            // Password hashes only leave through the command line (bun run export:db)
            for (const u of payload.users) u.password_hash = null;

            if (format === 'postgres' || format === 'sql') {
              const sql = exportToPostgresSql(payload, { includeSchema });
              return new Response(sql, {
                headers: {
                  'Content-Type': 'text/plain; charset=utf-8',
                  'Content-Disposition': 'attachment; filename="fmsort_postgres_migration.sql"',
                  'Access-Control-Allow-Origin': '*',
                },
              });
            }

            return new Response(JSON.stringify(payload, null, 2), {
              headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Content-Disposition': 'attachment; filename="fmsort_snapshot_v2.json"',
                'Access-Control-Allow-Origin': '*',
              },
            });
          }

          if (path.startsWith('/api/')) {
            return errorJson(`Curator API endpoint not found: ${path}`, 404);
          }

          // Serve built Curator Panel SPA assets or curator.html
          if (path.startsWith('/assets/')) {
            const assetFile = Bun.file(`dist${path}`);
            if (await assetFile.exists()) return new Response(assetFile);
          }

          const distCurator = Bun.file('dist/curator.html');
          if (await distCurator.exists()) {
            return new Response(distCurator, {
              headers: { 'Content-Type': 'text/html; charset=utf-8' },
            });
          }

          // Fallback to Vite dev server if running in dev mode without dist build
          return new Response(
            `<!doctype html><html><body style="background:#09090b;color:#e4e4e7;font-family:system-ui;padding:32px;"><h2>FMSort Curator Panel (:3002)</h2><p>Build assets first with <code>npm run build</code> or open <a href="http://localhost:5173/curator.html" style="color:#38bdf8">Vite Curator Dev UI</a>.</p></body></html>`,
            { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          );
        } catch (err: any) {
          console.error('[Curator Server Error]', err);
          return errorJson(err?.message || 'Internal Server Error', 500);
        }
      },
    });

    console.log(`[FMSort Curator Panel] Running on http://localhost:${server.port}`);
    return server;
  } catch (err: any) {
    if (err?.code === 'EADDRINUSE') {
      console.log(`[FMSort Curator Panel] Port ${port} already bound; using existing listener.`);
      return null;
    }
    console.warn(`[FMSort Curator Panel] Failed to start on port ${port}:`, err);
    return null;
  }
}

if (import.meta.main) {
  initDb();
  initCatalogDb();
  startCuratorServer(DEFAULT_CURATOR_PORT);
}
