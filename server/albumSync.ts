import { DEFAULT_USER_ID, db, getNodeById, getTracksByNodeId, createTrack, updateTrack, updateNode } from './db';
import { searchDeezerReleases, getDeezerReleaseDetails } from './deezer';
import { normalizeAlbumTitle, normalizeArtist } from './search';

export function normalizeTrackTitle(title: string): string {
  if (!title) return '';
  return title
    .replace(/\s*[\(\[](?:feat\.?|featuring)[^\)\]]*[\)\]]/gi, '')
    .replace(/\s*-\s*(?:feat\.?|featuring).*$/gi, '')
    .replace(/\s*[\(\[](?:(?:\d{4}\s+)?(?:remaster(?:ed)?|digital master|album version|single version|radio edit|edit|mono|stereo|deluxe|bonus|live|expanded)[\s\w\/-]*|(?:\d{4}))[\)\]].*$/i, '')
    .replace(/\s*-\s*(?:(?:\d{4}\s+)?remaster(?:ed)?|digital master|album version|single version|radio edit|edit|mono|stereo).*$/i, '')
    .trim()
    .toLowerCase()
    .replace(/[^\w\s]/g, '')
    .replace(/\s+/g, ' ');
}

/**
 * Removes duplicate tracks within an album node and re-numbers sort_order 1..N.
 */
export function deduplicateAlbumNode(albumId: string, userId = DEFAULT_USER_ID): { removedCount: number; remainingCount: number } {
  const tracks = getTracksByNodeId(albumId, userId);
  if (tracks.length === 0) return { removedCount: 0, remainingCount: 0 };

  const groups = new Map<string, typeof tracks>();
  for (const t of tracks) {
    const norm = normalizeTrackTitle(t.t) || t.t.toLowerCase().trim();
    if (!groups.has(norm)) groups.set(norm, []);
    groups.get(norm)!.push(t);
  }

  const toKeep: typeof tracks = [];
  const toDeleteIds: number[] = [];

  for (const [_, trs] of groups.entries()) {
    if (trs.length === 1) {
      toKeep.push(trs[0]);
    } else {
      // Pick best track: prefer valid 12-char isrc > latest year > duration > id
      trs.sort((a, b) => {
        const aHasIsrc = a.isrc && a.isrc !== '—' && a.isrc.length === 12 ? 1 : 0;
        const bHasIsrc = b.isrc && b.isrc !== '—' && b.isrc.length === 12 ? 1 : 0;
        if (aHasIsrc !== bHasIsrc) return bHasIsrc - aHasIsrc;
        if ((a.y || 0) !== (b.y || 0)) return (b.y || 0) - (a.y || 0);
        if ((a.len || 0) !== (b.len || 0)) return (b.len || 0) - (a.len || 0);
        return a.id - b.id;
      });
      toKeep.push(trs[0]);
      for (let i = 1; i < trs.length; i++) {
        toDeleteIds.push(trs[i].id);
      }
    }
  }

  db.transaction(() => {
    if (toDeleteIds.length > 0) {
      const placeholders = toDeleteIds.map(() => '?').join(',');
      db.prepare(`DELETE FROM tracks WHERE id IN (${placeholders})`).run(...toDeleteIds);
    }

    // Re-index sort_order strictly 1..N
    toKeep.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.id - b.id);
    toKeep.forEach((t, idx) => {
      const newOrder = idx + 1;
      if (t.sort_order !== newOrder) {
        db.prepare('UPDATE tracks SET sort_order = ? WHERE id = ?').run(newOrder, t.id);
      }
    });
  })();

  return { removedCount: toDeleteIds.length, remainingCount: toKeep.length };
}

/**
 * Syncs the album tracklist with Deezer's official release tracklist.
 * Matches existing tracks, adds missing tracks, deduplicates, and orders 1..N.
 */
export async function syncAlbumTracklist(albumId: string, userId = DEFAULT_USER_ID): Promise<{
  success: boolean;
  addedCount: number;
  updatedCount: number;
  removedCount: number;
  totalTracks: number;
  albumTitle: string;
  artistName: string;
}> {
  const albumNode = getNodeById(albumId, userId);
  if (!albumNode) {
    throw new Error('Album node not found');
  }

  // 1. Initial deduplication
  const dedupRes = deduplicateAlbumNode(albumId, userId);

  const localTracks = getTracksByNodeId(albumId, userId);
  let artistName = localTracks[0]?.a || '';
  if (!artistName && albumNode.parent_id) {
    const parent = getNodeById(albumNode.parent_id, userId);
    if (parent && parent.type === 'Artist') {
      artistName = parent.name;
    }
  }

  // 2. Search Deezer releases
  let releases = await searchDeezerReleases(artistName ? `${artistName} ${albumNode.name}` : albumNode.name);
  if (!releases || releases.length === 0) {
    releases = await searchDeezerReleases(albumNode.name);
  }

  if (!releases || releases.length === 0) {
    throw new Error(`No matching release found for "${albumNode.name}"`);
  }

  // Pick best matching release
  const normAlbum = normalizeAlbumTitle(albumNode.name);
  const normArt = normalizeArtist(artistName);

  let bestRelease = releases[0];
  for (const rel of releases) {
    const relNormTitle = normalizeAlbumTitle(rel.title);
    const relNormArtist = normalizeArtist(rel.artist);
    if (relNormTitle === normAlbum && (!normArt || relNormArtist.includes(normArt) || normArt.includes(relNormArtist))) {
      bestRelease = rel;
      break;
    }
  }

  // 3. Get complete release details
  const releaseDetails = await getDeezerReleaseDetails(bestRelease.id);
  if (!releaseDetails || !releaseDetails.tracks || releaseDetails.tracks.length === 0) {
    throw new Error('Official tracklist could not be retrieved from Deezer');
  }

  const officialTracks = releaseDetails.tracks;
  let addedCount = 0;
  let updatedCount = 0;

  db.transaction(() => {
    const currentLocal = getTracksByNodeId(albumId, userId);
    const matchedLocalTrackIds = new Set<number>();
    const matchedOfficialIndices = new Set<number>();

    // Pass 1: Match by ISRC
    for (let i = 0; i < officialTracks.length; i++) {
      const offTr = officialTracks[i];
      if (offTr.isrc && offTr.isrc.length === 12 && offTr.isrc !== '—') {
        const localMatch = currentLocal.find(
          lt => !matchedLocalTrackIds.has(lt.id) && lt.isrc && lt.isrc.trim().toUpperCase() === offTr.isrc.trim().toUpperCase()
        );
        if (localMatch) {
          matchedLocalTrackIds.add(localMatch.id);
          matchedOfficialIndices.add(i);
          updateTrack(localMatch.id, {
            sort_order: i + 1,
            length: offTr.length > 0 ? offTr.length : localMatch.len,
            year: releaseDetails.year || localMatch.y,
            cover_url: offTr.cover_url || releaseDetails.cover_url || localMatch.cover_url,
            mbid: offTr.mbid || localMatch.mb,
            bpm: offTr.bpm || localMatch.bpm,
            isrc: offTr.isrc,
          }, userId);
          updatedCount++;
        }
      }
    }

    // Pass 2: Match by Deezer ID (mbid)
    for (let i = 0; i < officialTracks.length; i++) {
      if (matchedOfficialIndices.has(i)) continue;
      const offTr = officialTracks[i];
      if (offTr.mbid) {
        const localMatch = currentLocal.find(
          lt => !matchedLocalTrackIds.has(lt.id) && lt.mb === offTr.mbid
        );
        if (localMatch) {
          matchedLocalTrackIds.add(localMatch.id);
          matchedOfficialIndices.add(i);
          updateTrack(localMatch.id, {
            sort_order: i + 1,
            length: offTr.length > 0 ? offTr.length : localMatch.len,
            year: releaseDetails.year || localMatch.y,
            cover_url: offTr.cover_url || releaseDetails.cover_url || localMatch.cover_url,
            bpm: offTr.bpm || localMatch.bpm,
            isrc: offTr.isrc && offTr.isrc !== '—' ? offTr.isrc : localMatch.isrc,
          }, userId);
          updatedCount++;
        }
      }
    }

    // Pass 3: Match by normalized title
    for (let i = 0; i < officialTracks.length; i++) {
      if (matchedOfficialIndices.has(i)) continue;
      const offTr = officialTracks[i];
      const offNorm = normalizeTrackTitle(offTr.title);
      const localMatch = currentLocal.find(
        lt => !matchedLocalTrackIds.has(lt.id) && normalizeTrackTitle(lt.t) === offNorm
      );
      if (localMatch) {
        matchedLocalTrackIds.add(localMatch.id);
        matchedOfficialIndices.add(i);
        updateTrack(localMatch.id, {
          sort_order: i + 1,
          length: offTr.length > 0 ? offTr.length : localMatch.len,
          year: releaseDetails.year || localMatch.y,
          cover_url: offTr.cover_url || releaseDetails.cover_url || localMatch.cover_url,
          mbid: offTr.mbid || localMatch.mb,
          bpm: offTr.bpm || localMatch.bpm,
          isrc: offTr.isrc && offTr.isrc !== '—' ? offTr.isrc : localMatch.isrc,
        }, userId);
        updatedCount++;
      }
    }

    // Pass 4: Insert missing tracks from official release
    for (let i = 0; i < officialTracks.length; i++) {
      if (!matchedOfficialIndices.has(i)) {
        const offTr = officialTracks[i];
        createTrack({
          node_id: albumId,
          t: offTr.title,
          a: offTr.artist || artistName || releaseDetails.artist,
          al: albumNode.name,
          y: releaseDetails.year || 0,
          f: 'Digital',
          c: '—',
          bc: releaseDetails.barcode || '—',
          mb: offTr.mbid || '',
          isrc: offTr.isrc && offTr.isrc !== '—' ? offTr.isrc : '',
          len: offTr.length || 0,
          bpm: offTr.bpm || 0,
          key: '',
          sort_order: i + 1,
          cover_url: offTr.cover_url || releaseDetails.cover_url || '',
        }, userId);
        addedCount++;
      }
    }

    // Pass 5: Re-number unmatched local tracks (e.g. bonus tracks / demos) to the end
    const remainingLocal = currentLocal.filter(lt => !matchedLocalTrackIds.has(lt.id));
    remainingLocal.forEach((lt, idx) => {
      updateTrack(lt.id, {
        sort_order: officialTracks.length + idx + 1,
      }, userId);
    });

    // Pass 6: Update album node cover if empty
    if ((!albumNode.cover_url || albumNode.cover_url.trim() === '') && releaseDetails.cover_url) {
      updateNode(albumId, { cover_url: releaseDetails.cover_url }, userId);
    }
  })();

  const finalTracks = getTracksByNodeId(albumId, userId);
  return {
    success: true,
    addedCount,
    updatedCount,
    removedCount: dedupRes.removedCount,
    totalTracks: finalTracks.length,
    albumTitle: albumNode.name,
    artistName: artistName || releaseDetails.artist,
  };
}
