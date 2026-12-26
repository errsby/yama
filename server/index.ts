import {
  DEFAULT_USER_ID,
  db,
  initDb,
  getFullTree,
  createNode,
  updateNode,
  deleteNode,
  createTrack,
  updateTrack,
  deleteTrack,
  deleteTracksBatch,
  moveTracksBatch,
  pasteItems,
  exportLibrary,
  importLibrary,
  getUserSetting,
  setUserSetting,
  deleteUserSetting,
  getAllTracks,
  getTrackById,
  recordNodeUserEditedFields,
  recordTrackUserEditedFields,
} from './db';
import { resolveRequestUser, needsAccount, canManageAccounts } from './authContext';
import { sqliteSessionStore } from './stores/sqliteStores';
import {
  buildCorsHeaders,
  clientIp,
  ensureUserSystemItems,
  ensureRecentlyPlayedNode,
  readStoredDeezerSession,
  DEEZER_SESSION_KEY,
  handleAuthAndMediaRoute,
} from './authRoutes';
import {
  executeFastSearch,
  executeEnrichedSearch,
  executeHybridSearch,
} from './search';
import {
  searchMusicBrainzReleases,
  getMusicBrainzReleaseDetails,
} from './musicbrainz';
import {
  isDiscogsConfigured,
  searchDiscogsReleases,
  searchDiscogsArtists,
  getDiscogsReleaseDetails,
  getDiscogsBiggerArtwork,
  getDiscogsArtistReleases,
} from './discogs';
import {
  searchDeezerReleases,
  searchDeezerArtists,
  searchDeezerTracks,
  getDeezerReleaseDetails,
  getDeezerArtistDetails,
  lookupIsrc,
  lookupFullTrackMetadata,
  getArtistSuggestedProjects,
  validateDeezerArl,
  getDeezerUserSession,
  isDeezerArlExpired,
  resolveDeezerTrackId,
  getDecryptedTrackStream,
  SYSTEM_RECENTLY_PLAYED_ID,
  SYSTEM_RECENTLY_PLAYED_NAME,
  fetchDeezerRecentlyPlayed,
  type DeezerRecentlyPlayedTrack,
} from './deezer';
import { getArtistProfile } from './artistProfile';
import {
  getAggregatedMediaNews,
  getMediaArchiveSummaries,
  startMediaWireBackgroundCurator,
} from './mediaNews';
import { deduplicateAlbumNode, syncAlbumTracklist } from './albumSync';
import { planRecentlyPlayedMerge } from './recentlyPlayed';
import { resolveShareLinks } from './shareResolve';
import { parseCrateArtId, renderCrateArtSvg } from '../src/services/crateArt';
import { crateIdOf, isRootDestination, TRACK_NEEDS_CRATE } from '../src/services/destinations';
import { normalizePagePicks } from '../src/services/pagePicks';
import {
  applyArtistProfileOverride,
  applyDiscoverArtistOverride,
  applyDiscoverSearchOverrides,
  applyHybridSearchOverrides,
  applyReleaseDetailOverride,
  applySearchReleasesOverrides,
  applySuggestedProjectsOverrides,
  applyTrackObjectOverride,
  applyTreeOverrides,
  findAlbumOverride,
  findArtistOverride,
  registerManEntity,
  serveCuratorMedia,
} from './curatorOverrides';
import {
  catalogDb,
  getCatalogAlbumDetails,
  getCatalogArtistProfile,
  getCatalogDiscoverArtistDetails,
  getCatalogProviderMode,
  harvestArtistProfileIntoCatalog,
  initCatalogDb,
  searchCatalogLocal,
  upsertCatalogAlbum,
  upsertCatalogArtist,
  upsertCatalogTrack,
} from './catalogDb';
import { resolveAlbumCover } from './catalogCovers';
import { fillTreeArt, requestArt } from './artHeal';
import { createReport, healConfig, healStats, listReports, ReportError, requestHeal, startHealing } from './heal';
import { healOnView } from './heal/onView';
import { attachDiscoverTracklists } from './discoverTracklists';
import { appleDeveloperToken, playbackPublicView } from './playbackProviders';
import { handlePlaybackRoute } from './playbackRoutes';
import { usage as healUsage } from './heal/limits';
import { countAttempt } from './accounts';
import { getArtistPulse } from './artistPulse';
import { exportLive, handleLiveRoute, startLive } from './live';
import { AccountError } from './accounts';
import { killActiveCatalogJob } from './catalogJobRunner';
import { nodeBeforeEdit, recordCrateCreated, recordNodeEdit, recordTrackEdit } from './activity';
import { startCuratorServer } from './curator';
import { startTasteRefresher } from './tasteMatch';

export const SYSTEM_FOLDER_ID = 'system';
export const SYSTEM_FOLDER_NAME = 'System';

initDb();
initCatalogDb();

function scheduleCatalogSearchHarvest(
  artists: any[] = [],
  albums: any[] = [],
  tracks: any[] = [],
  source = 'online-harvest'
) {
  setTimeout(() => {
    try {
      for (const a of artists.slice(0, 20)) {
        if (!a?.name) continue;
        upsertCatalogArtist({
          name: a.name,
          picture: a.picture || a.cover_url || a.thumb || a.image,
          genres: Array.isArray(a.genres) ? a.genres : [],
          deezerId: typeof a.id === 'number' ? a.id : undefined,
          source: a.source || source,
        });
      }
      for (const al of albums.slice(0, 20)) {
        if (!al?.title) continue;
        const primaryVersion = Array.isArray(al.versions) ? al.versions[0] : al;
        upsertCatalogAlbum({
          title: al.title,
          artistName: al.artist || primaryVersion?.artist || '',
          year: al.year || primaryVersion?.year,
          release_date: al.release_date || primaryVersion?.release_date,
          record_type: al.record_type || primaryVersion?.record_type,
          format: primaryVersion?.format || al.format,
          label: primaryVersion?.label || al.label,
          catalog_no: primaryVersion?.catalog_no || al.catalog_no,
          barcode: primaryVersion?.barcode || al.barcode,
          genres: Array.isArray(al.genres) ? al.genres : [],
          cover_url: al.cover_url || primaryVersion?.cover_url || primaryVersion?.thumb || al.thumb,
          track_count: al.track_count || primaryVersion?.track_count,
          deezerId: typeof al.id === 'number' ? al.id : undefined,
          source: al.source || primaryVersion?.source || source,
        });
      }
      for (const t of tracks.slice(0, 25)) {
        if (!t?.title) continue;
        upsertCatalogTrack({
          title: t.title,
          artistName: t.artist || '',
          albumName: t.album || '',
          track_no: t.track_no,
          year: t.year,
          format: t.format,
          catalog_no: t.catalog_no,
          barcode: t.barcode,
          isrc: t.isrc,
          deezerId: typeof t.id === 'number' ? t.id : undefined,
          len: t.len ?? t.duration,
          bpm: t.bpm,
          key: t.key,
          cover_url: t.cover_url || t.cover,
          source: t.source || source,
        });
      }
    } catch (err: any) {
      console.warn('[Catalog Harvest Error]', err?.message);
    }
  }, 0);
}

function mergeCatalogWithOnlineSearch(
  local: { artists: any[]; albums: any[]; tracks: any[] },
  online: { artists: any[]; albums: any[]; tracks?: any[] }
) {
  const norm = (s: any) => String(s || '').trim().toLowerCase();

  const localArtistMap = new Map<string, any>();
  for (const a of local.artists || []) {
    const k = norm(a?.name);
    if (k && !localArtistMap.has(k)) localArtistMap.set(k, a);
  }

  const seenArtists = new Set<string>();
  const artists: any[] = [];
  for (const a of [...(online.artists || []), ...(local.artists || [])]) {
    const k = norm(a?.name);
    if (!k || seenArtists.has(k)) continue;
    seenArtists.add(k);
    const localHit = localArtistMap.get(k);
    artists.push(
      localHit
        ? {
            ...a,
            thumb: a.thumb || a.picture || localHit.thumb || localHit.picture || '',
            picture: a.picture || a.thumb || localHit.picture || localHit.thumb || '',
            nb_album: a.nb_album || localHit.nb_album || 0,
            man_code: a.man_code || localHit.man_code,
            disambiguation: a.disambiguation || localHit.disambiguation || '',
          }
        : a
    );
  }

  const localAlbumMap = new Map<string, any>();
  for (const al of local.albums || []) {
    const k = `${norm(al?.title)}||${norm(al?.artist)}`;
    if (norm(al?.title) && !localAlbumMap.has(k)) localAlbumMap.set(k, al);
  }

  const seenAlbums = new Set<string>();
  const albums: any[] = [];
  for (const al of [...(online.albums || []), ...(local.albums || [])]) {
    const k = `${norm(al?.title)}||${norm(al?.artist)}`;
    if (!norm(al?.title) || seenAlbums.has(k)) continue;
    seenAlbums.add(k);
    const localHit = localAlbumMap.get(k);
    albums.push(
      localHit
        ? {
            ...al,
            thumb: al.thumb || al.cover_url || localHit.thumb || localHit.cover_url || '',
            cover_url: al.cover_url || al.thumb || localHit.cover_url || localHit.thumb || '',
            man_code: al.man_code || localHit.man_code,
          }
        : al
    );
  }

  const seenTracks = new Set<string>();
  const tracks: any[] = [];
  for (const t of [...(online.tracks || []), ...(local.tracks || [])]) {
    const k = `${norm(t?.title)}||${norm(t?.artist)}||${norm(t?.album)}`;
    if (!norm(t?.title) || seenTracks.has(k)) continue;
    seenTracks.add(k);
    tracks.push(t);
  }

  return { artists, albums, tracks };
}

function mergeDiscoverArtistData(online: any, local: any) {
  if (!online) return local;
  if (!local) return online;

  const norm = (s: any) => String(s || '').trim().toLowerCase();
  const seenAlbums = new Set<string>();
  const mergedAlbums: any[] = [];
  for (const al of [...(online.albums || []), ...(local.albums || [])]) {
    const k = norm(al?.title);
    if (!k || seenAlbums.has(k)) continue;
    seenAlbums.add(k);
    mergedAlbums.push(al);
  }

  const seenTracks = new Set<string>();
  const mergedTracks: any[] = [];
  for (const tr of [...(online.topTracks || []), ...(local.topTracks || [])]) {
    const k = `${norm(tr?.title)}||${norm(tr?.album)}`;
    if (!norm(tr?.title) || seenTracks.has(k)) continue;
    seenTracks.add(k);
    mergedTracks.push(tr);
  }

  return {
    ...online,
    picture: online.picture || local.picture || '',
    nb_album: Math.max(online.nb_album || 0, mergedAlbums.length),
    nb_fan: Math.max(online.nb_fan || 0, local.nb_fan || 0),
    albums: mergedAlbums,
    topTracks: mergedTracks,
    man_code: online.man_code || local.man_code,
  };
}

const RECENTLY_PLAYED_DEFAULT_COVER = 'https://e-cdns-images.dzcdn.net/images/common/favicon/favicon-32x32.png';

/**
 * System items (Recently Played, …) are root nodes rendered in a fixed strip at the top of the
 * Library Drawer. Make sure they exist and stay at the root. (The old 'System' folder is gone —
 * see migration 005.)
 */
ensureUserSystemItems(DEFAULT_USER_ID);

const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3001;
const HOST = process.env.HOST || '0.0.0.0';

const server = Bun.serve({
  hostname: HOST,
  port: PORT,
  async fetch(req, server) {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;

    const json = (data: any, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: {
          'Content-Type': 'application/json',
          ...buildCorsHeaders(req),
        },
      });

    const errorJson = (message: string, status = 400) => json({ error: message }, status);

    if (method === 'OPTIONS') {
      return new Response(null, {
        headers: buildCorsHeaders(req),
      });
    }

    // API Routes
    try {
      const authRequired =
        process.env.AUTH_REQUIRED === 'true' || process.env.AUTH_REQUIRED === '1';
      const requestUser = resolveRequestUser({
        headers: req.headers,
        sessionStore: sqliteSessionStore,
        authRequired,
      });

      if (!requestUser?.authenticated && needsAccount(method, path)) {
        return errorJson('Sign in to save to the server', 401);
      }

      // Auth, profile, workspaces & local user media routes
      const authHandled = await handleAuthAndMediaRoute({
        req,
        url,
        path,
        method,
        user: requestUser,
        authRequired,
        ip: clientIp(req, server.requestIP(req)?.address),
      });
      if (authHandled) return authHandled;

      // Generated crate thumbnails: a pure function of the id in the URL, so cache forever
      const crateArtId = path.startsWith('/api/crate-art/') ? parseCrateArtId(path) : null;
      if (crateArtId && method === 'GET') {
        return new Response(renderCrateArtSvg(crateArtId), {
          headers: {
            'Content-Type': 'image/svg+xml; charset=utf-8',
            'Cache-Control': 'public, max-age=31536000, immutable',
            ...buildCorsHeaders(req),
          },
        });
      }

      // 0. Curator Media & Public MAN Registration
      const curatorMediaMatch = path.match(/^\/api\/media\/curator\/([^/]+)$/);
      if (curatorMediaMatch?.[1] && method === 'GET') {
        const resp = serveCuratorMedia(curatorMediaMatch[1]);
        if (resp) return resp;
        return errorJson('Media not found', 404);
      }

      const coverMatch = path.match(/^\/api\/media\/cover\/([0-9a-f-]{36})$/);
      if (coverMatch?.[1] && method === 'GET') {
        try {
          const coverUrl = await resolveAlbumCover(coverMatch[1]);
          if (!coverUrl) return new Response(null, { status: 404, headers: { 'Cache-Control': 'public, max-age=3600' } });
          return new Response(null, { status: 302, headers: { Location: coverUrl, 'Cache-Control': 'public, max-age=86400' } });
        } catch {
          return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
        }
      }

      // 0a. Artist Pulse: news, personal facts, latest release and links for one artist (the "Did You Know?" feed)
      if (path === '/api/pulse/artist' && method === 'GET') {
        const name = (url.searchParams.get('name') || '').trim().slice(0, 120);
        if (!name) return errorJson('name is required', 400);
        try {
          return json(await getArtistPulse(name));
        } catch (err: any) {
          return errorJson(err?.message || 'Artist pulse unavailable', 502);
        }
      }

      // 0b. Automated Music Media / News Center (Background-curated + Daily Archive)
      if (path === '/api/media/news' && method === 'GET') {
        const forceRefresh = url.searchParams.get('refresh') === '1' || url.searchParams.get('refresh') === 'true';
        const dateKey = url.searchParams.get('date')?.trim() || undefined;
        if (dateKey && !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
          return errorJson('Invalid archive date format (expected YYYY-MM-DD)', 400);
        }
        try {
          const payload = await getAggregatedMediaNews({
            forceRefresh,
            dateKey,
            userId: requestUser?.userId || (authRequired ? undefined : DEFAULT_USER_ID),
          });
          return json(payload);
        } catch (err: any) {
          if (dateKey) {
            return errorJson(err?.message || `Archive not found for ${dateKey}`, 404);
          }
          throw err;
        }
      }

      if (path === '/api/media/archives' && method === 'GET') {
        return json({ archives: getMediaArchiveSummaries() });
      }

      if (path.startsWith('/api/') && !requestUser) {
        return errorJson('Authentication required', 401);
      }

      // Live: concerts, who is going, the saved place (server/live/)
      if (path === '/api/live' || path.startsWith('/api/live/')) {
        try {
          const out = await handleLiveRoute({ req, url, path, method, user: requestUser, ip: clientIp(req, server.requestIP(req)?.address) });
          if (out !== undefined) return json(out);
        } catch (err) {
          if (err instanceof AccountError) return errorJson(err.message, err.status);
          throw err;
        }
      }

      const userId = requestUser?.userId || DEFAULT_USER_ID;
      const isRecentlyPlayedNode = (nodeId: string): boolean => {
        if (!nodeId) return false;
        if (nodeId === SYSTEM_RECENTLY_PLAYED_ID && userId === DEFAULT_USER_ID) return true;
        const row = db
          .query('SELECT system_key FROM nodes WHERE id = ? AND user_id = ?')
          .get(nodeId, userId) as { system_key?: string } | undefined;
        return row?.system_key === 'deezer_recently_played';
      };

      if (path === '/api/curator/man/register' && method === 'POST') {
        const body = await req.json();
        const entityType = body.entityType;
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

      // 1. Full Library Tree
      if (path === '/api/tree' && method === 'GET') {
        ensureUserSystemItems(userId);
        // Empty covers are filled from the artwork the background jobs found (the rows stay as they are)
        const tree = fillTreeArt(applyTreeOverrides(getFullTree(userId)));
        return json(tree);
      }

      // 2. Create Node
      if (path === '/api/nodes' && method === 'POST') {
        const body = await req.json();
        if (!body.name || !body.type) {
          return errorJson('Missing name or type');
        }
        const node = createNode({
          parent_id: body.parent_id || null,
          type: body.type,
          name: body.name,
          sort_order: body.sort_order,
          cover_url: body.cover_url || '',
          category: body.category || undefined,
        }, userId);
        recordNodeUserEditedFields(node.id, [
          'name',
          ...(body.cover_url ? ['cover_url'] : []),
        ], userId);
        recordCrateCreated(userId, { id: node.id, type: body.type, name: body.name, cover_url: body.cover_url || '' });
        return json(node, 201);
      }

      // 3. Update Node: PATCH /api/nodes/:id
      const nodeMatch = path.match(/^\/api\/nodes\/([^/]+)$/);
      if (nodeMatch && method === 'PATCH') {
        const id = decodeURIComponent(nodeMatch[1]);
        const body = await req.json();
        // The system folders must remain in root library
        if (id === SYSTEM_FOLDER_ID) {
          if (body.parent_id !== undefined && body.parent_id !== null) {
            return errorJson('System folder must remain in root library', 400);
          }
          if (body.name !== undefined && body.name !== SYSTEM_FOLDER_NAME) {
            return errorJson('Cannot rename inremovable System folder', 400);
          }
        }
        if (isRecentlyPlayedNode(id) && body.parent_id !== undefined && body.parent_id !== null) {
          return errorJson('Recently Played folder must remain in root library', 400);
        }
        if (isRecentlyPlayedNode(id) && body.category) {
          return errorJson('System items cannot be assigned a category', 400);
        }
        const beforeEdit = nodeBeforeEdit(id, userId);
        const updated = updateNode(id, body, userId);
        if (!updated) return errorJson('Node not found', 404);
        recordNodeEdit(userId, beforeEdit, body);
        recordNodeUserEditedFields(
          id,
          Object.keys(body).filter(k => k !== 'sort_order' && k !== 'parent_id'),
          userId
        );
        return json({ success: true });
      }

      // 4. Delete Node: DELETE /api/nodes/:id
      if (nodeMatch && method === 'DELETE') {
        const id = decodeURIComponent(nodeMatch[1]);
        if (id === SYSTEM_FOLDER_ID) {
          return errorJson('Cannot delete inremovable System folder', 403);
        }
        if (isRecentlyPlayedNode(id)) {
          return errorJson('Cannot delete inremovable Recently Played system folder', 403);
        }
        const deleted = deleteNode(id, userId);
        if (!deleted) return errorJson('Node not found', 404);
        return json({ success: true });
      }

      // 5. Add Track to Node: POST /api/nodes/:id/tracks
      const nodeTracksMatch = path.match(/^\/api\/nodes\/([^/]+)\/tracks$/);
      if (nodeTracksMatch && method === 'POST') {
        const nodeId = decodeURIComponent(nodeTracksMatch[1]);
        if (isRecentlyPlayedNode(nodeId)) {
          return errorJson('Cannot manually add tracks to Recently Played', 403);
        }
        if (isRootDestination(nodeId)) return errorJson(TRACK_NEEDS_CRATE);
        const body = await req.json();
        const track = createTrack({
          node_id: nodeId,
          t: body.t || body.title || 'Untitled',
          a: body.a || body.artist || 'Unknown Artist',
          al: body.al || body.album || '',
          y: body.y || body.year || 0,
          f: body.f || body.format || '',
          c: body.c || body.catalog_no || '—',
          bc: body.bc || body.barcode || '—',
          mb: body.mb || body.mbid || '—',
          isrc: body.isrc || '—',
          len: body.len || body.length || 0,
          bpm: body.bpm || 0,
          key: body.key || '',
          sort_order: body.sort_order || 0,
          cover_url: body.cover_url || '',
          rating: body.rating !== undefined ? body.rating : null,
          review_notes: body.review_notes || '',
          review_tags: Array.isArray(body.review_tags) ? body.review_tags : [],
          is_pick: Boolean(body.is_pick),
          rated_at: body.rated_at || null,
        }, userId);
        recordTrackUserEditedFields(
          track.id,
          ['t', 'a', 'al', 'y', 'f', 'c', 'bc', 'mb', 'isrc', 'len', 'bpm', 'key', 'cover_url'].filter(
            f => body[f] !== undefined || (f === 't' && body.title !== undefined) || (f === 'a' && body.artist !== undefined) || (f === 'al' && body.album !== undefined)
          ),
          userId
        );
        return json(track, 201);
      }

      // 6. Update Track: PATCH /api/tracks/:id
      const trackMatch = path.match(/^\/api\/tracks\/(\d+)$/);
      if (trackMatch && method === 'PATCH') {
        const id = parseInt(trackMatch[1], 10);
        const tr = getTrackById(id, userId);
        if (!tr) return errorJson('Track not found', 404);
        if (isRecentlyPlayedNode(tr.node_id)) {
          return errorJson('Tracks in Recently Played cannot be modified', 403);
        }
        const body = await req.json();
        updateTrack(id, body, userId);
        recordTrackUserEditedFields(id, Object.keys(body), userId);
        recordTrackEdit(userId, tr, body);
        return json({ success: true });
      }

      // 7. Delete Track: DELETE /api/tracks/:id
      if (trackMatch && method === 'DELETE') {
        const id = parseInt(trackMatch[1], 10);
        const tr = getTrackById(id, userId);
        if (!tr) return errorJson('Track not found', 404);
        if (isRecentlyPlayedNode(tr.node_id)) {
          return errorJson('Tracks in Recently Played cannot be deleted', 403);
        }
        deleteTrack(id, userId);
        return json({ success: true });
      }

      // 8. Batch Delete Tracks: POST /api/tracks/batch-delete
      if (path === '/api/tracks/batch-delete' && method === 'POST') {
        const body = await req.json();
        if (!Array.isArray(body.ids)) {
          return errorJson('ids must be an array');
        }
        const safeIds = body.ids.filter((id: number) => {
          const tr = getTrackById(id, userId);
          return tr && !isRecentlyPlayedNode(tr.node_id);
        });
        deleteTracksBatch(safeIds, userId);
        return json({ success: true });
      }

      // 9. Batch Move Tracks: POST /api/tracks/batch-move
      if (path === '/api/tracks/batch-move' && method === 'POST') {
        const body = await req.json();
        if (!Array.isArray(body.ids) || !body.targetNodeId) {
          return errorJson('Missing ids or targetNodeId');
        }
        if (isRecentlyPlayedNode(body.targetNodeId)) {
          return errorJson('Cannot move tracks into Recently Played', 403);
        }
        if (isRootDestination(body.targetNodeId)) return errorJson(TRACK_NEEDS_CRATE);
        const safeIds = body.ids.filter((id: number) => {
          const tr = getTrackById(id, userId);
          return tr && !isRecentlyPlayedNode(tr.node_id);
        });
        moveTracksBatch(safeIds, body.targetNodeId, userId);
        return json({ success: true });
      }

      // 9-rev. Batch Review Tracks: POST /api/tracks/batch-review
      if (path === '/api/tracks/batch-review' && method === 'POST') {
        const body = await req.json();
        if (!Array.isArray(body.ids)) {
          return errorJson('ids must be an array');
        }
        const safeIds = body.ids.filter((id: number) => {
          const tr = getTrackById(id, userId);
          return tr && !isRecentlyPlayedNode(tr.node_id);
        });
        const updates: Record<string, any> = {};
        if (body.rating !== undefined) updates.rating = body.rating;
        if (body.is_pick !== undefined) updates.is_pick = Boolean(body.is_pick);
        if (body.review_notes !== undefined) updates.review_notes = body.review_notes;
        if (body.review_tags !== undefined) updates.review_tags = body.review_tags;
        if (body.rated_at !== undefined) updates.rated_at = body.rated_at;
        const beforeBatch = safeIds.slice(0, 25).map((id: number) => getTrackById(id, userId));
        db.transaction(() => {
          for (const id of safeIds) {
            updateTrack(id, updates, userId);
          }
        })();
        // Activity: the first 25 of a batch (the feed groups them by person and day anyway)
        for (const tr of beforeBatch) recordTrackEdit(userId, tr, updates);
        return json({ success: true, updatedCount: safeIds.length });
      }

      // 9a. Copy & Paste Items: POST /api/items/paste
      if (path === '/api/items/paste' && method === 'POST') {
        const body = await req.json();
        const { targetNodeId, trackIds, nodeIds, operation = 'copy' } = body;
        if (!targetNodeId) {
          return errorJson('Missing targetNodeId');
        }
        if (isRecentlyPlayedNode(targetNodeId)) {
          return errorJson('Cannot paste items into Recently Played', 403);
        }
        const result = pasteItems({
          targetNodeId,
          trackIds: Array.isArray(trackIds) ? trackIds : [],
          nodeIds: Array.isArray(nodeIds) ? nodeIds : [],
          operation: operation === 'cut' ? 'cut' : 'copy',
        }, userId);
        return json({ success: true, ...result });
      }

      // 9b. Enrich Single Track ISRC: POST /api/tracks/:id/enrich-isrc
      const enrichSingleMatch = path.match(/^\/api\/tracks\/(\d+)\/enrich-isrc$/);
      if (enrichSingleMatch && method === 'POST') {
        const id = parseInt(enrichSingleMatch[1], 10);
        const tr = getTrackById(id, userId);
        if (!tr) return errorJson('Track not found', 404);
        if (isRecentlyPlayedNode(tr.node_id)) {
          return errorJson('Cannot modify tracks in Recently Played', 403);
        }

        const isrc = await lookupIsrc(tr.artist, tr.title);
        if (isrc && isrc !== '—') {
          updateTrack(id, { isrc }, userId);
          recordTrackUserEditedFields(id, ['isrc'], userId);
          return json({ success: true, id, isrc, updated: true });
        }
        return json({ success: true, id, isrc: tr.isrc || '—', updated: false });
      }

      // 9b-2. Fix All Metadata for Track: POST /api/tracks/:id/fix-metadata
      const fixMetaMatch = path.match(/^\/api\/tracks\/(\d+)\/fix-metadata$/);
      if (fixMetaMatch && method === 'POST') {
        const id = parseInt(fixMetaMatch[1], 10);
        const tr = getTrackById(id, userId);
        if (!tr) return errorJson('Track not found', 404);
        if (isRecentlyPlayedNode(tr.node_id)) {
          return errorJson('Cannot modify tracks in Recently Played', 403);
        }

        const meta = await lookupFullTrackMetadata(tr.artist, tr.title, tr.album);
        if (!meta) {
          return json({ success: false, error: 'No catalog metadata found', id });
        }

        const updates: any = {};
        if (meta.year && (!tr.year || tr.year === 0)) updates.year = meta.year;
        if (meta.album && (!tr.album || tr.album === '—' || tr.album === 'Unassigned')) updates.album = meta.album;
        if (meta.isrc && (!tr.isrc || tr.isrc === '—')) updates.isrc = meta.isrc;
        if (meta.bpm && (!tr.bpm || tr.bpm === 0)) updates.bpm = meta.bpm;
        if (meta.duration && (!tr.length || tr.length === 0)) updates.length = meta.duration;
        if (meta.barcode && (!tr.barcode || tr.barcode === '—')) updates.barcode = meta.barcode;
        if (meta.cover_url && (!tr.cover_url || tr.cover_url.trim() === '')) updates.cover_url = meta.cover_url;
        if (meta.format && (!tr.format || tr.format === '—')) updates.format = meta.format;
        if (meta.deezerId && (!tr.mbid || tr.mbid === '—')) updates.mbid = `deezer-${meta.deezerId}`;

        if (Object.keys(updates).length > 0) {
          updateTrack(id, updates, userId);
          recordTrackUserEditedFields(id, Object.keys(updates), userId);
        }

        const updatedTrack = getTrackById(id, userId);
        return json({
          success: true,
          id,
          updatedFields: Object.keys(updates),
          track: updatedTrack,
        });
      }

      // 9c. Batch Enrich Missing ISRCs: POST /api/tracks/enrich-isrc
      if (path === '/api/tracks/enrich-isrc' && method === 'POST') {
        const body = await req.json().catch(() => ({}));
        const trackIds: number[] | undefined = body.trackIds;

        const allTracks = getAllTracks(userId);
        const targets = trackIds && Array.isArray(trackIds)
          ? allTracks.filter(t => trackIds.includes(t.id) && (!t.isrc || t.isrc === '—'))
          : allTracks.filter(t => !t.isrc || t.isrc === '—');

        let updatedCount = 0;
        const results: { id: number; title: string; isrc: string }[] = [];

        // Concurrency-limited enrichment in chunks of 5
        const CHUNK_SIZE = 5;
        for (let i = 0; i < targets.length; i += CHUNK_SIZE) {
          const chunk = targets.slice(i, i + CHUNK_SIZE);
          await Promise.all(
            chunk.map(async tr => {
              try {
                const isrc = await lookupIsrc(tr.artist, tr.title);
                if (isrc && isrc !== '—') {
                  updateTrack(tr.id, { isrc }, userId);
                  updatedCount++;
                  results.push({ id: tr.id, title: tr.title, isrc });
                }
              } catch {}
            })
          );
        }

        return json({
          success: true,
          totalProcessed: targets.length,
          updatedCount,
          results,
          tree: fillTreeArt(getFullTree(userId)),
        });
      }

      // 10a. Progressive Streaming Music Search (SSE): GET /api/search/stream?q=...
      if (path === '/api/search/stream' && method === 'GET') {
        const query = (url.searchParams.get('q') || '').trim();
        const discogsEnabled = isDiscogsConfigured();

        if (!query) {
          return new Response('event: done\ndata: {}\n\n', {
            headers: {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache, no-transform',
              'Connection': 'keep-alive',
            },
          });
        }

        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          async start(controller) {
            let isAborted = false;
            req.signal.addEventListener('abort', () => {
              isAborted = true;
            });

            const sendEvent = (event: string, data: any) => {
              if (isAborted) return;
              try {
                controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
              } catch {}
            };

            const providerMode = getCatalogProviderMode();
            const localRes = providerMode !== 'online' ? searchCatalogLocal(query, 24) : { artists: [], albums: [], tracks: [], elapsedMs: 0 };

            if (providerMode === 'local') {
              const patchedLocal = applyHybridSearchOverrides({
                artists: localRes.artists,
                albums: localRes.albums.map((al: any) => applyReleaseDetailOverride(al)),
                tracks: localRes.tracks || [],
              });
              sendEvent('fast', {
                artists: patchedLocal.artists,
                albums: patchedLocal.albums,
                tracks: patchedLocal.tracks || [],
                counts: {
                  artists: patchedLocal.artists.length,
                  albums: patchedLocal.albums.length,
                  tracks: patchedLocal.tracks?.length || 0,
                  totalVersions: patchedLocal.albums.reduce((acc: number, a: any) => acc + (a.versions?.length || 0), 0),
                  deezerCount: 0,
                  discogsCount: 0,
                  localCount: localRes.artists.length + localRes.albums.length + localRes.tracks.length,
                },
                discogsLoading: false,
                discogsConfigured: false,
                providerMode,
                phase: 'local',
              });
              sendEvent('done', { done: true });
              try { controller.close(); } catch {}
              return;
            }

            if (
              providerMode === 'hybrid' &&
              (localRes.artists.length > 0 || localRes.albums.length > 0 || localRes.tracks.length > 0)
            ) {
              const patchedLocal = applyHybridSearchOverrides({
                artists: localRes.artists,
                albums: localRes.albums.map((al: any) => applyReleaseDetailOverride(al)),
                tracks: localRes.tracks || [],
              });
              sendEvent('fast', {
                artists: patchedLocal.artists,
                albums: patchedLocal.albums,
                tracks: patchedLocal.tracks || [],
                counts: {
                  artists: patchedLocal.artists.length,
                  albums: patchedLocal.albums.length,
                  tracks: patchedLocal.tracks?.length || 0,
                  totalVersions: patchedLocal.albums.reduce((acc: number, a: any) => acc + (a.versions?.length || 0), 0),
                  deezerCount: 0,
                  discogsCount: 0,
                  localCount: localRes.artists.length + localRes.albums.length + localRes.tracks.length,
                },
                discogsLoading: true,
                discogsConfigured: discogsEnabled,
                providerMode,
                phase: 'local',
              });
            }

            // Tier 1: Fast Phase (Deezer releases, artists, & tracks in ~50ms, grouped into canonical albums)
            let fastRes: any = null;
            try {
              fastRes = await executeFastSearch(query);
              if (providerMode === 'hybrid') {
                scheduleCatalogSearchHarvest(fastRes.artists, fastRes.albums, fastRes.tracks || [], 'deezer-harvest');
              }
              const mergedFast = providerMode === 'hybrid'
                ? mergeCatalogWithOnlineSearch(localRes, fastRes)
                : { artists: fastRes.artists, albums: fastRes.albums, tracks: fastRes.tracks || [] };
              const patchedFast = applyHybridSearchOverrides({
                artists: mergedFast.artists,
                albums: mergedFast.albums.map((al: any) => applyReleaseDetailOverride(al)),
                tracks: mergedFast.tracks || [],
              });
              sendEvent('fast', {
                artists: patchedFast.artists,
                albums: patchedFast.albums,
                tracks: patchedFast.tracks || [],
                counts: {
                  artists: patchedFast.artists.length,
                  albums: patchedFast.albums.length,
                  tracks: patchedFast.tracks?.length || 0,
                  totalVersions: patchedFast.albums.reduce((acc: number, a: any) => acc + (a.versions?.length || 0), 0),
                  deezerCount: fastRes.deezerCount,
                  discogsCount: 0,
                },
                discogsLoading: discogsEnabled,
                discogsConfigured: discogsEnabled,
                providerMode,
                phase: 'fast',
              });
            } catch (err: any) {
              console.warn('[Stream Search Fast Error]', err.message);
            }

            if (isAborted || !discogsEnabled) {
              sendEvent('done', { done: true });
              try { controller.close(); } catch {}
              return;
            }

            // Tier 2: Discogs & MusicBrainz Phase (merges pressings and variants into canonical album versions)
            try {
              const fullRes = await executeEnrichedSearch(
                query,
                fastRes?.rawDeezerList || [],
                fastRes?.artists || [],
                fastRes?.tracks || []
              );

              if (isAborted) return;

              if (providerMode === 'hybrid') {
                scheduleCatalogSearchHarvest(fullRes.artists, fullRes.albums, fullRes.tracks || [], 'hybrid-harvest');
              }
              const mergedFull = providerMode === 'hybrid'
                ? mergeCatalogWithOnlineSearch(localRes, fullRes)
                : fullRes;
              const patchedFull = applyHybridSearchOverrides(mergedFull);
              sendEvent('discogs', {
                artists: patchedFull.artists,
                albums: patchedFull.albums,
                tracks: patchedFull.tracks || [],
                counts: fullRes.counts,
                discogsLoading: false,
                discogsConfigured: true,
                providerMode,
                phase: 'discogs',
              });
            } catch (err: any) {
              console.warn('[Stream Search Discogs Error]', err.message);
            }

            sendEvent('done', { done: true });
            try { controller.close(); } catch {}
          },
        });

        return new Response(stream, {
          headers: {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'Connection': 'keep-alive',
          },
        });
      }

      // 10. Hybrid Music Search: GET /api/search/hybrid?q=...
      if (path === '/api/search/hybrid' && method === 'GET') {
        const query = (url.searchParams.get('q') || '').trim();
        const discogsEnabled = isDiscogsConfigured();
        const providerMode = getCatalogProviderMode();

        if (!query) {
          return json({ artists: [], albums: [], releases: [], discogsConfigured: discogsEnabled, providerMode });
        }

        const localRes = providerMode !== 'online' ? searchCatalogLocal(query, 24) : { artists: [], albums: [], tracks: [], elapsedMs: 0 };
        if (providerMode === 'local') {
          const result = applyHybridSearchOverrides(localRes);
          return json({
            artists: result.artists,
            albums: result.albums,
            releases: result.albums.map((a: any) => a.versions?.[0]).filter(Boolean),
            tracks: result.tracks || [],
            counts: {
              artists: result.artists.length,
              albums: result.albums.length,
              tracks: result.tracks?.length || 0,
            },
            discogsConfigured: false,
            providerMode,
          });
        }

        const rawResult = await executeHybridSearch(query);
        if (providerMode === 'hybrid') {
          scheduleCatalogSearchHarvest(rawResult.artists, rawResult.albums, rawResult.tracks || [], 'hybrid-harvest');
        }
        const merged = providerMode === 'hybrid'
          ? { ...rawResult, ...mergeCatalogWithOnlineSearch(localRes, rawResult) }
          : rawResult;
        const result = applyHybridSearchOverrides(merged);
        return json({
          artists: result.artists,
          albums: result.albums,
          releases: result.albums.map((a: any) => a.versions?.[0]).filter(Boolean),
          tracks: result.tracks || [],
          counts: result.counts,
          discogsConfigured: result.discogsConfigured,
          providerMode,
        });
      }

      // 11. Add Artist Container: POST /api/artists/import
      if (path === '/api/artists/import' && method === 'POST') {
        const body = await req.json();
        const { name, targetNodeId, thumb, cover_url } = body;
        if (!name) {
          return errorJson('Missing artist name');
        }

        const parentId = crateIdOf(targetNodeId);

        const artistOv = findArtistOverride(name.trim());
        const newArtistNode = createNode({
          parent_id: parentId,
          type: 'Artist',
          name: artistOv?.name || name.trim(),
          cover_url: artistOv?.picture || thumb || cover_url || '',
        }, userId);

        const updatedTree = fillTreeArt(applyTreeOverrides(getFullTree(userId)));
        return json({ success: true, destNodeId: newArtistNode.id, tree: updatedTree });
      }

      // 11c. Import Full Artist Discography: POST /api/artists/import-discography
      if (path === '/api/artists/import-discography' && method === 'POST') {
        const body = await req.json();
        const { artistNodeId, artistNodeIds, artistName } = body;

        let targetIds: string[] = [];
        if (Array.isArray(artistNodeIds) && artistNodeIds.length > 0) {
          targetIds = artistNodeIds;
        } else if (artistNodeId) {
          targetIds = [artistNodeId];
        }

        if (targetIds.length === 0) {
          return errorJson('Missing artist node id');
        }

        let totalAlbumsImported = 0;
        let totalTracksImported = 0;
        let artistsProcessed = 0;

        for (const nodeId of targetIds) {
          const artistNode = db.query('SELECT * FROM nodes WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(nodeId, userId) as any;
          if (!artistNode) continue;

          const targetName = (artistName && targetIds.length === 1 ? artistName : artistNode.name).trim();
          if (!targetName) continue;

          artistsProcessed++;

          // 1. Fetch artist albums from Deezer
          let albumsToImport: {
            title: string;
            cover: string;
            year: number;
            tracks: { title: string; duration: number; isrc: string; preview: string }[];
          }[] = [];

          try {
            const dzArtRes = await fetch(`https://api.deezer.com/search/artist?q=${encodeURIComponent(targetName)}&limit=1`, {
              headers: { 'User-Agent': 'FMSort/1.0.0' }
            });
            if (dzArtRes.ok) {
              const dzArtJson = await dzArtRes.json();
              const dzArtist = dzArtJson?.data?.[0];
              if (dzArtist && dzArtist.id) {
                // Update artist node cover if missing
                if (!artistNode.cover_url && (dzArtist.picture_xl || dzArtist.picture_medium || dzArtist.picture)) {
                  updateNode(artistNode.id, { cover_url: dzArtist.picture_xl || dzArtist.picture_medium || dzArtist.picture }, userId);
                }

                // Fetch artist albums (limit up to 100)
                const dzAlbumsRes = await fetch(`https://api.deezer.com/artist/${dzArtist.id}/albums?limit=100`, {
                  headers: { 'User-Agent': 'FMSort/1.0.0' }
                });
                if (dzAlbumsRes.ok) {
                  const dzAlbumsJson = await dzAlbumsRes.json();
                  const dzAlbums = Array.isArray(dzAlbumsJson?.data) ? dzAlbumsJson.data : [];

                  // Concurrently fetch tracklists in chunks of 5
                  const chunkSize = 5;
                  for (let i = 0; i < dzAlbums.length; i += chunkSize) {
                    const chunk = dzAlbums.slice(i, i + chunkSize);
                    const chunkResults = await Promise.all(
                      chunk.map(async (alb: any) => {
                        try {
                          const tRes = await fetch(`https://api.deezer.com/album/${alb.id}/tracks`, {
                            headers: { 'User-Agent': 'FMSort/1.0.0' }
                          });
                          if (!tRes.ok) return null;
                          const tJson = await tRes.json();
                          const tracks = Array.isArray(tJson?.data) ? tJson.data : [];
                          const year = alb.release_date ? parseInt(alb.release_date.slice(0, 4), 10) || 0 : 0;
                          return {
                            title: alb.title,
                            cover: alb.cover_big || alb.cover_medium || alb.cover || '',
                            year,
                            tracks: tracks.map((tr: any) => ({
                              title: tr.title,
                              duration: tr.duration || 0,
                              isrc: tr.isrc || '',
                              preview: tr.preview || '',
                            })),
                          };
                        } catch {
                          return null;
                        }
                      })
                    );
                    for (const r of chunkResults) {
                      if (r) albumsToImport.push(r);
                    }
                  }
                }
              }
            }
          } catch (err: any) {
            console.warn('[Import Discography] Deezer fetch error:', err?.message);
          }

          // 2. Discogs fallback if Deezer had 0 albums and Discogs is configured
          if (albumsToImport.length === 0 && isDiscogsConfigured()) {
            try {
              const dArtists = await searchDiscogsArtists(targetName);
              if (dArtists.length > 0) {
                const dArtist = dArtists[0];
                if (!artistNode.cover_url && dArtist.thumb) {
                  updateNode(artistNode.id, { cover_url: dArtist.thumb }, userId);
                }
                const dReleases = await getDiscogsArtistReleases(dArtist.id);
                for (const rel of dReleases) {
                  albumsToImport.push({
                    title: rel.title,
                    cover: rel.thumb || rel.cover_image || '',
                    year: rel.year || 0,
                    tracks: [],
                  });
                }
              }
            } catch (err: any) {
              console.warn('[Import Discography] Discogs fallback error:', err?.message);
            }
          }

          // 3. Database operations: apply curator overrides on first pull & populate tracks
          const artistOv = findArtistOverride(targetName);
          if (artistOv?.picture && !artistNode.cover_url) {
            updateNode(artistNode.id, { cover_url: artistOv.picture }, userId);
          }
          const effectiveArtistName = artistOv?.name || targetName;

          db.transaction(() => {
            for (const alb of albumsToImport) {
              if (!alb.title) continue;
              const albOv = findAlbumOverride(effectiveArtistName, alb.title);
              const effectiveAlbumTitle = albOv?.title || alb.title;
              const effectiveAlbumCover = albOv?.cover_url || alb.cover || '';
              const effectiveAlbumYear = albOv?.year ?? alb.year ?? 0;
              const effectiveAlbumFormat = albOv?.format || 'Digital Track';

              // Check if Album node already exists with same title under this artist
              let albumNode = db.query(
                'SELECT * FROM nodes WHERE parent_id = ? AND user_id = ? AND type = "Album" AND LOWER(name) = LOWER(?) AND deleted_at IS NULL'
              ).get(artistNode.id, userId, effectiveAlbumTitle) as any;

              if (!albumNode) {
                albumNode = createNode({
                  parent_id: artistNode.id,
                  type: 'Album',
                  name: effectiveAlbumTitle,
                  cover_url: effectiveAlbumCover,
                }, userId);
                totalAlbumsImported++;
              }

              for (let tIdx = 0; tIdx < alb.tracks.length; tIdx++) {
                const rawTr = alb.tracks[tIdx];
                const tr = applyTrackObjectOverride(
                  {
                    title: rawTr.title,
                    artist: effectiveArtistName,
                    album: effectiveAlbumTitle,
                    year: effectiveAlbumYear,
                    format: effectiveAlbumFormat,
                    catalog_no: albOv?.catalog_no || '—',
                    barcode: albOv?.barcode || '—',
                    mbid: '',
                    isrc: rawTr.isrc || '',
                    length: rawTr.duration || 0,
                    bpm: 0,
                    key: '',
                    cover_url: effectiveAlbumCover,
                  },
                  effectiveArtistName,
                  effectiveAlbumTitle
                );
                const existingTrack = db.query(
                  'SELECT id FROM tracks WHERE node_id = ? AND user_id = ? AND LOWER(title) = LOWER(?) AND deleted_at IS NULL'
                ).get(albumNode.id, userId, tr.title);

                if (!existingTrack) {
                  createTrack({
                    node_id: albumNode.id,
                    t: tr.title,
                    a: tr.artist,
                    al: tr.album,
                    y: tr.year || 0,
                    f: tr.format || 'Digital Track',
                    c: tr.catalog_no || '—',
                    bc: tr.barcode || '—',
                    mb: tr.mbid || '',
                    isrc: tr.isrc || '',
                    len: tr.length || 0,
                    bpm: tr.bpm || 0,
                    key: tr.key || '',
                    sort_order: tIdx + 1,
                    cover_url: tr.cover_url || effectiveAlbumCover,
                  }, userId);
                  totalTracksImported++;
                }
              }
            }
          })();
        }

        const updatedTree = fillTreeArt(applyTreeOverrides(getFullTree(userId)));
        return json({
          success: true,
          importedAlbums: totalAlbumsImported,
          importedTracks: totalTracksImported,
          artistsProcessed,
          tree: updatedTree,
        });
      }

      // 11b. Import single track: POST /api/tracks/import-single
      if (path === '/api/tracks/import-single' && method === 'POST') {
        const body = await req.json();
        const {
          trackId,
          title,
          artist,
          album,
          duration = 0,
          coverUrl = '',
          isrc = '',
          targetNodeId,
          createAlbumContainer = true,
        } = body;

        if (!title) {
          return errorJson('Missing track title');
        }

        // A track always goes into a crate, never the library root (with or without an album container)
        const parentId = crateIdOf(targetNodeId);
        if (!parentId) return errorJson(TRACK_NEEDS_CRATE);

        let destNodeId: string = parentId;

        const patchedTrack = applyTrackObjectOverride({
          title,
          artist: artist || 'Unknown Artist',
          album: album || 'Singles & Releases',
          year: 0,
          format: 'Digital Track',
          catalog_no: '—',
          barcode: '—',
          mbid: trackId ? `deezer-${trackId}` : '',
          isrc: isrc || '—',
          length: duration || 0,
          bpm: 0,
          key: '',
          cover_url: coverUrl || '',
        });
        const albOv = findAlbumOverride(patchedTrack.artist, patchedTrack.album);

        if (createAlbumContainer) {
          const albumName = albOv?.title || patchedTrack.album || 'Singles & Releases';
          const existingAlbum = db.query('SELECT id FROM nodes WHERE parent_id = ? AND user_id = ? AND type = "Album" AND LOWER(name) = LOWER(?) AND deleted_at IS NULL').get(parentId, userId, albumName) as any;

          if (existingAlbum) {
            destNodeId = existingAlbum.id;
          } else {
            const newAlbum = createNode({
              parent_id: parentId,
              type: 'Album',
              name: albumName,
              cover_url: albOv?.cover_url || patchedTrack.cover_url || coverUrl || '',
            }, userId);
            destNodeId = newAlbum.id;
          }
        }

        const newTrack = createTrack({
          node_id: destNodeId,
          t: patchedTrack.title,
          a: patchedTrack.artist,
          al: patchedTrack.album,
          y: patchedTrack.year || 0,
          f: patchedTrack.format || 'Digital Track',
          c: patchedTrack.catalog_no || '—',
          bc: patchedTrack.barcode || '—',
          mb: patchedTrack.mbid || '',
          isrc: patchedTrack.isrc || '—',
          len: patchedTrack.length || 0,
          bpm: patchedTrack.bpm || 0,
          key: patchedTrack.key || '',
          cover_url: patchedTrack.cover_url || coverUrl || '',
        }, userId);

        return json({
          success: true,
          track: newTrack,
          destNodeId,
          tree: fillTreeArt(applyTreeOverrides(getFullTree(userId))),
        });
      }

      // 10a'. Linked Spotify / Apple Music accounts and the shared track matches (server/playbackRoutes.ts)
      const playbackHandled = await handlePlaybackRoute({ req, url, path, method, user: requestUser });
      if (playbackHandled) {
        return new Response(JSON.stringify(playbackHandled.body), {
          status: playbackHandled.status ?? 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...buildCorsHeaders(req) },
        });
      }
      // 10a. Playback providers beyond Deezer (server/playbackProviders.ts), set in the curator panel
      if (path === '/api/playback/providers' && method === 'GET') {
        return json(playbackPublicView());
      }
      // The MusicKit developer token (short-lived, signed here; the key never leaves the server)
      if (path === '/api/playback/apple/token' && method === 'GET') {
        const token = appleDeveloperToken();
        if (!token) return errorJson('Apple Music is not set up', 404);
        return new Response(JSON.stringify(token), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
      }

      // 10b. Discover Search: GET /api/discover/search?q=...
      if (path === '/api/discover/search' && method === 'GET') {
        const query = (url.searchParams.get('q') || '').trim();
        const providerMode = getCatalogProviderMode();
        if (!query) {
          return json({ artists: [], albums: [], tracks: [], providerMode });
        }
        const localRes = providerMode !== 'online' ? searchCatalogLocal(query, 24) : { artists: [], albums: [], tracks: [], elapsedMs: 0 };
        if (providerMode === 'local') {
          return json({ ...applyDiscoverSearchOverrides(localRes), providerMode });
        }
        try {
          const [artists, albums, tracks] = await Promise.all([
            searchDeezerArtists(query).catch(err => {
              console.warn('[Discover searchDeezerArtists error]', err);
              return [];
            }),
            searchDeezerReleases(query).catch(err => {
              console.warn('[Discover searchDeezerReleases error]', err);
              return [];
            }),
            searchDeezerTracks(query).catch(err => {
              console.warn('[Discover searchDeezerTracks error]', err);
              return [];
            }),
          ]);
          if (providerMode === 'hybrid') {
            scheduleCatalogSearchHarvest(artists, albums, tracks, 'discover-harvest');
          }
          const combined = providerMode === 'hybrid'
            ? mergeCatalogWithOnlineSearch(localRes, { artists, albums, tracks })
            : { artists, albums, tracks };
          return json({ ...applyDiscoverSearchOverrides(combined), providerMode });
        } catch (err: any) {
          console.warn('[Discover search error]', err);
          if (providerMode === 'hybrid' && (localRes.artists.length || localRes.albums.length || localRes.tracks.length)) {
            return json({ ...applyDiscoverSearchOverrides(localRes), providerMode });
          }
          return json({ artists: [], albums: [], tracks: [], providerMode });
        }
      }

      // 10c. Discover Artist Details: GET /api/discover/artist/:id (supports numeric Deezer IDs & local/MB string IDs)
      const discoverArtistMatch = path.match(/^\/api\/discover\/artist\/([^/]+)$/);
      if (discoverArtistMatch?.[1] && method === 'GET') {
        const rawId = decodeURIComponent(discoverArtistMatch[1]);
        const providerMode = getCatalogProviderMode();
        const localDetails = providerMode !== 'online' ? getCatalogDiscoverArtistDetails(rawId) : null;

        if (providerMode === 'local') {
          if (!localDetails) return errorJson(`Artist "${rawId}" not found in local catalog`, 404);
          healOnView('artist', localDetails);
          const out = applyDiscoverArtistOverride(localDetails);
          // ?tracks=1: every release's tracklist in the same response (server/discoverTracklists.ts)
          return json(url.searchParams.get('tracks') === '1' ? attachDiscoverTracklists(out) : out);
        }

        try {
          let onlineDetails: any = null;
          if (/^\d+$/.test(rawId)) {
            onlineDetails = await getDeezerArtistDetails(rawId).catch(() => null);
          } else if (localDetails?.name) {
            const found = await searchDeezerArtists(localDetails.name).catch(() => []);
            const exact = found.find(a => a.name.toLowerCase() === localDetails.name.toLowerCase()) || found[0];
            if (exact?.id) {
              onlineDetails = await getDeezerArtistDetails(exact.id).catch(() => null);
            }
          }

          if (onlineDetails?.name && providerMode === 'hybrid') {
            setTimeout(() => {
              try {
                upsertCatalogArtist({
                  name: onlineDetails.name,
                  picture: onlineDetails.picture,
                  albumCount: onlineDetails.nb_album,
                  fanCount: onlineDetails.nb_fan,
                  deezerId: typeof onlineDetails.id === 'number' ? onlineDetails.id : undefined,
                  source: 'online-harvest',
                });
                scheduleCatalogSearchHarvest([], onlineDetails.albums || [], onlineDetails.topTracks || [], 'discover-artist-harvest');
              } catch {}
            }, 0);
          }

          const merged = providerMode === 'hybrid'
            ? mergeDiscoverArtistData(onlineDetails, localDetails)
            : onlineDetails;
          if (!merged) return errorJson('Artist details not found', 404);
          return json(applyDiscoverArtistOverride(merged));
        } catch (err: any) {
          if (localDetails) return json(applyDiscoverArtistOverride(localDetails));
          return errorJson(err?.message || 'Failed to fetch artist details', 500);
        }
      }

      // 11. Deezer Search: GET /api/deezer/search?q=...
      if (path === '/api/deezer/search' && method === 'GET') {
        const query = url.searchParams.get('q') || '';
        const results = await searchDeezerReleases(query);
        return json(applySearchReleasesOverrides(results));
      }

      // 12. Album Details: GET /api/deezer/album/:id (supports numeric Deezer IDs & local/MB catalog keys)
      const deezerAlbumMatch = path.match(/^\/api\/deezer\/album\/([^/]+)$/);
      if (deezerAlbumMatch?.[1] && method === 'GET') {
        const rawId = decodeURIComponent(deezerAlbumMatch[1]);
        const providerMode = getCatalogProviderMode();
        const localAlbum = providerMode !== 'online' ? getCatalogAlbumDetails(rawId) : null;

        if (providerMode === 'local' || !/^\d+$/.test(rawId)) {
          if (!localAlbum) return errorJson('Album not found in local catalog', 404);
          healOnView('album', localAlbum);
          return json(applyReleaseDetailOverride(localAlbum));
        }

        const numericId = parseInt(rawId, 10);
        const details = await getDeezerReleaseDetails(numericId).catch(() => null);
        const resolved = details || localAlbum;
        return json(resolved ? applyReleaseDetailOverride(resolved) : resolved);
      }

      // 12b. Artist Suggested Projects: GET /api/artists/suggestions?name=...
      if (path === '/api/artists/suggestions' && method === 'GET') {
        const name = (url.searchParams.get('name') || '').trim();
        if (!name) return json({ artist: '', projects: [] });
        if (getCatalogProviderMode() === 'local') {
          // From Yama's catalogue; a discography it lacks is healed (releases kind), never fetched to render
          const details: any = getCatalogDiscoverArtistDetails(name);
          if (details) healOnView('artist', details);
          const local = (details?.albums || []).map((a: any) => ({
            id: a.id,
            source: 'deezer' as const,
            title: a.title,
            artist: details.name,
            year: a.year || 0,
            release_date: a.release_date,
            record_type: a.record_type || 'album',
            cover_url: a.cover_url || a.thumb || '',
            thumb: a.thumb || a.cover_url || '',
            track_count: a.track_count || undefined,
          }));
          return json({ artist: details?.name || name, projects: applySuggestedProjectsOverrides(name, local) });
        }
        const projects = await getArtistSuggestedProjects(name);
        return json({ artist: name, projects: applySuggestedProjectsOverrides(name, projects) });
      }

      // 12c. Artist Profile & Information: GET /api/artists/profile?name=...
      if (path === '/api/artists/profile' && method === 'GET') {
        const name = (url.searchParams.get('name') || '').trim();
        if (!name) return json({ name: '', genres: [], socials: [] });
        const providerMode = getCatalogProviderMode();
        const cachedProfile = providerMode !== 'online' ? getCatalogArtistProfile(name) : null;

        if (providerMode === 'local') {
          const localProfile = cachedProfile || {
            name,
            genres: [],
            socials: [],
            source: 'local-catalog',
          };
          return json(applyArtistProfileOverride(localProfile));
        }

        if (
          providerMode === 'hybrid' &&
          cachedProfile &&
          (cachedProfile.bio || cachedProfile.origin || (cachedProfile.genres?.length || 0) > 0 || (cachedProfile.members?.length || 0) > 0)
        ) {
          return json(applyArtistProfileOverride(cachedProfile));
        }

        const onlineProfile = await getArtistProfile(name);
        const mergedProfile = cachedProfile
          ? {
              ...cachedProfile,
              ...onlineProfile,
              bio: onlineProfile.bio || cachedProfile.bio,
              picture: onlineProfile.picture || cachedProfile.picture,
              backdropUrl: onlineProfile.backdropUrl || cachedProfile.backdropUrl,
              origin: onlineProfile.origin || cachedProfile.origin,
              genres: onlineProfile.genres?.length ? onlineProfile.genres : cachedProfile.genres || [],
              albumCount: onlineProfile.albumCount || cachedProfile.albumCount,
              socials: onlineProfile.socials?.length ? onlineProfile.socials : cachedProfile.socials || [],
            }
          : onlineProfile;

        if (providerMode === 'hybrid' && mergedProfile?.name) {
          setTimeout(() => {
            try {
              harvestArtistProfileIntoCatalog(mergedProfile, 'online-harvest');
            } catch (err: any) {
              console.warn('[Catalog Profile Harvest Error]', err?.message);
            }
          }, 0);
        }
        return json(applyArtistProfileOverride(mergedProfile));
      }

      // 12d. Deezer Subscriber ARL Link: POST /api/deezer/link-arl
      // Signed in, a valid ARL is saved to the account (and Recently Played appears); signed out
      // it is only checked, and the browser keeps it.
      if (path === '/api/deezer/link-arl' && method === 'POST') {
        const body = await req.json().catch(() => ({}));
        const arl = String(body?.arl || '').trim();
        const result = await validateDeezerArl(arl);
        if (result.ok && requestUser?.authenticated) {
          const linkedAt = new Date().toISOString();
          setUserSetting(userId, DEEZER_SESSION_KEY, JSON.stringify({ arl, user: result.user, linkedAt }));
          ensureRecentlyPlayedNode(userId);
          return json({ ...result, saved: true, linkedAt });
        }
        return json(result.ok ? result : { ...result, expired: isDeezerArlExpired(arl) });
      }

      // The account's linked Deezer session, so every device signed in to it can play and sync.
      if (path === '/api/deezer/session' && method === 'GET') {
        const stored = requestUser?.authenticated ? readStoredDeezerSession(userId) : null;
        if (!stored) return json({ isLinked: false });
        const live = await getDeezerUserSession(stored.arl);
        const expired = !live && isDeezerArlExpired(stored.arl);
        return json({
          isLinked: true,
          arl: stored.arl,
          user: live?.user || stored.user,
          linkedAt: stored.linkedAt,
          expired,
        });
      }

      if (path === '/api/deezer/session' && method === 'DELETE') {
        deleteUserSetting(userId, DEEZER_SESSION_KEY);
        return json({ success: true });
      }

      // 12dd. Deezer Sync Recently Played: POST /api/deezer/sync-recently-played
      if (path === '/api/deezer/sync-recently-played' && method === 'POST') {
        const body = await req.json().catch(() => ({}));
        let arl = body?.arl || url.searchParams.get('arl') || req.headers.get('x-deezer-arl') || '';
        if (!arl) arl = readStoredDeezerSession(userId)?.arl || '';

        if (!arl) {
          return errorJson('Missing Deezer subscriber ARL cookie', 400);
        }

        try {
          // 1. Ensure system Recently Played folder exists in root library FIRST
          const rpNodeId = ensureRecentlyPlayedNode(userId);

          // 2. Fetch Deezer's current history window (newest first)
          let tracks: DeezerRecentlyPlayedTrack[] = [];
          const forceSync = Boolean(body?.force || url.searchParams.get('force') === 'true');
          try {
            tracks = await fetchDeezerRecentlyPlayed(arl, forceSync);
          } catch (fetchErr: any) {
            console.warn('[Sync Recently Played fetch error]', fetchErr?.message);
            const expired = isDeezerArlExpired(arl);
            return json({
              success: false,
              count: 0,
              code: expired ? 'ARL_EXPIRED' : undefined,
              error: expired
                ? 'Your Deezer ARL has expired. Relink Deezer to keep syncing.'
                : fetchErr?.message || 'Failed to fetch recently played tracks from Deezer',
            }, 400);
          }

          // 3. Append-only merge: prepend plays that are new since the last sync. Existing rows are
          //    never deleted or replaced, and replays of the same track are kept as separate rows.
          const existingRows = db.query(
            'SELECT id, mbid, played_at, sort_order FROM tracks WHERE node_id = ? AND user_id = ? ORDER BY sort_order ASC, id ASC'
          ).all(rpNodeId, userId) as { id: number; mbid: string; played_at: number | null; sort_order: number }[];

          const fetchedPlays = tracks.map(t => ({ ...t, key: `deezer-${t.deezerId}` }));
          const plan = planRecentlyPlayedMerge(
            fetchedPlays,
            existingRows.map(r => ({ key: r.mbid, playedAt: r.played_at })),
          );

          if (plan.toInsert.length > 0 || plan.dropLegacyIndexes.length > 0) {
            db.transaction(() => {
              for (const idx of plan.dropLegacyIndexes) {
                const row = existingRows[idx];
                if (row) db.prepare('DELETE FROM tracks WHERE id = ? AND user_id = ?').run(row.id, userId);
              }
              const keptRows = existingRows.filter((_, i) => !plan.dropLegacyIndexes.includes(i));
              const minSort = keptRows.length > 0 ? keptRows[0]!.sort_order : 0;
              const insertCount = plan.toInsert.length;
              plan.toInsert.forEach((t, i) => {
                const created = createTrack({
                  node_id: rpNodeId,
                  t: t.title,
                  a: t.artist,
                  al: t.album,
                  y: t.year || 0,
                  f: 'Digital Track',
                  c: '—',
                  bc: '—',
                  mb: t.key,
                  isrc: t.isrc || '—',
                  len: t.length || 0,
                  bpm: 0,
                  key: '',
                  // Newest play gets the lowest sort_order so the crate reads newest → oldest
                  sort_order: minSort - insertCount + i,
                  cover_url: t.coverUrl || '',
                }, userId);
                db.prepare('UPDATE tracks SET played_at = ? WHERE id = ? AND user_id = ?').run(t.playedAt ?? 0, created.id, userId);
              });
            })();

            if (tracks[0]?.coverUrl) {
              updateNode(rpNodeId, { cover_url: tracks[0].coverUrl }, userId);
            }
          }

          const totalRow = db.query('SELECT COUNT(*) AS n FROM tracks WHERE node_id = ? AND user_id = ?').get(rpNodeId, userId) as { n: number };
          const added = plan.toInsert.length - plan.dropLegacyIndexes.length;
          console.log(`[Sync Recently Played] fetched ${tracks.length}, inserted ${plan.toInsert.length}, replaced ${plan.dropLegacyIndexes.length} legacy rows, total ${totalRow.n}`);

          return json({
            success: true,
            count: Math.max(0, added),
            total: totalRow.n,
            message: tracks.length === 0
              ? 'No recently played tracks found on Deezer account'
              : added <= 0
                ? 'Recently played is up to date (no new plays)'
                : undefined,
            nodeId: rpNodeId,
            tree: fillTreeArt(getFullTree(userId)),
          });
        } catch (err: any) {
          console.warn('[Sync Recently Played error]', err?.message);
          return errorJson(err?.message || 'Failed to sync Deezer recently played tracks', 500);
        }
      }

      // 12e. Deezer Track Resolve: GET /api/deezer/resolve?title=...&artist=...&isrc=...&trackId=...
      if (path === '/api/deezer/resolve' && method === 'GET') {
        const title = url.searchParams.get('title') || '';
        const artist = url.searchParams.get('artist') || '';
        const isrc = url.searchParams.get('isrc') || '';
        const trackDbId = url.searchParams.get('trackId') || '';
        const trackId = await resolveDeezerTrackId(title, artist, isrc);

        // Persist resolved Deezer track ID to database track record if trackDbId was provided
        if (trackId && trackDbId) {
          try {
            updateTrack(Number(trackDbId), { mbid: `deezer-${trackId}` }, userId);
          } catch (dbErr: any) {
            console.warn(`[Resolve DB persist error]`, dbErr?.message);
          }
        }

        return json({ trackId });
      }

      // 12ee. Share Direct Links Resolution: GET /api/share/resolve?type=...&title=...&artist=...&album=...&isrc=...&mb=...
      if (path === '/api/share/resolve' && method === 'GET') {
        const type = (url.searchParams.get('type') || 'track') as 'track' | 'album' | 'artist';
        const title = url.searchParams.get('title') || '';
        const artist = url.searchParams.get('artist') || '';
        const album = url.searchParams.get('album') || '';
        const isrc = url.searchParams.get('isrc') || '';
        const mb = url.searchParams.get('mb') || '';

        if (!title.trim()) {
          return json({ success: false, error: 'Missing title' }, 400);
        }

        const links = await resolveShareLinks({
          type,
          title,
          artist,
          album,
          isrc,
          mb,
        });

        return json({ success: true, links });
      }

      // 12f. Deezer Decrypted Audio Stream: GET /api/deezer/stream/:id (or /api/deezer/stream/resolve)
      const deezerStreamMatch = path.match(/^\/api\/deezer\/stream\/(resolve|\d+|deezer-\d+)$/);
      if (deezerStreamMatch && (method === 'GET' || method === 'HEAD')) {
        let rawId = deezerStreamMatch[1];
        let arl = url.searchParams.get('arl') || req.headers.get('x-deezer-arl') || '';
        if (!arl) {
          const authHeader = req.headers.get('authorization') || '';
          if (authHeader.startsWith('Bearer ')) arl = authHeader.replace('Bearer ', '').trim();
        }

        if (rawId === 'resolve') {
          const title = url.searchParams.get('title') || '';
          const artist = url.searchParams.get('artist') || '';
          const isrc = url.searchParams.get('isrc') || '';
          const resolved = await resolveDeezerTrackId(title, artist, isrc);
          if (!resolved) {
            return errorJson('Could not resolve track on Deezer', 404);
          }
          rawId = String(resolved);
        }

        const range = req.headers.get('range');
        const isNonZeroRange = range && !range.startsWith('bytes=0-');
        console.log(`[Stream Req] rawId=${rawId}, hasArl=${Boolean(arl)}, range=${range || 'none'}`);

        try {
          const trackId = rawId.replace(/^deezer-/, '');
          const t0 = Date.now();
          const audioResult = await getDecryptedTrackStream(trackId, arl, { preferBuffer: Boolean(isNonZeroRange) });
          const total = audioResult.total || (audioResult.buffer ? audioResult.buffer.length : 0);
          const mime = audioResult.mime;
          console.log(`[Stream Ready] ID #${trackId} in ${Date.now() - t0}ms, mode: ${audioResult.stream ? 'LIVE_STREAM' : 'BUFFER'}, size: ${total} bytes, mime: ${mime}`);

          if (method === 'HEAD') {
            return new Response(null, {
              status: 200,
              headers: {
                'Accept-Ranges': 'bytes',
                'Content-Length': String(total),
                'Content-Type': mime,
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
              },
            });
          }

          // Case A: Full in-memory Buffer available (instant seeking support)
          if (audioResult.buffer) {
            const buffer = audioResult.buffer;
            if (range) {
              const parts = range.replace(/bytes=/, '').split('-');
              const start = parseInt(parts[0], 10);
              const end = parts[1] ? parseInt(parts[1], 10) : total - 1;
              if (start >= total || end >= total) {
                return new Response(null, {
                  status: 416,
                  headers: {
                    'Content-Range': `bytes */${total}`,
                    'Access-Control-Allow-Origin': '*',
                    'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
                  },
                });
              }
              const chunk = buffer.subarray(start, end + 1);
              return new Response(chunk, {
                status: 206,
                headers: {
                  'Content-Range': `bytes ${start}-${end}/${total}`,
                  'Accept-Ranges': 'bytes',
                  'Content-Length': String(chunk.length),
                  'Content-Type': mime,
                  'Access-Control-Allow-Origin': '*',
                  'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
                },
              });
            }

            return new Response(buffer, {
              status: 200,
              headers: {
                'Accept-Ranges': 'bytes',
                'Content-Length': String(total),
                'Content-Type': mime,
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
              },
            });
          }

          // Case B: Ultra-fast live stream (sub-second cold start)
          if (audioResult.stream) {
            if (range && range.startsWith('bytes=0-')) {
              return new Response(audioResult.stream, {
                status: 206,
                headers: {
                  'Content-Range': `bytes 0-${total - 1}/${total}`,
                  'Accept-Ranges': 'bytes',
                  'Content-Length': String(total),
                  'Content-Type': mime,
                  'Access-Control-Allow-Origin': '*',
                  'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
                },
              });
            }

            return new Response(audioResult.stream, {
              status: 200,
              headers: {
                'Accept-Ranges': 'bytes',
                'Content-Length': String(total),
                'Content-Type': mime,
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
              },
            });
          }

          return errorJson('Failed to obtain audio stream', 500);
        } catch (err: any) {
          console.warn('[Deezer audio stream error]', err?.message);
          return errorJson(err?.message || 'Failed to stream audio', 500);
        }
      }

      // 12g. Deezer Track Pre-warm: GET /api/deezer/prewarm/:id
      const deezerPrewarmMatch = path.match(/^\/api\/deezer\/prewarm\/(resolve|\d+|deezer-\d+)$/);
      if (deezerPrewarmMatch && method === 'GET') {
        let rawId = deezerPrewarmMatch[1];
        let arl = url.searchParams.get('arl') || req.headers.get('x-deezer-arl') || '';
        if (!arl) {
          const authHeader = req.headers.get('authorization') || '';
          if (authHeader.startsWith('Bearer ')) arl = authHeader.replace('Bearer ', '').trim();
        }
        const trackId = rawId.replace(/^deezer-/, '');
        // Buffer track in background non-blocking
        getDecryptedTrackStream(trackId, arl, { background: true }).catch(err => {
          console.warn(`[Deezer Pre-warm ID #${trackId} error]`, err?.message);
        });
        return json({ success: true, prewarming: trackId });
      }

      // 13. Unified Universal Import: POST /api/releases/import
      if (path === '/api/releases/import' && method === 'POST') {
        const body = await req.json();
        const { source, releaseId, targetNodeId, createAlbumContainer = true, coverUrl } = body;

        if (!source || !releaseId) {
          return errorJson('Missing source or releaseId');
        }

        const parentId = crateIdOf(targetNodeId);
        // An album may sit at the root; its loose tracks may not
        if (!parentId && !createAlbumContainer) return errorJson(TRACK_NEEDS_CRATE);

        let releaseTitle = 'Untitled Album';
        let releaseCover = coverUrl || '';
        let tracksToInsert: any[] = [];

        if (source === 'discogs') {
          const rel = applyReleaseDetailOverride(await getDiscogsReleaseDetails(releaseId));
          releaseTitle = rel.title;
          if (rel.cover_url) releaseCover = rel.cover_url;
          tracksToInsert = rel.tracks.map((t, idx) => ({
            ...t,
            cover_url: t.cover_url || releaseCover,
            sort_order: idx + 1,
          }));
        } else if (source === 'deezer') {
          // Yama's catalogue first (what the Discover page showed, at once); Deezer only for a release it lacks
          const local: any = getCatalogAlbumDetails(String(releaseId));
          const fromCatalog = local?.tracks?.length
            ? {
                ...local,
                tracks: local.tracks.map((t: any) => ({
                  ...t,
                  format: t.format || local.format,
                  catalog_no: t.catalog_no || local.catalog_no,
                  barcode: t.barcode || local.barcode,
                  bpm: t.bpm || 0,
                  key: t.key || '',
                })),
              }
            : null;
          const rel = applyReleaseDetailOverride(fromCatalog || (await getDeezerReleaseDetails(releaseId)));
          releaseTitle = rel.title;
          if (rel.cover_url) releaseCover = rel.cover_url;
          tracksToInsert = rel.tracks.map((t, idx) => ({
            ...t,
            cover_url: t.cover_url || releaseCover,
            sort_order: idx + 1,
          }));
        } else if (source === 'musicbrainz') {
          const rel = applyReleaseDetailOverride(await getMusicBrainzReleaseDetails(releaseId));
          releaseTitle = rel.title;
          if (rel.cover_url) releaseCover = rel.cover_url;
          tracksToInsert = rel.tracks.map((t, idx) => ({
            ...t,
            cover_url: t.cover_url || releaseCover,
            sort_order: idx + 1,
          }));
        } else {
          return errorJson(`Unknown source: ${source}`);
        }

        // Enrich missing ISRCs via Deezer fallback
        await Promise.all(
          tracksToInsert.map(async tr => {
            if (!tr.isrc || tr.isrc === '—') {
              try {
                const found = await lookupIsrc(tr.artist, tr.title);
                if (found && found !== '—') tr.isrc = found;
              } catch {}
            }
          })
        );

        let destNodeId = parentId || '';
        if (createAlbumContainer) {
          const newAlbumNode = createNode({
            parent_id: parentId,
            type: 'Album',
            name: releaseTitle,
            cover_url: releaseCover,
          }, userId);
          destNodeId = newAlbumNode.id;
        }

        for (const tr of tracksToInsert) {
          createTrack({
            node_id: destNodeId,
            t: tr.title,
            a: tr.artist,
            al: tr.album,
            y: tr.year,
            f: tr.format,
            c: tr.catalog_no,
            bc: tr.barcode,
            mb: tr.mbid,
            isrc: tr.isrc,
            len: tr.length,
            bpm: tr.bpm,
            key: tr.key,
            sort_order: tr.sort_order,
            cover_url: tr.cover_url || releaseCover,
          }, userId);
        }

        const updatedTree = fillTreeArt(applyTreeOverrides(getFullTree(userId)));
        return json({ success: true, destNodeId, tree: updatedTree });
      }

      // 14. Discogs Status: GET /api/discogs/status
      if (path === '/api/discogs/status' && method === 'GET') {
        const configured = isDiscogsConfigured();
        return json({ hasToken: configured });
      }

      // 11. Save Discogs Token: POST /api/discogs/token
      if (path === '/api/discogs/token' && method === 'POST') {
        const body = await req.json();
        const token = (body.token || '').trim();
        if (!token) {
          return errorJson('Token cannot be empty');
        }
        setUserSetting(userId, 'discogs_token', token);
        return json({ success: true, hasToken: true });
      }

      // 12. Discogs Search: GET /api/discogs/search?q=...
      if (path === '/api/discogs/search' && method === 'GET') {
        const query = url.searchParams.get('q') || '';
        try {
          const results = await searchDiscogsReleases(query);
          return json(applySearchReleasesOverrides(results));
        } catch (err: any) {
          if (err.message && err.message.startsWith('NO_TOKEN:')) {
            return errorJson(err.message, 401);
          }
          throw err;
        }
      }

      // Smart healing (server/heal/): what a page shows as missing starts a job; anyone's view counts
      if (path === '/api/heal' && method === 'GET') {
        try {
          countAttempt(`heal|${clientIp(req, server.requestIP(req)?.address)}`, 900);
        } catch {
          return json({ results: [] }, 429);
        }
        let items: unknown = [];
        try {
          items = JSON.parse((url.searchParams.get('items') || '[]').slice(0, 12000));
        } catch {}
        return json({ results: requestHeal((Array.isArray(items) ? items : []).slice(0, 32), 'render') });
      }
      // "Report a problem": accounts only (signed out, POSTs are refused before this)
      if (path === '/api/heal/report' && method === 'POST') {
        if (!requestUser?.authenticated) return errorJson('Sign in to report a problem', 401);
        try {
          const body = await req.json().catch(() => ({}));
          return json(createReport(requestUser.userId, body));
        } catch (err) {
          if (err instanceof ReportError) return errorJson(err.message, err.status);
          throw err;
        }
      }
      if (path === '/api/heal/reports' && method === 'GET') {
        if (!requestUser?.authenticated) return errorJson('Sign in to see your reports', 401);
        return json({ reports: listReports(requestUser.userId) });
      }
      // What healing is doing: administrators only
      if ((path === '/api/heal/status' || path === '/api/heal/log') && method === 'GET') {
        if (!canManageAccounts(requestUser)) return errorJson('Not allowed', 403);
        if (path === '/api/heal/status') return json({ config: healConfig(), limits: healUsage(), ...healStats() });
        const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 50));
        const rows = db.query('SELECT * FROM heal_log ORDER BY id DESC LIMIT ?').all(limit);
        return json({ log: rows });
      }

      // Artwork (the art healer's old route, kept for pages loaded before smart healing): same jobs
      if (path === '/api/art' && method === 'GET') {
        try {
          countAttempt(`art|${clientIp(req, server.requestIP(req)?.address)}`, 600);
        } catch {
          return json({ results: [] }, 429);
        }
        let items: unknown = [];
        try {
          items = JSON.parse((url.searchParams.get('items') || '[]').slice(0, 8000));
        } catch {}
        return json(requestArt(items));
      }

      // 12b. Discogs Bigger Artwork Lookup: GET /api/discogs/artwork?q=...&type=artist|release
      if (path === '/api/discogs/artwork' && method === 'GET') {
        const query = (url.searchParams.get('q') || '').trim();
        const type = (url.searchParams.get('type') === 'artist' ? 'artist' : 'release') as 'artist' | 'release';
        try {
          const artwork = await getDiscogsBiggerArtwork(query, type);
          return json(artwork || { cover_image: '', thumb: '' });
        } catch (err: any) {
          return json({ cover_image: '', thumb: '' });
        }
      }

      // 13. Discogs Release Details: GET /api/discogs/release/:id
      const discogsReleaseMatch = path.match(/^\/api\/discogs\/release\/([^/]+)$/);
      if (discogsReleaseMatch && method === 'GET') {
        const id = discogsReleaseMatch[1];
        const details = await getDiscogsReleaseDetails(id);
        return json(details ? applyReleaseDetailOverride(details) : details);
      }

      // 14. Discogs Import: POST /api/discogs/import
      if (path === '/api/discogs/import' && method === 'POST') {
        const body = await req.json();
        const { releaseId, targetNodeId, createAlbumContainer = true } = body;

        if (!releaseId || !targetNodeId) {
          return errorJson('Missing releaseId or targetNodeId');
        }

        const release = applyReleaseDetailOverride(await getDiscogsReleaseDetails(releaseId));

        // Enrich missing ISRCs via Deezer fallback
        await Promise.all(
          release.tracks.map(async tr => {
            if (!tr.isrc || tr.isrc === '—') {
              try {
                const found = await lookupIsrc(tr.artist, tr.title);
                if (found && found !== '—') tr.isrc = found;
              } catch {}
            }
          })
        );

        let destNodeId = targetNodeId;
        if (createAlbumContainer) {
          const newAlbumNode = createNode({
            parent_id: targetNodeId,
            type: 'Album',
            name: release.title,
            cover_url: release.cover_url || '',
          }, userId);
          destNodeId = newAlbumNode.id;
        }

        for (let i = 0; i < release.tracks.length; i++) {
          const tr = release.tracks[i];
          createTrack({
            node_id: destNodeId,
            t: tr.title,
            a: tr.artist,
            al: tr.album,
            y: tr.year,
            f: tr.format,
            c: tr.catalog_no,
            bc: tr.barcode,
            mb: tr.mbid,
            isrc: tr.isrc,
            len: tr.length,
            bpm: tr.bpm,
            key: tr.key,
            sort_order: i + 1,
            cover_url: tr.cover_url || release.cover_url || '',
          }, userId);
        }

        const updatedTree = fillTreeArt(applyTreeOverrides(getFullTree(userId)));
        return json({ success: true, destNodeId, tree: updatedTree });
      }

      // 15. MusicBrainz Search: GET /api/musicbrainz/search?q=...
      if (path === '/api/musicbrainz/search' && method === 'GET') {
        const query = url.searchParams.get('q') || '';
        try {
          const results = await searchMusicBrainzReleases(query);
          return json(applySearchReleasesOverrides(results));
        } catch (err: any) {
          console.warn('[MusicBrainz search error]', err.message);
          return json([]);
        }
      }

      // 11. MusicBrainz Release Details: GET /api/musicbrainz/release/:mbid
      const mbReleaseMatch = path.match(/^\/api\/musicbrainz\/release\/([^/]+)$/);
      if (mbReleaseMatch && method === 'GET') {
        const mbid = mbReleaseMatch[1];
        const details = await getMusicBrainzReleaseDetails(mbid);
        return json(details ? applyReleaseDetailOverride(details) : details);
      }

      // 12. MusicBrainz Import: POST /api/musicbrainz/import
      if (path === '/api/musicbrainz/import' && method === 'POST') {
        const body = await req.json();
        const { mbid, targetNodeId, createAlbumContainer = true } = body;

        if (!mbid || !targetNodeId) {
          return errorJson('Missing mbid or targetNodeId');
        }

        const release = applyReleaseDetailOverride(await getMusicBrainzReleaseDetails(mbid));

        // Enrich missing ISRCs via Deezer fallback
        await Promise.all(
          release.tracks.map(async tr => {
            if (!tr.isrc || tr.isrc === '—') {
              try {
                const found = await lookupIsrc(tr.artist, tr.title);
                if (found && found !== '—') tr.isrc = found;
              } catch {}
            }
          })
        );

        let destNodeId = targetNodeId;
        if (createAlbumContainer) {
          const newAlbumNode = createNode({
            parent_id: targetNodeId,
            type: 'Album',
            name: release.title,
            cover_url: release.cover_url || '',
          }, userId);
          destNodeId = newAlbumNode.id;
        }

        for (let i = 0; i < release.tracks.length; i++) {
          const tr = release.tracks[i];
          createTrack({
            node_id: destNodeId,
            t: tr.title,
            a: tr.artist,
            al: tr.album,
            y: tr.year,
            f: tr.format,
            c: tr.catalog_no,
            bc: tr.barcode,
            mb: tr.mbid,
            isrc: tr.isrc,
            len: tr.length,
            bpm: tr.bpm,
            key: tr.key,
            sort_order: i + 1,
            cover_url: tr.cover_url || release.cover_url || '',
          }, userId);
        }

        const updatedTree = fillTreeArt(applyTreeOverrides(getFullTree(userId)));
        return json({ success: true, destNodeId, tree: updatedTree });
      }

      // 13. Backup / Export: GET /api/export
      if (path === '/api/export' && method === 'GET') {
        const live = exportLive(userId);
        return json({ ...exportLibrary(userId), ...(live ? { live } : {}) });
      }

      // 14. Restore / Import: POST /api/import
      if (path === '/api/import' && method === 'POST') {
        const body = await req.json();
        if (!body.nodes || !body.tracks) {
          return errorJson('Invalid backup format');
        }
        importLibrary(body, userId);
        return json({ success: true, tree: fillTreeArt(getFullTree(userId)) });
      }

      // 14d. Clean Metadata API: POST /api/library/clean-metadata
      if (path === '/api/library/clean-metadata' && method === 'POST') {
        try {
          const body = await req.json().catch(() => ({}));
          const targetNodeId = body.nodeId;
          if (targetNodeId) {
            db.prepare('UPDATE nodes SET cover_url = "" WHERE id = ? AND user_id = ?').run(targetNodeId, userId);
            db.prepare('UPDATE tracks SET cover_url = "", mbid = CASE WHEN mbid LIKE "deezer-%" THEN "" ELSE mbid END WHERE node_id = ? AND user_id = ?').run(targetNodeId, userId);
          } else {
            db.prepare('UPDATE nodes SET cover_url = "" WHERE type = "Playlist" AND user_id = ?').run(userId);
            db.prepare('UPDATE tracks SET cover_url = "" WHERE cover_url LIKE "%dzcdn.net%" AND user_id = ?').run(userId);
            db.prepare('UPDATE tracks SET mbid = "" WHERE mbid LIKE "deezer-%" AND user_id = ?').run(userId);
          }
          return json({ success: true, tree: fillTreeArt(getFullTree(userId)) });
        } catch (err: any) {
          return errorJson(err?.message || 'Failed to clean metadata', 500);
        }
      }

      // 14d. Settings & Status Tracking API
      const cleanLegacyKeys = (keys: string[]): string[] => {
        const primaryAlbums = new Set<string>();
        keys.forEach(k => {
          if (k.includes(':::') && !k.startsWith('album:::') && !k.startsWith('_:::')) {
            const albumName = k.split(':::')[1];
            if (albumName) primaryAlbums.add(albumName);
          }
        });
        const result = new Set<string>();
        keys.forEach(k => {
          if (k.startsWith('album:::') || k.startsWith('_:::')) {
            const albumName = k.replace(/^(album|_):::/, '');
            if (!primaryAlbums.has(albumName)) {
              result.add(`_:::${albumName}`);
            }
          } else {
            result.add(k);
          }
        });
        return Array.from(result);
      };

      const readAllSettings = () => {
        const statusEnabled = getUserSetting(userId, 'status_enabled') === 'true';
        const rawKeys = getUserSetting(userId, 'completed_album_keys');
        let completedAlbumKeys: string[] = [];
        try {
          if (rawKeys) completedAlbumKeys = cleanLegacyKeys(JSON.parse(rawKeys));
        } catch {}
        const rawFolderIds = getUserSetting(userId, 'completion_folder_ids');
        let completionFolderIds: string[] = [];
        try {
          if (rawFolderIds) completionFolderIds = JSON.parse(rawFolderIds);
        } catch {}

        const rateModeEnabled = getUserSetting(userId, 'rate_mode_enabled') !== 'false';
        const rawScale = getUserSetting(userId, 'rate_scale');
        const rateScale = rawScale === '10pt' || rawScale === '100pt' ? rawScale : '5stars';
        const rateShowCriteria = getUserSetting(userId, 'rate_show_criteria') !== 'false';
        const rateAutoShowColumns = getUserSetting(userId, 'rate_auto_show_columns') !== 'false';

        let dykStats: {
          knewCount: number;
          learnedCount: number;
          streak: number;
          bestStreak: number;
          answers: Record<string, 'yes' | 'no'>;
        } | undefined;
        const rawDykStats = getUserSetting(userId, 'dyk_stats');
        if (rawDykStats) {
          try {
            const parsed = JSON.parse(rawDykStats);
            if (parsed && typeof parsed === 'object') {
              dykStats = {
                knewCount: Number(parsed.knewCount) || 0,
                learnedCount: Number(parsed.learnedCount) || 0,
                streak: Number(parsed.streak) || 0,
                bestStreak: Number(parsed.bestStreak) || 0,
                answers: parsed.answers && typeof parsed.answers === 'object' ? parsed.answers : {},
              };
            }
          } catch {}
        }

        return {
          statusEnabled,
          completionFolderIds,
          completedAlbumKeys,
          rateModeEnabled,
          rateScale,
          rateShowCriteria,
          rateAutoShowColumns,
          dykStats,
        };
      };

      if (path === '/api/settings' && method === 'GET') {
        return json(readAllSettings());
      }

      // Your own picks for the top lists on library pages (src/services/pagePicks.ts)
      if (path === '/api/page-picks' && method === 'GET') {
        let stored: unknown = {};
        try {
          stored = JSON.parse(getUserSetting(userId, 'page_picks') || '{}');
        } catch {}
        return json({ picks: normalizePagePicks(stored) });
      }
      if (path === '/api/page-picks' && method === 'PUT') {
        const body = await req.json().catch(() => ({}));
        const picks = normalizePagePicks(body?.picks ?? body);
        setUserSetting(userId, 'page_picks', JSON.stringify(picks));
        return json({ picks });
      }

      if (path === '/api/settings' && method === 'POST') {
        const body = await req.json();
        if (typeof body.statusEnabled === 'boolean') {
          setUserSetting(userId, 'status_enabled', body.statusEnabled ? 'true' : 'false');
        }
        if (Array.isArray(body.completionFolderIds)) {
          setUserSetting(userId, 'completion_folder_ids', JSON.stringify(body.completionFolderIds));
        }
        if (Array.isArray(body.completedAlbumKeys)) {
          const cleaned = cleanLegacyKeys(body.completedAlbumKeys);
          setUserSetting(userId, 'completed_album_keys', JSON.stringify(cleaned));
        }
        if (typeof body.rateModeEnabled === 'boolean') {
          setUserSetting(userId, 'rate_mode_enabled', body.rateModeEnabled ? 'true' : 'false');
        }
        if (body.rateScale === '5stars' || body.rateScale === '10pt' || body.rateScale === '100pt') {
          setUserSetting(userId, 'rate_scale', body.rateScale);
        }
        if (typeof body.rateShowCriteria === 'boolean') {
          setUserSetting(userId, 'rate_show_criteria', body.rateShowCriteria ? 'true' : 'false');
        }
        if (typeof body.rateAutoShowColumns === 'boolean') {
          setUserSetting(userId, 'rate_auto_show_columns', body.rateAutoShowColumns ? 'true' : 'false');
        }
        if (body.dykStats && typeof body.dykStats === 'object') {
          const rawAns = body.dykStats.answers && typeof body.dykStats.answers === 'object' ? body.dykStats.answers : {};
          const entries = Object.entries(rawAns).filter(([, v]) => v === 'yes' || v === 'no').slice(-250);
          setUserSetting(
            userId,
            'dyk_stats',
            JSON.stringify({
              knewCount: Math.max(0, Number(body.dykStats.knewCount) || 0),
              learnedCount: Math.max(0, Number(body.dykStats.learnedCount) || 0),
              streak: Math.max(0, Number(body.dykStats.streak) || 0),
              bestStreak: Math.max(0, Number(body.dykStats.bestStreak) || 0),
              answers: Object.fromEntries(entries),
            })
          );
        }
        return json({ success: true, ...readAllSettings() });
      }

      if (path === '/api/albums/toggle-completed' && method === 'POST') {
        const body = await req.json();
        const keysToAddOrRemove: string[] = Array.isArray(body.keys) ? body.keys : [body.key].filter(Boolean);
        const completed: boolean = body.completed !== false; // default true

        const rawKeys = getUserSetting(userId, 'completed_album_keys');
        const currentKeys = new Set<string>();
        try {
          if (rawKeys) cleanLegacyKeys(JSON.parse(rawKeys)).forEach((k: string) => currentKeys.add(k));
        } catch {}

        keysToAddOrRemove.forEach(k => {
          if (completed) {
            currentKeys.add(k);
          } else {
            currentKeys.delete(k);
            // Also delete any fallback/legacy variations
            const albumName = k.includes(':::') ? k.split(':::')[1] : k;
            currentKeys.delete(`album:::${albumName}`);
            currentKeys.delete(`_:::${albumName}`);
          }
        });

        const updatedArray = cleanLegacyKeys(Array.from(currentKeys));
        setUserSetting(userId, 'completed_album_keys', JSON.stringify(updatedArray));
        return json({ success: true, completedAlbumKeys: updatedArray });
      }

      // 14b. Album Deduplication: POST /api/albums/:id/deduplicate
      const albumDedupMatch = path.match(/^\/api\/albums\/([^\/]+)\/deduplicate$/);
      if (albumDedupMatch && method === 'POST') {
        const id = albumDedupMatch[1];
        try {
          const result = deduplicateAlbumNode(id, userId);
          return json({ success: true, ...result });
        } catch (err: any) {
          console.warn('[deduplicateAlbumNode error]', err);
          return errorJson(err?.message || 'Failed to deduplicate album', 500);
        }
      }

      // 14c. Album Tracklist Sync: POST /api/albums/:id/sync-tracklist
      const albumSyncMatch = path.match(/^\/api\/albums\/([^\/]+)\/sync-tracklist$/);
      if (albumSyncMatch && method === 'POST') {
        const id = albumSyncMatch[1];
        try {
          const result = await syncAlbumTracklist(id, userId);
          return json(result);
        } catch (err: any) {
          console.warn('[syncAlbumTracklist error]', err);
          return errorJson(err?.message || 'Failed to sync album tracklist', 500);
        }
      }

      // If path is under /api/, never return HTML
      if (path.startsWith('/api/')) {
        return errorJson(`API endpoint not found: ${path}`, 404);
      }

      // 14z. The privacy policy: a static page (public/privacy/index.html) that loads no app code, so it opens
      // on phones too (the phone gate lives in the app's main.tsx)
      if ((path === '/privacy' || path === '/privacy/') && (method === 'GET' || method === 'HEAD')) {
        const page = Bun.file('dist/privacy/index.html');
        if (await page.exists()) {
          return new Response(page, {
            headers: { 'Content-Type': 'text/html;charset=utf-8', 'Cache-Control': 'public, max-age=600' },
          });
        }
      }

      // 15. Static fallback if dist exists
      const distFilePath = 'dist' + (path === '/' ? '/index.html' : path);
      const distFile = Bun.file(distFilePath);
      if (await distFile.exists()) {
        return new Response(distFile);
      }

      // SPA fallback for client-side routing
      const indexHtml = Bun.file('dist/index.html');
      if (await indexHtml.exists()) {
        // A page below the root (/callback/spotify): the build links its files relatively, so point them at the root
        if (path.lastIndexOf('/') > 0) {
          const html = (await indexHtml.text()).replace('<head>', '<head><base href="/">');
          return new Response(html, { headers: { 'Content-Type': 'text/html;charset=utf-8', 'Cache-Control': 'no-store' } });
        }
        return new Response(indexHtml);
      }

      return errorJson('Not found', 404);
    } catch (err: any) {
      console.error('API Error:', err);
      return errorJson(err.message || 'Internal Server Error', 500);
    }
  },
});

console.log(`[FMSort Server] Running on http://localhost:${PORT}`);

// Catalog writes from the HTTP server are best-effort harvests or admin edits. A lock wait blocks the whole
// event loop, so fail fast instead of inheriting the 30s timeout meant for the harvester and batch jobs.
catalogDb.exec('PRAGMA busy_timeout = 500;');

const stopMediaWireCurator =
  process.env.DISABLE_MEDIA_CURATOR === 'true' ? () => {} : startMediaWireBackgroundCurator();

if (process.env.DISABLE_CURATOR_PORT !== 'true') {
  startCuratorServer();
}

// One background worker per database: staging leaves these to the live server
const stopTasteRefresher = process.env.DISABLE_TASTE_REFRESHER === 'true' ? () => {} : startTasteRefresher();

// Smart healing: missing content found by jobs (on view, on report, slow scan) and written for everyone (server/heal/)
startHealing({ catalog: catalogDb });

// Live: listings refreshed in the background for the areas, artists and shows people look at (server/live/)
const stopLive = startLive({ catalog: catalogDb });

const cleanShutdown = () => {
  try {
    killActiveCatalogJob();
    stopMediaWireCurator();
    stopTasteRefresher();
    stopLive();
    server.stop(true);
  } catch {}
  process.exit(0);
};
process.once('SIGINT', cleanShutdown);
process.once('SIGTERM', cleanShutdown);
