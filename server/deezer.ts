/**
 * Deezer API Service - Instant, Key-less Music Search & Tracklists
 */
import crypto from 'crypto';
import { parsePlayedAt } from './recentlyPlayed';

export interface DeezerArtistSummary {
  id: number;
  name: string;
  thumb: string;
  nb_album: number;
}

let deezerCooldownUntil = 0;

export function getDeezerCooldownRemainingMs(): number {
  return Math.max(0, deezerCooldownUntil - Date.now());
}

export function noteDeezerRateLimit(cooldownMs = 60_000): void {
  const until = Date.now() + cooldownMs;
  if (until > deezerCooldownUntil) {
    deezerCooldownUntil = until;
  }
}

export async function searchDeezerArtists(query: string): Promise<DeezerArtistSummary[]> {
  const cleanQ = query.trim();
  if (!cleanQ) return [];

  const url = `https://api.deezer.com/search/artist?q=${encodeURIComponent(cleanQ)}&limit=6`;
  const cached = cache.get(url);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }

  if (getDeezerCooldownRemainingMs() > 0) return [];

  const res = await fetch(url, {
    headers: {
      'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
      'Accept': 'application/json',
    },
  });

  if (res.status === 403 || res.status === 429) {
    noteDeezerRateLimit(60_000);
    return [];
  }

  if (!res.ok) {
    return [];
  }

  const json = await res.json();
  if (json?.error?.code === 4) {
    noteDeezerRateLimit(30_000);
    return [];
  }
  if (!json || !Array.isArray(json.data)) {
    return [];
  }

  const results: DeezerArtistSummary[] = json.data.map((item: any) => ({
    id: item.id,
    name: item.name || 'Unknown Artist',
    thumb: item.picture_small || item.picture_medium || '',
    nb_album: item.nb_album || 0,
  }));

  cache.set(url, { data: results, timestamp: Date.now() });
  return results;
}

export interface DeezerArtistDetail {
  id: number;
  name: string;
  picture: string;
  nb_album: number;
  nb_fan: number;
  topTracks: DeezerTrackSummary[];
  albums: DeezerReleaseSummary[];
}

export interface DeezerTrackSummary {
  id: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  cover: string;
  preview: string;
  isrc?: string;
  year?: number;
  albumId?: number;
  artistId?: number;
}

/**
 * Searches Deezer catalog for individual tracks matching query.
 * Supports song titles, artist names, and direct 12-character ISRC codes.
 */
export async function searchDeezerTracks(query: string): Promise<DeezerTrackSummary[]> {
  const q = query.trim();
  if (!q) return [];
  const cacheKey = `tracks:${q.toLowerCase()}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }

  // 1. Direct ISRC lookup if query matches 12-character ISRC format
  const cleanIsrc = q.replace(/[- ]/g, '').toUpperCase();
  if (/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(cleanIsrc)) {
    try {
      const isrcUrl = `https://api.deezer.com/track/isrc:${encodeURIComponent(cleanIsrc)}`;
      const isrcRes = await fetch(isrcUrl, {
        headers: {
          'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
          'Accept': 'application/json',
        },
      });
      if (isrcRes.ok) {
        const t = await isrcRes.json();
        if (t && t.id && !t.error) {
          const directTrack: DeezerTrackSummary = {
            id: t.id,
            title: t.title || t.title_short || 'Untitled',
            artist: t.artist?.name || 'Unknown Artist',
            album: t.album?.title || 'Singles & Releases',
            albumId: t.album?.id,
            artistId: t.artist?.id,
            duration: t.duration || 0,
            cover: t.album?.cover_medium || t.album?.cover || t.artist?.picture_medium || '',
            preview: t.preview || '',
            isrc: t.isrc || cleanIsrc,
          };
          cache.set(cacheKey, { data: [directTrack], timestamp: Date.now() });
          return [directTrack];
        }
      }
    } catch (err: any) {
      console.warn('[Deezer ISRC search error]', err?.message);
    }
  }

  try {
    const url = `https://api.deezer.com/search/track?q=${encodeURIComponent(q)}&limit=25`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
        'Accept': 'application/json',
      },
    });
    if (!res.ok) return [];
    const data = await res.json();
    if (!data.data || !Array.isArray(data.data)) return [];

    const tracks: DeezerTrackSummary[] = data.data.map((t: any) => ({
      id: t.id,
      title: t.title || t.title_short || 'Untitled',
      artist: t.artist?.name || 'Unknown Artist',
      album: t.album?.title || 'Singles & Releases',
      albumId: t.album?.id,
      artistId: t.artist?.id,
      duration: t.duration || 0,
      cover: t.album?.cover_medium || t.album?.cover || t.artist?.picture_medium || '',
      preview: t.preview || '',
      isrc: t.isrc || '',
    }));

    cache.set(cacheKey, { data: tracks, timestamp: Date.now() });
    return tracks;
  } catch (err: any) {
    console.warn('[Deezer track search error]', err.message);
    return [];
  }
}

export async function getDeezerArtistDetails(artistId: number | string): Promise<DeezerArtistDetail> {
  const id = String(artistId).trim();
  const cacheKey = `artist:${id}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }

  if (getDeezerCooldownRemainingMs() > 0) {
    throw new Error('Deezer API cooling down after rate limit');
  }

  const [artistRes, topRes] = await Promise.all([
    fetch(`https://api.deezer.com/artist/${id}`, {
      headers: {
        'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
        'Accept': 'application/json',
      },
    }),
    fetch(`https://api.deezer.com/artist/${id}/top?limit=30`, {
      headers: {
        'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
        'Accept': 'application/json',
      },
    }),
  ]);

  if (artistRes.status === 403 || artistRes.status === 429 || topRes.status === 403 || topRes.status === 429) {
    noteDeezerRateLimit(60_000);
    throw new Error(`Deezer rate limit (${artistRes.status}/${topRes.status})`);
  }

  const artistData = artistRes.ok ? await artistRes.json() : {};
  const topData = topRes.ok ? await topRes.json() : { data: [] };
  if (artistData?.error?.code === 4 || topData?.error?.code === 4) {
    noteDeezerRateLimit(30_000);
    throw new Error('Deezer quota limit exceeded');
  }

  // Fetch full discography across paginated pages (up to 500 releases)
  const allAlbumsData: any[] = [];
  let nextUrl: string | null = `https://api.deezer.com/artist/${id}/albums?limit=100`;
  let pageCount = 0;
  while (nextUrl && pageCount < 6) {
    pageCount++;
    try {
      const albRes = await fetch(nextUrl, {
        headers: {
          'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
          'Accept': 'application/json',
        },
      });
      if (albRes.status === 403 || albRes.status === 429) {
        noteDeezerRateLimit(60_000);
        break;
      }
      if (!albRes.ok) break;
      const albJson = await albRes.json();
      if (albJson?.error?.code === 4) {
        noteDeezerRateLimit(30_000);
        break;
      }
      if (Array.isArray(albJson?.data)) {
        allAlbumsData.push(...albJson.data);
      }
      nextUrl = albJson?.next || null;
    } catch {
      break;
    }
  }

  const topTracks: DeezerTrackSummary[] = (topData.data || []).map((t: any) => ({
    id: t.id,
    title: t.title || t.title_short || 'Untitled',
    artist: t.artist?.name || artistData.name || 'Unknown Artist',
    album: t.album?.title || 'Singles & Releases',
    albumId: t.album?.id,
    artistId: t.artist?.id || Number(id),
    duration: t.duration || 0,
    cover: t.album?.cover_medium || t.album?.cover || artistData.picture_medium || '',
    preview: t.preview || '',
    isrc: t.isrc || '',
  }));

  const albums: DeezerReleaseSummary[] = allAlbumsData.map((item: any) => {
    let year = 0;
    if (item.release_date) {
      const match = item.release_date.match(/^(\d{4})/);
      if (match) year = parseInt(match[1], 10);
    }
    return {
      id: item.id,
      title: item.title || 'Untitled',
      artist: artistData.name || 'Unknown Artist',
      year,
      format: item.record_type ? item.record_type.toUpperCase() : 'Album',
      catalog_no: '—',
      barcode: '—',
      country: '',
      label: '',
      thumb: item.cover_medium || item.cover_small || '',
      track_count: item.nb_tracks || 0,
    };
  });

  const result: DeezerArtistDetail = {
    id: Number(id),
    name: artistData.name || 'Unknown Artist',
    picture: artistData.picture_big || artistData.picture_medium || artistData.picture || '',
    nb_album: artistData.nb_album || albums.length,
    nb_fan: artistData.nb_fan || 0,
    topTracks,
    albums,
  };

  // A rate limit mid-pagination leaves the discography incomplete: return it, but do not cache it
  if (getDeezerCooldownRemainingMs() === 0) cache.set(cacheKey, { data: result, timestamp: Date.now() });
  return result;
}

export interface DeezerReleaseSummary {
  id: number;
  title: string;
  artist: string;
  year: number;
  format: string;
  catalog_no: string;
  barcode: string;
  country: string;
  label: string;
  thumb: string;
  track_count: number;
}

export interface DeezerTrackDetail {
  title: string;
  artist: string;
  album: string;
  year: number;
  format: string;
  catalog_no: string;
  barcode: string;
  mbid: string; // deezer-{id}
  isrc: string;
  length: number; // in seconds
  bpm: number;
  key: string;
  cover_url?: string;
  preview?: string;
}

export interface DeezerReleaseDetail {
  id: number;
  title: string;
  artist: string;
  year: number;
  release_date?: string;
  record_type?: string;
  format: string;
  catalog_no: string;
  barcode: string;
  label: string;
  genres?: string[];
  cover_url: string;
  track_count?: number;
  tracks: DeezerTrackDetail[];
}

const cache = new Map<string, { data: any; timestamp: number }>();
const CACHE_TTL_MS = 1000 * 60 * 30; // 30 mins

export async function searchDeezerReleases(query: string): Promise<DeezerReleaseSummary[]> {
  const cleanQ = query.trim();
  if (!cleanQ) return [];

  // Check if query is an authentic ISRC code
  const isrcClean = cleanQ.replace(/[- ]/g, '').toUpperCase();
  if (/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrcClean)) {
    try {
      const isrcUrl = `https://api.deezer.com/track/isrc:${encodeURIComponent(isrcClean)}`;
      const isrcRes = await fetch(isrcUrl, {
        headers: {
          'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
          'Accept': 'application/json',
        },
      });
      if (isrcRes.ok) {
        const t = await isrcRes.json();
        if (t && t.album && t.album.id) {
          const albumItem: DeezerReleaseSummary = {
            id: t.album.id,
            title: t.album.title || 'Untitled Album',
            artist: t.artist?.name || 'Unknown Artist',
            year: 0,
            format: 'Digital Release',
            catalog_no: '—',
            barcode: '—',
            country: '',
            label: '',
            thumb: t.album.cover_medium || t.album.cover || '',
            track_count: 0,
          };
          return [albumItem];
        }
      }
    } catch {}
  }

  const url = `https://api.deezer.com/search/album?q=${encodeURIComponent(cleanQ)}&limit=25`;
  const cached = cache.get(url);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }

  const res = await fetch(url, {
    headers: {
      'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
      'Accept': 'application/json',
    },
  });

  if (!res.ok) {
    throw new Error(`Deezer API error: ${res.status} ${res.statusText}`);
  }

  const json = await res.json();
  if (!json || !Array.isArray(json.data)) {
    return [];
  }

  const results: DeezerReleaseSummary[] = json.data.map((item: any) => {
    return {
      id: item.id,
      title: item.title || 'Untitled',
      artist: item.artist?.name || 'Unknown Artist',
      year: 0, // Deezer search returns year in album detail or we extract if present
      format: 'Digital Release',
      catalog_no: '—',
      barcode: '—',
      country: '',
      label: '',
      thumb: item.cover_small || item.cover_medium || '',
      track_count: item.nb_tracks || 0,
    };
  });

  cache.set(url, { data: results, timestamp: Date.now() });
  return results;
}

export async function getDeezerReleaseDetails(
  albumId: string | number,
  options?: { skipTrackIsrcFanout?: boolean }
): Promise<DeezerReleaseDetail> {
  const skipTrackIsrcFanout = Boolean(options?.skipTrackIsrcFanout);
  const url = `https://api.deezer.com/album/${albumId}`;
  const cacheKey = skipTrackIsrcFanout ? `fast:${url}` : url;
  const cached = cache.get(url) || cache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }

  if (getDeezerCooldownRemainingMs() > 0) {
    throw new Error('Deezer API cooling down after rate limit');
  }

  const res = await fetch(url, {
    headers: {
      'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
      'Accept': 'application/json',
    },
  });

  if (res.status === 403 || res.status === 429) {
    noteDeezerRateLimit(60_000);
    throw new Error(`Deezer album rate limit: ${res.status}`);
  }

  if (!res.ok) {
    throw new Error(`Deezer album error: ${res.status} ${res.statusText}`);
  }

  const data = await res.json();
  if (data?.error?.code === 4) {
    noteDeezerRateLimit(30_000);
    throw new Error('Deezer album quota limit exceeded');
  }
  const albumTitle = data.title || 'Untitled';
  const albumArtist = data.artist?.name || 'Unknown Artist';
  let year = 0;
  if (data.release_date) {
    const match = data.release_date.match(/^(\d{4})/);
    if (match) year = parseInt(match[1], 10);
  }

  const barcode = data.upc || '—';
  const label = data.label || '';
  const tracks: DeezerTrackDetail[] = [];
  const tracklist = data.tracks?.data || [];

  const coverUrl = data.cover_big || data.cover_medium || data.cover_small || '';
  const recordType = typeof data.record_type === 'string' && data.record_type.trim()
    ? data.record_type.trim().toLowerCase()
    : 'album';
  const formatLabel = recordType === 'single'
    ? 'SINGLE'
    : recordType === 'ep'
    ? 'EP'
    : recordType === 'compile'
    ? 'COMPILE'
    : 'ALBUM';
  const albumGenres = Array.isArray(data.genres?.data)
    ? data.genres.data.map((g: any) => String(g?.name || '').trim()).filter(Boolean)
    : [];

  // Fetch real verified ISRCs for each track in parallel (skipped in bulk fast-harvest mode for 20x throughput)
  const trackIsrcMap = new Map<number, string>();
  if (!skipTrackIsrcFanout) {
    await Promise.all(
      tracklist.map(async (tr: any) => {
        try {
          const trackRes = await fetch(`https://api.deezer.com/track/${tr.id}`, {
            headers: {
              'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
              'Accept': 'application/json',
            },
          });
          if (trackRes.ok) {
            const tData = await trackRes.json();
            if (tData.isrc) trackIsrcMap.set(tr.id, tData.isrc);
          }
        } catch {}
      })
    );
  }

  for (const tr of tracklist) {
    const trackTitle = tr.title || tr.title_short || 'Untitled Track';
    const trackArtist = tr.artist?.name || albumArtist;
    const lengthSeconds = tr.duration || 0;
    const isrc = trackIsrcMap.get(tr.id) || tr.isrc || '—';

    tracks.push({
      title: trackTitle,
      artist: trackArtist,
      album: albumTitle,
      year,
      format: 'Digital',
      catalog_no: '—',
      barcode,
      mbid: `deezer-${tr.id}`,
      isrc,
      length: lengthSeconds,
      bpm: tr.bpm || 0,
      key: '',
      cover_url: coverUrl,
      preview: tr.preview || '',
    });
  }

  const detail: DeezerReleaseDetail = {
    id: data.id,
    title: albumTitle,
    artist: albumArtist,
    year,
    release_date: data.release_date || '',
    record_type: recordType === 'compile' ? 'compilation' : recordType,
    format: formatLabel,
    catalog_no: '—',
    barcode,
    label,
    genres: albumGenres,
    cover_url: coverUrl,
    track_count: tracks.length || data.nb_tracks || 0,
    tracks,
  };

  cache.set(cacheKey, { data: detail, timestamp: Date.now() });
  return detail;
}

/**
 * Universal ISRC Lookup fallback for any artist + track title.
 * Queries Deezer's catalog to find the official 12-character ISRC code.
 */
export async function lookupIsrc(artist: string, title: string): Promise<string> {
  const cleanArtist = (artist || '').replace(/\s\(\d+\)$/, '').trim();
  const cleanTitle = (title || '')
    .replace(/\s\([^)]*mix[^)]*\)/i, '')
    .replace(/\s\(feat\..*?\)/i, '')
    .replace(/^\d+[\s.-]+/, '')
    .trim();
  const q = `${cleanArtist} ${cleanTitle}`.trim();
  if (!q) return '—';

  const cacheKey = `isrc:${q.toLowerCase()}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }

  try {
    const searchUrl = `https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=1`;
    const res = await fetch(searchUrl, {
      headers: {
        'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
        'Accept': 'application/json',
      },
    });
    if (!res.ok) return '—';
    const sData = await res.json();
    if (!sData.data || !Array.isArray(sData.data) || sData.data.length === 0) return '—';

    const trackId = sData.data[0].id;
    const trackRes = await fetch(`https://api.deezer.com/track/${trackId}`, {
      headers: {
        'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
        'Accept': 'application/json',
      },
    });
    if (!trackRes.ok) return '—';
    const tData = await trackRes.json();
    const isrc = (tData.isrc || '').trim() || '—';
    if (isrc && isrc !== '—') {
      cache.set(cacheKey, { data: isrc, timestamp: Date.now() });
    }
    return isrc;
  } catch (err: any) {
    console.warn('[Deezer ISRC lookup error]', err.message);
    return '—';
  }
}

export interface EnrichedTrackMetadata {
  title?: string;
  artist?: string;
  album?: string;
  year?: number;
  isrc?: string;
  bpm?: number;
  duration?: number;
  cover_url?: string;
  barcode?: string;
  format?: string;
  deezerId?: number;
  catalogNo?: string;
}

/**
 * Searches Deezer & connected databases to fix all metadata fields:
 * title, artist, album, year, ISRC, BPM, length, cover_url, and barcode.
 */
export async function lookupFullTrackMetadata(
  artist: string,
  title: string,
  album?: string
): Promise<EnrichedTrackMetadata | null> {
  const cleanArtist = (artist || '').replace(/\s\(\d+\)$/, '').trim();
  const cleanTitle = (title || '')
    .replace(/\s\([^)]*mix[^)]*\)/i, '')
    .replace(/\s\(feat\..*?\)/i, '')
    .replace(/^\d+[\s.-]+/, '')
    .trim();
  const q = `${cleanArtist} ${cleanTitle}`.trim();
  if (!q) return null;

  try {
    const searchUrl = `https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=1`;
    const res = await fetch(searchUrl, {
      headers: {
        'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
        'Accept': 'application/json',
      },
    });
    if (!res.ok) return null;
    const sData = await res.json();
    if (!sData.data || !Array.isArray(sData.data) || sData.data.length === 0) return null;

    const topHit = sData.data[0];
    const trackId = topHit.id;

    // Fetch complete track info including ISRC and BPM
    const trackRes = await fetch(`https://api.deezer.com/track/${trackId}`, {
      headers: {
        'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
        'Accept': 'application/json',
      },
    });
    if (!trackRes.ok) return null;
    const tData = await trackRes.json();

    let barcode: string | undefined;
    let albumReleaseYear: number | undefined;

    // If album id exists, fetch album details to grab barcode/UPC and precise release year
    if (tData.album?.id) {
      try {
        const albumRes = await fetch(`https://api.deezer.com/album/${tData.album.id}`, {
          headers: {
            'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
            'Accept': 'application/json',
          },
        });
        if (albumRes.ok) {
          const aData = await albumRes.json();
          barcode = aData.upc || undefined;
          if (aData.release_date) {
            const yr = parseInt(aData.release_date.slice(0, 4), 10);
            if (!isNaN(yr)) albumReleaseYear = yr;
          }
        }
      } catch {}
    }

    const releaseDate = tData.release_date || '';
    const dateYear = releaseDate ? parseInt(releaseDate.slice(0, 4), 10) : undefined;
    const year = albumReleaseYear || (dateYear && !isNaN(dateYear) ? dateYear : undefined);

    const coverUrl =
      tData.album?.cover_xl ||
      tData.album?.cover_big ||
      tData.album?.cover_medium ||
      topHit.album?.cover_big ||
      undefined;

    return {
      title: tData.title || topHit.title || title,
      artist: tData.artist?.name || topHit.artist?.name || artist,
      album: tData.album?.title || topHit.album?.title || album,
      year: year || undefined,
      isrc: tData.isrc && tData.isrc.trim() !== '' ? tData.isrc.trim() : undefined,
      bpm: tData.bpm && tData.bpm > 0 ? tData.bpm : undefined,
      duration: tData.duration && tData.duration > 0 ? tData.duration : undefined,
      cover_url: coverUrl,
      barcode,
      format: 'Digital',
      deezerId: trackId,
    };
  } catch (err: any) {
    console.warn('[Full Metadata lookup error]', err.message);
    return null;
  }
}

export interface SuggestedProject {
  id: number | string;
  source: 'deezer' | 'discogs' | 'musicbrainz';
  title: string;
  artist: string;
  year: number;
  release_date?: string;
  record_type: string;
  cover_url: string;
  thumb: string;
  track_count?: number;
}

export async function getArtistSuggestedProjects(artistName: string): Promise<SuggestedProject[]> {
  const cleanQ = (artistName || '').trim();
  if (!cleanQ) return [];

  const cacheKey = `artist_projects_${cleanQ.toLowerCase()}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }

  const projects: SuggestedProject[] = [];
  const seenTitles = new Set<string>();
  const normKey = (str: string) => str.toLowerCase().replace(/[^a-z0-9]/g, '');

  try {
    let artistId: number | null = null;
    let canonicalArtistName = cleanQ;

    // Search Deezer for artist
    let aRes = await fetch(`https://api.deezer.com/search/artist?q="${encodeURIComponent(cleanQ)}"&limit=5`, {
      headers: {
        'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
        'Accept': 'application/json',
      },
    });

    if (aRes.ok) {
      const aJson: any = await aRes.json();
      if (Array.isArray(aJson.data) && aJson.data.length > 0) {
        const match = aJson.data.find((a: any) => a.name.toLowerCase() === cleanQ.toLowerCase()) || aJson.data[0];
        if (match) {
          artistId = match.id;
          canonicalArtistName = match.name;
        }
      }
    }

    if (!artistId) {
      aRes = await fetch(`https://api.deezer.com/search/artist?q=${encodeURIComponent(cleanQ)}&limit=5`, {
        headers: {
          'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
          'Accept': 'application/json',
        },
      });
      if (aRes.ok) {
        const aJson: any = await aRes.json();
        if (Array.isArray(aJson.data) && aJson.data.length > 0) {
          const match = aJson.data.find((a: any) => a.name.toLowerCase() === cleanQ.toLowerCase()) || aJson.data[0];
          if (match) {
            artistId = match.id;
            canonicalArtistName = match.name;
          }
        }
      }
    }

    if (artistId) {
      const albRes = await fetch(`https://api.deezer.com/artist/${artistId}/albums?limit=50`, {
        headers: {
          'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
          'Accept': 'application/json',
        },
      });

      if (albRes.ok) {
        const albJson: any = await albRes.json();
        if (Array.isArray(albJson.data)) {
          for (const item of albJson.data) {
            const rawTitle = (item.title || '').trim();
            if (!rawTitle) continue;
            const nKey = normKey(rawTitle);
            if (seenTitles.has(nKey)) continue;
            seenTitles.add(nKey);

            const year = item.release_date ? parseInt(item.release_date.slice(0, 4), 10) || 0 : 0;
            projects.push({
              id: item.id,
              source: 'deezer',
              title: rawTitle,
              artist: canonicalArtistName,
              year,
              release_date: item.release_date || '',
              record_type: (item.record_type || 'album').toLowerCase(),
              cover_url: item.cover_xl || item.cover_big || item.cover_medium || item.cover_small || '',
              thumb: item.cover_medium || item.cover_small || '',
              track_count: item.nb_tracks || 0,
            });
          }
        }
      }
    }

    if (projects.length === 0) {
      const rels = await searchDeezerReleases(cleanQ).catch(() => []);
      for (const r of rels) {
        const nKey = normKey(r.title);
        if (seenTitles.has(nKey)) continue;
        seenTitles.add(nKey);
        projects.push({
          id: r.id,
          source: 'deezer',
          title: r.title,
          artist: r.artist || canonicalArtistName,
          year: r.year || 0,
          record_type: 'album',
          cover_url: r.thumb || '',
          thumb: r.thumb || '',
          track_count: r.track_count || 0,
        });
      }
    }

    const typePriority: Record<string, number> = {
      album: 1,
      ep: 2,
      single: 3,
      compile: 4,
    };

    projects.sort((a, b) => {
      const prioA = typePriority[a.record_type] ?? 5;
      const prioB = typePriority[b.record_type] ?? 5;
      if (prioA !== prioB) return prioA - prioB;
      return (b.year || 0) - (a.year || 0);
    });

    cache.set(cacheKey, { data: projects, timestamp: Date.now() });
    return projects;
  } catch (err: any) {
    console.warn('[getArtistSuggestedProjects error]', err.message);
    return [];
  }
}

// -------------------------------------------------------------
// Deezer Subscriber ARL Validation & Web Audio Stream Decryption
// -------------------------------------------------------------

export interface DeezerArlValidationResult {
  ok: boolean;
  user?: {
    id: number;
    name: string;
    email?: string;
    isSubscriber: boolean;
    subscriptionType: string;
    picture?: string;
  };
  error?: string;
}

export interface DeezerUserSession {
  userId: number;
  apiToken: string;
  licenseToken: string;
  sessionCookie: string;
  isSubscriber: boolean;
  subscriptionType: string;
  user?: {
    id: number;
    name: string;
    email?: string;
    isSubscriber: boolean;
    subscriptionType: string;
    picture?: string;
  };
  timestamp: number;
}

// In-memory cache for user ARL sessions (avoids repeating 450ms deezer.getUserData on every song request)
const userSessionCache = new Map<string, DeezerUserSession>();
/** ARLs Deezer answered for with no user: logged out or expired (not network failures). */
const expiredArls = new Set<string>();

function normaliseArl(arl: string): string {
  return (arl || '').trim().replace(/^arl\s*=\s*/i, '').replace(/^['"]|['"]$/g, '').trim();
}

/** True once Deezer itself has rejected this ARL (a network failure never marks it). */
export function isDeezerArlExpired(arl: string): boolean {
  return expiredArls.has(normaliseArl(arl));
}
const USER_SESSION_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

export async function getDeezerUserSession(arl: string, forceRefresh = false): Promise<DeezerUserSession | null> {
  let cleanArl = (arl || '').trim();
  cleanArl = cleanArl.replace(/^arl\s*=\s*/i, '').replace(/^['"]|['"]$/g, '').trim();
  if (!cleanArl) return null;

  const cached = userSessionCache.get(cleanArl);
  if (!forceRefresh && cached && Date.now() - cached.timestamp < USER_SESSION_TTL_MS) {
    return cached;
  }

  try {
    const url = 'https://www.deezer.com/ajax/gw-light.php?method=deezer.getUserData&api_version=1.0&api_token=&input=3';
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Referer': 'https://www.deezer.com/',
        'Origin': 'https://www.deezer.com',
        'Accept': 'application/json, text/plain, */*',
        'Content-Type': 'application/json',
        'Cookie': `arl=${cleanArl}`,
      },
      body: JSON.stringify({}),
    });

    if (!res.ok) return null;

    const rawSetCookies = (res.headers as any).getSetCookie
      ? (res.headers as any).getSetCookie()
      : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')!] : []);

    const cookieMap = new Map<string, string>();
    cookieMap.set('arl', cleanArl);
    for (const hdr of rawSetCookies) {
      const parts = String(hdr).split(';');
      if (parts[0]) {
        const [k, ...v] = parts[0].split('=');
        if (k && v.length > 0) cookieMap.set(k.trim(), v.join('=').trim());
      }
    }

    const data = await res.json();
    const results = data?.results;
    const user = results?.USER;

    if (!user || !user.USER_ID || user.USER_ID === 0) {
      expiredArls.add(cleanArl);
      userSessionCache.delete(cleanArl);
      return null;
    }
    expiredArls.delete(cleanArl);

    const apiToken = results?.checkForm || '';
    const sessionId = results?.SESSION_ID || user?.SESSION_ID || '';
    if (sessionId && !cookieMap.has('sid')) {
      cookieMap.set('sid', sessionId);
    }

    const sessionCookie = Array.from(cookieMap.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');

    const options = user.OPTIONS || {};
    const isLossless = Boolean(options.web_lossless);
    const isHq = Boolean(options.web_hq);
    const licenseToken =
      options.license_token ||
      user.license_token ||
      results?.OPTIONS?.license_token ||
      results?.license_token ||
      '';
    const isSubscriber = isLossless || isHq || Boolean(licenseToken);
    const subscriptionType = isLossless ? 'HiFi' : isHq ? 'Premium' : isSubscriber ? 'Subscriber' : 'Free';

    const session: DeezerUserSession = {
      userId: user.USER_ID,
      apiToken,
      licenseToken,
      sessionCookie,
      isSubscriber,
      subscriptionType,
      user: {
        id: user.USER_ID,
        name: user.BLOG_NAME || user.FIRST_NAME || user.EMAIL || `Deezer User #${user.USER_ID}`,
        email: user.EMAIL,
        isSubscriber,
        subscriptionType,
        picture: user.USER_PICTURE ? `https://e-cdns-images.dzcdn.net/images/user/${user.USER_PICTURE}/250x250-000000-80-0-0.jpg` : undefined,
      },
      timestamp: Date.now(),
    };

    userSessionCache.set(cleanArl, session);
    return session;
  } catch (err: any) {
    console.warn('[Deezer UserSession fetch error]', err?.message);
    return null;
  }
}

/**
 * Validates a Deezer ARL cookie with Deezer's internal gateway (gw-light).
 * Returns user profile info and subscription status if valid.
 */
export async function validateDeezerArl(arl: string): Promise<DeezerArlValidationResult> {
  const cleanArl = (arl || '').trim();
  if (!cleanArl) {
    return { ok: false, error: 'Empty ARL token provided' };
  }

  const session = await getDeezerUserSession(cleanArl, true);
  if (!session || !session.userId) {
    return { ok: false, error: 'Invalid or expired Deezer ARL cookie session' };
  }

  return {
    ok: true,
    user: session.user,
  };
}

export const SYSTEM_RECENTLY_PLAYED_ID = 'system_deezer_recently_played';
export const SYSTEM_RECENTLY_PLAYED_NAME = 'Recently Played';

export interface DeezerRecentlyPlayedTrack {
  deezerId: number | string;
  title: string;
  artist: string;
  album: string;
  year: number;
  length: number;
  coverUrl: string;
  isrc: string;
  /** Unix seconds of this play when Deezer reports it, otherwise null */
  playedAt: number | null;
}

/** Max history entries to page through per sync (Deezer's own window is usually far smaller) */
const HISTORY_MAX_ENTRIES = 5000;
const HISTORY_PAGE_SIZE = 100;

/** Identity of one history entry (track + play time) used to detect pages that repeat */
function historyEntryKey(item: any): string {
  const id = String(item?.SNG_ID || item?.sng_id || item?.id || item?.track_id || '');
  return `${id}@${parsePlayedAt(item) ?? ''}`;
}

/**
 * Pages through a history-like endpoint. Unlike a normal track list, repeated plays of the
 * same track are separate entries and are all kept; paging stops when a page is empty,
 * short, or identical to the previous page (endpoint ignoring the offset).
 */
async function collectHistoryPages(fetchPage: (start: number) => Promise<any[] | null>): Promise<any[]> {
  const out: any[] = [];
  let prevSignature = '';
  let start = 0;
  while (start < HISTORY_MAX_ENTRIES) {
    const page = await fetchPage(start);
    if (!page || page.length === 0) break;
    const signature = page.map(historyEntryKey).join('|');
    if (signature === prevSignature) break;
    // If timestamps are present, drop entries already seen (overlapping pages); otherwise keep all
    const seen = new Set(out.map(historyEntryKey).filter(k => !k.endsWith('@')));
    for (const item of page) {
      const k = historyEntryKey(item);
      if (!k.endsWith('@') && seen.has(k)) continue;
      out.push(item);
    }
    prevSignature = signature;
    if (page.length < HISTORY_PAGE_SIZE) break;
    start += page.length;
  }
  return out;
}

// In-memory cache & rate limiter for Deezer recently played queries
const recentlyPlayedCache = new Map<string, { data: DeezerRecentlyPlayedTrack[]; timestamp: number }>();
const RECENTLY_PLAYED_CACHE_TTL_MS = 45 * 1000; // 45 seconds rate limit window

function parseDeezerTrackRecord(item: any): DeezerRecentlyPlayedTrack | null {
  if (!item) return null;
  const rawId = item.SNG_ID || item.sng_id || item.id || item.track_id;
  if (!rawId) return null;

  const title = String(item.SNG_TITLE || item.sng_title || item.title || item.title_short || 'Untitled Track').trim();
  const artist = String(
    item.ART_NAME ||
    item.art_name ||
    (typeof item.artist === 'object' ? item.artist?.name : item.artist) ||
    'Unknown Artist'
  ).trim();
  const album = String(
    item.ALB_TITLE ||
    item.alb_title ||
    (typeof item.album === 'object' ? item.album?.title : item.album) ||
    'Unknown Album'
  ).trim();

  const durationVal = item.DURATION || item.duration || 0;
  const length = typeof durationVal === 'string' ? parseInt(durationVal, 10) || 0 : Number(durationVal) || 0;

  const rawDate =
    item.PHYSICAL_RELEASE_DATE ||
    item.DIGITAL_RELEASE_DATE ||
    item.release_date ||
    (typeof item.album === 'object' ? item.album?.release_date : '') ||
    '';
  let year = 0;
  if (rawDate) {
    const yr = parseInt(String(rawDate).slice(0, 4), 10);
    if (!isNaN(yr)) year = yr;
  }

  let coverUrl = '';
  const albPicture = item.ALB_PICTURE || item.alb_picture;
  if (albPicture && typeof albPicture === 'string' && /^[0-9a-f]{32}$/i.test(albPicture)) {
    coverUrl = `https://e-cdns-images.dzcdn.net/images/cover/${albPicture}/500x500-000000-80-0-0.jpg`;
  } else if (typeof item.album === 'object' && item.album) {
    coverUrl = item.album.cover_big || item.album.cover_medium || item.album.cover || '';
  } else if (item.cover_big || item.cover_medium || item.cover) {
    coverUrl = item.cover_big || item.cover_medium || item.cover || '';
  }

  const isrc = String(item.ISRC || item.isrc || '—').trim();

  return {
    deezerId: rawId,
    title,
    artist,
    album,
    year,
    length,
    coverUrl,
    isrc,
    playedAt: parsePlayedAt(item),
  };
}

/**
 * Recursively inspects a Deezer payload to locate any array containing track objects.
 */
function extractTracksFromAnyPayload(obj: any, maxDepth = 6): any[] {
  if (!obj || typeof obj !== 'object' || maxDepth <= 0) return [];

  if (Array.isArray(obj)) {
    const sample = obj.find((x) => x && typeof x === 'object');
    if (sample) {
      const isPlaylist = Boolean(sample.PLAYLIST_ID || sample.playlist_id || sample.type === 'playlist');
      const isAlbum = Boolean((sample.ALB_ID || sample.album_id) && !sample.SNG_ID && !sample.sng_id && sample.type === 'album');
      const isTrack =
        !isPlaylist &&
        !isAlbum &&
        (Boolean(sample.SNG_ID || sample.sng_id) ||
          (Boolean(sample.id || sample.track_id) &&
            (Boolean(sample.ART_NAME || sample.artist || sample.ARTISTS || sample.DURATION || sample.duration) ||
              sample.type === 'track' ||
              sample.MEDIA_TYPE === 'song')));
      if (isTrack) {
        return obj;
      }
    }
    for (const item of obj) {
      const found = extractTracksFromAnyPayload(item, maxDepth - 1);
      if (found.length > 0) return found;
    }
    return [];
  }

  // Priority container keys used by Deezer
  const priorityKeys = [
    'history', 'HISTORY',
    'TAB', 'tab',
    'data', 'DATA',
    'songs', 'SONGS',
    'tracks', 'TRACKS',
    'results', 'RESULTS',
  ];

  for (const k of priorityKeys) {
    if (obj[k]) {
      const found = extractTracksFromAnyPayload(obj[k], maxDepth - 1);
      if (found.length > 0) return found;
    }
  }

  for (const k of Object.keys(obj)) {
    if (!priorityKeys.includes(k) && typeof obj[k] === 'object' && obj[k] !== null) {
      const found = extractTracksFromAnyPayload(obj[k], maxDepth - 1);
      if (found.length > 0) return found;
    }
  }

  return [];
}

/**
 * Fetches the user's recently played tracks from Deezer using their subscriber ARL.
 * Includes a 45-second in-memory rate limiting cache to stay strictly within rate limits.
 * Implements a multi-tier fallback with 6s request timeouts, browser-accurate headers,
 * automatic session refresh, and support for the Deezer "Just Heard" / "Listening History" dynamic playlist.
 */
export async function fetchDeezerRecentlyPlayed(arl: string, force = false): Promise<DeezerRecentlyPlayedTrack[]> {
  let cleanArl = (arl || '').trim();
  cleanArl = cleanArl.replace(/^arl\s*=\s*/i, '').replace(/^['"]|['"]$/g, '').trim();
  if (!cleanArl) {
    throw new Error('Deezer subscriber ARL cookie is required');
  }

  // 1. Check in-memory rate limiting cache
  const cached = recentlyPlayedCache.get(cleanArl);
  if (!force && cached && Date.now() - cached.timestamp < RECENTLY_PLAYED_CACHE_TTL_MS) {
    console.log(`[Deezer History] Serving ${cached.data.length} recently played tracks from rate-limit cache`);
    return cached.data;
  }

  // 2. Fetch authenticated user session
  let session = await getDeezerUserSession(cleanArl, force);
  if (!session || !session.userId) {
    throw new Error('Invalid or expired Deezer ARL cookie session');
  }

  let rawTracks: any[] = [];

  // Standard web browser headers to bypass gateway anti-bot / CSRF checks
  const getBrowserHeaders = (currSess: DeezerUserSession) => ({
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Referer': 'https://www.deezer.com/',
    'Origin': 'https://www.deezer.com',
    'X-Requested-With': 'XMLHttpRequest',
    'Accept': 'application/json, text/plain, */*',
    'Content-Type': 'application/json',
    'Cookie': currSess.sessionCookie,
  });

  // Helper to execute gateway calls with 6s timeout and auto-retry on token expiry
  const callGw = async (method: string, bodyObj: any, currentSess: DeezerUserSession) => {
    const apiTokenParam = currentSess.apiToken ? encodeURIComponent(currentSess.apiToken) : 'null';
    const gwUrl = `https://www.deezer.com/ajax/gw-light.php?method=${encodeURIComponent(method)}&api_version=1.0&api_token=${apiTokenParam}&input=3`;
    const res = await fetch(gwUrl, {
      method: 'POST',
      headers: getBrowserHeaders(currentSess),
      body: JSON.stringify(bodyObj),
      signal: AbortSignal.timeout(6000),
    });

    if (!res.ok) return null;
    const data = await res.json().catch(() => null);

    // If CSRF or session expired, refresh session once and retry
    if (data?.error && Object.keys(data.error).length > 0) {
      console.log(`[Deezer History] gw-light reported error, refreshing user session...`, data.error);
      const refreshed = await getDeezerUserSession(cleanArl, true);
      if (refreshed) {
        session = refreshed;
        const retryToken = refreshed.apiToken ? encodeURIComponent(refreshed.apiToken) : 'null';
        const retryUrl = `https://www.deezer.com/ajax/gw-light.php?method=${encodeURIComponent(method)}&api_version=1.0&api_token=${retryToken}&input=3`;
        const retryRes = await fetch(retryUrl, {
          method: 'POST',
          headers: getBrowserHeaders(refreshed),
          body: JSON.stringify(bodyObj),
          signal: AbortSignal.timeout(6000),
        });
        if (retryRes.ok) {
          return await retryRes.json().catch(() => null);
        }
      }
    }

    return data;
  };

  // Tier 1: Direct user history gateway methods with multi-page pagination for full library history
  const historyMethods = ['user.getHistory', 'user.getListeningHistory', 'history.getSongs', 'user.getSongsHistory', 'deezer.pageHistory'];
  for (const gwMethod of historyMethods) {
    let pagedTracks: any[] = [];
    try {
      pagedTracks = await collectHistoryPages(async (start) => {
        const data = (await callGw(gwMethod, {
          USER_ID: session!.userId,
          user_id: session!.userId,
          nb: HISTORY_PAGE_SIZE,
          NB: HISTORY_PAGE_SIZE,
          start,
          START: start,
          index: start,
        }, session!)) || (await callGw(gwMethod, {
          nb: HISTORY_PAGE_SIZE,
          NB: HISTORY_PAGE_SIZE,
          start,
          START: start,
          index: start,
        }, session!));
        return extractTracksFromAnyPayload(data);
      });
    } catch (err: any) {
      console.warn(`[Deezer History ${gwMethod} error]`, err?.message);
    }

    if (pagedTracks.length > 0) {
      console.log(`[Deezer History] Found ${pagedTracks.length} total plays across pages via ${gwMethod}`);
      rawTracks = pagedTracks;
      break;
    }
  }

  // Tier 2: Deezer gw-light deezer.pageProfile (checking tab: "history", "listening_history")
  if (rawTracks.length === 0) {
    for (const tabName of ['history', 'listening_history']) {
      try {
        const found = await collectHistoryPages(async (start) => {
          const data = await callGw('deezer.pageProfile', {
            USER_ID: session!.userId,
            user_id: session!.userId,
            tab: tabName,
            nb: HISTORY_PAGE_SIZE,
            NB: HISTORY_PAGE_SIZE,
            start,
            START: start,
            index: start,
          }, session!);
          return extractTracksFromAnyPayload(data);
        });
        if (found.length > 0) {
          console.log(`[Deezer History] Found ${found.length} plays via deezer.pageProfile(tab: "${tabName}")`);
          rawTracks = found;
          break;
        }
      } catch (err: any) {
        console.warn(`[Deezer History deezer.pageProfile(${tabName}) error]`, err?.message);
      }
    }
  }

  // Tier 3: Deezer "Just Heard" / "Listening History" dynamic user playlist with pagination
  if (rawTracks.length === 0) {
    try {
      const plData = (await callGw('user.getPlaylists', {
        USER_ID: session!.userId,
        user_id: session!.userId,
        nb: 100,
        NB: 100,
        start: 0,
        START: 0,
      }, session!)) || (await callGw('deezer.pageProfile', {
        USER_ID: session!.userId,
        user_id: session!.userId,
        tab: 'playlists',
        nb: 100,
        NB: 100,
        start: 0,
        START: 0,
      }, session!));

      const plList =
        plData?.results?.data ||
        plData?.results?.TAB?.playlists?.data ||
        plData?.results?.TAB?.data ||
        [];

      if (Array.isArray(plList) && plList.length > 0) {
        const histPl = plList.find((p: any) => {
          const t = String(p?.TITLE || p?.title || '').toLowerCase();
          return (
            p?.IS_HISTORY ||
            p?.is_history ||
            p?.TYPE === 'history' ||
            p?.type === 'history' ||
            t.includes('just heard') ||
            t.includes('listening history') ||
            t.includes('écoutés récemment') ||
            t.includes('ecoutes recemment') ||
            t.includes('zuletzt gehört') ||
            t.includes('escuchadas recientemente') ||
            t.includes('ascoltati di recente') ||
            t.includes('tocadas recentemente')
          );
        });

        if (histPl) {
          const plId = histPl.PLAYLIST_ID || histPl.playlist_id || histPl.id;
          console.log(`[Deezer History] Found dynamic history playlist #${plId} ("${histPl.TITLE || histPl.title}")`);

          const plTracks = await collectHistoryPages(async (start) => {
            try {
              const songsData = await callGw('playlist.getSongs', {
                PLAYLIST_ID: plId,
                playlist_id: plId,
                nb: HISTORY_PAGE_SIZE,
                NB: HISTORY_PAGE_SIZE,
                start,
                START: start,
                index: start,
              }, session!);
              return extractTracksFromAnyPayload(songsData);
            } catch {
              return null;
            }
          });

          if (plTracks.length > 0) {
            console.log(`[Deezer History] Loaded ${plTracks.length} total tracks from playlist #${plId}`);
            rawTracks = plTracks;
          }
        }
      }
    } catch (err: any) {
      console.warn('[Deezer History dynamic playlist error]', err?.message);
    }
  }

  // Tier 4: Deezer AJAX web page profile endpoint
  if (rawTracks.length === 0) {
    for (const urlPath of [
      `https://www.deezer.com/ajax/page/profile?tab=history&user_id=${session!.userId}`,
      `https://www.deezer.com/ajax/page/history?user_id=${session!.userId}`,
    ]) {
      try {
        const res = await fetch(urlPath, {
          headers: getBrowserHeaders(session),
          signal: AbortSignal.timeout(6000),
        });

        if (res.ok) {
          const pageData = await res.json().catch(() => null);
          const found = extractTracksFromAnyPayload(pageData);
          if (found.length > 0) {
            console.log(`[Deezer History] Found ${found.length} tracks via AJAX page endpoint (${urlPath})`);
            rawTracks = found;
            break;
          }
        }
      } catch (err: any) {
        console.warn(`[Deezer History AJAX ${urlPath} error]`, err?.message);
      }
    }
  }

  // Tier 5: Public REST API fallback with multi-page pagination
  if (rawTracks.length === 0) {
    const restTracks = await collectHistoryPages(async (start) => {
      try {
        const restUrl = `https://api.deezer.com/user/${session!.userId}/history?limit=${HISTORY_PAGE_SIZE}&index=${start}`;
        const res = await fetch(restUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            'Cookie': session!.sessionCookie,
          },
          signal: AbortSignal.timeout(6000),
        });
        if (!res.ok) return null;
        const data = await res.json().catch(() => null);
        return extractTracksFromAnyPayload(data);
      } catch (err: any) {
        console.warn(`[Deezer History REST API error]`, err?.message);
        return null;
      }
    });

    if (restTracks.length > 0) {
      console.log(`[Deezer History] Found ${restTracks.length} tracks via REST API fallback`);
      rawTracks = restTracks;
    }
  }

  const parsed = rawTracks.map(parseDeezerTrackRecord).filter((t): t is DeezerRecentlyPlayedTrack => Boolean(t));

  if (parsed.length > 0) {
    recentlyPlayedCache.set(cleanArl, { data: parsed, timestamp: Date.now() });
    console.log(`[Deezer History] Fetched & cached ${parsed.length} recently played tracks for user #${session.userId}`);
  } else if (cached) {
    return cached.data;
  }

  return parsed;
}

function cleanQueryTerm(str: string): string {
  return (str || '')
    .replace(/[’'"`“”«»]/g, '')
    .replace(/[!¡?¿]/g, ' ')
    .replace(/[()[\]{}]/g, ' ')
    .replace(/[-–—/\\|:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Resolves cache to avoid repeating search queries for tracks
const resolveCache = new Map<string, number>();
const RESOLVE_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Resolves a track's title, artist, and optional ISRC to a Deezer track ID.
 * Employs a multi-tier search (ISRC -> exact fields -> clean query -> title fallback -> artist fallback).
 */
export async function resolveDeezerTrackId(title: string, artist: string, isrc?: string): Promise<number | null> {
  const rawTitle = (title || '').trim();
  const rawArtist = (artist || '').trim();
  const cleanIsrc = (isrc || '').replace(/[- ]/g, '').toUpperCase();

  // Strip remaster/live tags for more resilient matching
  const strippedTitle = rawTitle
    .replace(/\s*\([^)]*(?:remaster|live|mono|stereo|bonus|edit|mix)[^)]*\)/gi, '')
    .replace(/\s*-\s*(?:remaster|live|mono|stereo|bonus|edit|mix).*$/gi, '')
    .trim();

  const cleanTitle = cleanQueryTerm(strippedTitle || rawTitle);
  const cleanArtist = cleanQueryTerm(rawArtist);

  const resolveKey = `${cleanArtist.toLowerCase()}:::${cleanTitle.toLowerCase()}:::${cleanIsrc}`;
  if (resolveCache.has(resolveKey)) {
    return resolveCache.get(resolveKey)!;
  }

  // 1. Direct ISRC lookup
  if (/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(cleanIsrc)) {
    try {
      const isrcUrl = `https://api.deezer.com/track/isrc:${encodeURIComponent(cleanIsrc)}`;
      const res = await fetch(isrcUrl, {
        headers: {
          'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
          'Accept': 'application/json',
        },
      });
      if (res.ok) {
        const item = await res.json();
        if (item && item.id && !item.error) {
          resolveCache.set(resolveKey, item.id);
          return item.id;
        }
      }
    } catch {}
  }

  // 2. Exact field-targeted search: artist:"..." track:"..."
  if (cleanArtist && cleanTitle) {
    try {
      const fieldUrl = `https://api.deezer.com/search?q=artist:"${encodeURIComponent(cleanArtist)}" track:"${encodeURIComponent(cleanTitle)}"&limit=5`;
      const res = await fetch(fieldUrl, {
        headers: {
          'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
          'Accept': 'application/json',
        },
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.data) && data.data.length > 0 && data.data[0]?.id) {
          resolveCache.set(resolveKey, data.data[0].id);
          return data.data[0].id;
        }
      }
    } catch {}
  }

  // 3. Combined general query: "Artist Title"
  if (cleanTitle || cleanArtist) {
    const combinedQuery = `${cleanArtist} ${cleanTitle}`.trim();
    try {
      const generalUrl = `https://api.deezer.com/search?q=${encodeURIComponent(combinedQuery)}&limit=10`;
      const res = await fetch(generalUrl, {
        headers: {
          'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
          'Accept': 'application/json',
        },
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.data) && data.data.length > 0 && data.data[0]?.id) {
          resolveCache.set(resolveKey, data.data[0].id);
          return data.data[0].id;
        }
      }
    } catch {}
  }

  // 4. Track title search with artist verification fallback
  if (cleanTitle) {
    try {
      const trackUrl = `https://api.deezer.com/search?q=track:"${encodeURIComponent(cleanTitle)}"&limit=15`;
      const res = await fetch(trackUrl, {
        headers: {
          'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
          'Accept': 'application/json',
        },
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.data) && data.data.length > 0) {
          const lowerArtist = cleanArtist.toLowerCase();
          const match = data.data.find((item: any) => {
            const itemArtist = (item.artist?.name || '').toLowerCase();
            return !lowerArtist || itemArtist.includes(lowerArtist) || lowerArtist.includes(itemArtist);
          });
          if (match?.id) {
            resolveCache.set(resolveKey, match.id);
            return match.id;
          }
          // If no artist match, take first candidate
          if (data.data[0]?.id) {
            resolveCache.set(resolveKey, data.data[0].id);
            return data.data[0].id;
          }
        }
      }
    } catch {}
  }

  // 5. Artist search fallback: check top artist tracks
  if (cleanArtist) {
    try {
      const artistUrl = `https://api.deezer.com/search?q=artist:"${encodeURIComponent(cleanArtist)}"&limit=25`;
      const res = await fetch(artistUrl, {
        headers: {
          'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
          'Accept': 'application/json',
        },
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.data) && data.data.length > 0) {
          const lowerTitle = cleanTitle.toLowerCase();
          const match = data.data.find((item: any) => {
            const itemTitle = (item.title || item.title_short || '').toLowerCase();
            return lowerTitle && (itemTitle.includes(lowerTitle) || lowerTitle.includes(itemTitle));
          });
          if (match?.id) {
            resolveCache.set(resolveKey, match.id);
            return match.id;
          }
        }
      }
    } catch {}
  }

  return null;
}

// In-memory audio cache for decrypted track buffers (enables instant seeking & Range requests)
const audioStreamCache = new Map<string, { buffer: Buffer; mime: string; timestamp: number }>();
const AUDIO_STREAM_TTL_MS = 60 * 60 * 1000; // 1 hour

// In-flight download deduplication: ensures multiple simultaneous requests for the same track share a single download
const inFlightDownloads = new Map<string, Promise<{ buffer: Buffer; mime: string }>>();

export interface DeezerAudioStreamResult {
  stream?: ReadableStream<Uint8Array>;
  buffer?: Buffer;
  mime: string;
  total: number;
}

function getBlowfishKey(trackId: string | number): Buffer {
  const SECRET = 'g4el58wc0zvf9na1';
  const idMd5 = crypto.createHash('md5').update(String(trackId)).digest('hex');
  const keyBuf = Buffer.alloc(16);
  for (let i = 0; i < 16; i++) {
    keyBuf[i] = idMd5.charCodeAt(i) ^ idMd5.charCodeAt(i + 16) ^ SECRET.charCodeAt(i);
  }
  return keyBuf;
}

function decryptDeezerBuffer(encryptedBuf: Buffer, trackId: string | number): Buffer {
  const bfKey = getBlowfishKey(trackId);
  const iv = Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07]);
  const chunkSize = 2048;
  const total = encryptedBuf.length;
  const chunks: Buffer[] = [];
  let chunkIdx = 0;

  for (let offset = 0; offset < total; offset += chunkSize) {
    const end = Math.min(offset + chunkSize, total);
    let chunk = encryptedBuf.subarray(offset, end);

    // Every 3rd chunk (chunkIdx % 3 === 0) of full size 2048 is encrypted with Blowfish-CBC
    if (chunkIdx % 3 === 0 && chunk.length === chunkSize) {
      try {
        const decipher = crypto.createDecipheriv('bf-cbc', bfKey, iv);
        decipher.setAutoPadding(false);
        chunk = Buffer.concat([decipher.update(chunk), decipher.final()]);
      } catch (e) {
        console.warn(`[Deezer Blowfish decrypt warning at chunk ${chunkIdx}]`, e);
      }
    }

    chunks.push(chunk);
    chunkIdx++;
  }
  return Buffer.concat(chunks);
}

/**
 * Creates a streaming TransformStream that decrypts Deezer Blowfish chunks on the fly.
 * Chunks are emitted downstream to the browser in real-time, while simultaneously
 * accumulating the full decrypted buffer in memory for instant seeking cache.
 */
export function createDeezerDecryptStream(
  trackId: string | number,
  isEncrypted: boolean,
  onComplete?: (buf: Buffer) => void
) {
  const bfKey = getBlowfishKey(trackId);
  const iv = Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07]);
  const chunkSize = 2048;

  let bufferQueue = Buffer.alloc(0);
  let chunkIdx = 0;
  const accumulated: Buffer[] = [];

  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bufferQueue = Buffer.concat([bufferQueue, Buffer.from(chunk)]);

      while (bufferQueue.length >= chunkSize) {
        let block = bufferQueue.subarray(0, chunkSize);
        bufferQueue = bufferQueue.subarray(chunkSize);

        if (isEncrypted && chunkIdx % 3 === 0) {
          try {
            const decipher = crypto.createDecipheriv('bf-cbc', bfKey, iv);
            decipher.setAutoPadding(false);
            block = Buffer.concat([decipher.update(block), decipher.final()]);
          } catch (e) {
            console.warn(`[Blowfish stream decrypt error at chunk ${chunkIdx}]`, e);
          }
        }

        accumulated.push(block);
        controller.enqueue(new Uint8Array(block));
        chunkIdx++;
      }
    },
    flush(controller) {
      if (bufferQueue.length > 0) {
        // Remainder chunks (< 2048 bytes) are never encrypted
        accumulated.push(bufferQueue);
        controller.enqueue(new Uint8Array(bufferQueue));
        bufferQueue = Buffer.alloc(0);
      }
      if (onComplete) {
        try {
          const full = Buffer.concat(accumulated);
          onComplete(full);
        } catch (err) {
          console.warn('[Stream onComplete callback error]', err);
        }
      }
    },
  });
}

export function detectAudioMime(buf: Buffer, fallback = 'audio/mpeg'): string {
  if (!buf || buf.length < 4) return fallback;
  const magic = buf.subarray(0, 4).toString('ascii');
  if (magic === 'fLaC') return 'audio/flac';
  if (magic === 'OggS') return 'audio/ogg';
  if (magic === 'RIFF') return 'audio/wav';
  if (buf.length > 8 && buf.subarray(4, 8).toString('ascii') === 'ftyp') return 'audio/mp4';
  if (magic.startsWith('ID3') || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  return fallback;
}

/**
 * Downloads and decrypts the audio stream for a Deezer track using the subscriber's ARL.
 * Supports ultra-fast real-time streaming decryption (sub-second first audio byte)
 * as well as full buffer caching for seamless scrubbing.
 */
export async function getDecryptedTrackStream(
  trackId: string | number,
  arl?: string,
  options?: { preferBuffer?: boolean; background?: boolean }
): Promise<DeezerAudioStreamResult> {
  const cleanId = String(trackId).replace(/^deezer-/, '');
  const cleanArl = (arl || '').trim();
  const cacheKey = `${cleanId}:${cleanArl ? 'sub' : 'free'}`;

  // 1. Check in-memory audio cache
  const cached = audioStreamCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < AUDIO_STREAM_TTL_MS) {
    return { buffer: cached.buffer, mime: cached.mime, total: cached.buffer.length };
  }

  // 2. If caller needs full buffer (e.g. seeking or background prewarm) and a download is in-flight, await it
  if (options?.preferBuffer) {
    const inFlight = inFlightDownloads.get(cacheKey);
    if (inFlight) {
      console.log(`[Deezer Stream] Awaiting in-flight buffer download for #${cleanId}...`);
      const res = await inFlight;
      return { buffer: res.buffer, mime: res.mime, total: res.buffer.length };
    }
  }

  let mediaUrl = '';
  let isEncrypted = false;
  let mime = 'audio/mpeg';

  if (cleanArl) {
    try {
      // 3. Fast user session lookup (cached in memory - 0ms!)
      let session = await getDeezerUserSession(cleanArl);

      if (session && session.licenseToken) {
        // Query song data with session cookies & api token
        const fetchSongData = async (sess: DeezerUserSession) => {
          const songUrl = `https://www.deezer.com/ajax/gw-light.php?method=song.getData&api_version=1.0&api_token=${encodeURIComponent(sess.apiToken)}&input=3`;
          return fetch(songUrl, {
            method: 'POST',
            headers: {
              'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
              'Content-Type': 'application/json',
              'Cookie': sess.sessionCookie,
            },
            body: JSON.stringify({ sng_id: String(cleanId), SNG_ID: String(cleanId) }),
          });
        };

        let sRes = await fetchSongData(session);
        let sData = sRes.ok ? await sRes.json().catch(() => null) : null;

        // If CSRF or session expired, refresh session once and retry
        if (!sData || (sData?.error && Object.keys(sData.error).length > 0)) {
          console.log(`[Deezer Stream] song.getData reported issue, refreshing user session...`);
          const refreshed = await getDeezerUserSession(cleanArl, true);
          if (refreshed) {
            session = refreshed;
            sRes = await fetchSongData(session);
            sData = sRes.ok ? await sRes.json().catch(() => null) : null;
          }
        }

        if (sData) {
          const trackToken = sData?.results?.TRACK_TOKEN || sData?.results?.track_token || sData?.results?.DATA?.TRACK_TOKEN || '';
          const fallbackDirectMedia = sData?.results?.MEDIA?.[0]?.HREF || sData?.results?.PREVIEW || '';

          // 4. Request audio stream CDN URL
          if (session.licenseToken && trackToken) {
            for (const targetFormat of ['MP3_320', 'MP3_128', 'FLAC']) {
              if (mediaUrl) break;
              try {
                const mRes = await fetch('https://media.deezer.com/v1/get_url', {
                  method: 'POST',
                  headers: {
                    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                    'Content-Type': 'application/json',
                  },
                  body: JSON.stringify({
                    license_token: session.licenseToken,
                    media: [
                      {
                        type: 'FULL',
                        formats: [{ cipher: 'BF_CBC_STRIPE', format: targetFormat }],
                      },
                    ],
                    track_tokens: [trackToken],
                  }),
                });

                if (mRes.ok) {
                  const mData = await mRes.json();
                  const mediaObj = mData?.data?.[0]?.media?.[0];
                  const sources = mediaObj?.sources;
                  if (sources && sources.length > 0 && sources[0]?.url) {
                    mediaUrl = sources[0].url;
                    const cipherType = typeof mediaObj?.cipher === 'object' ? mediaObj?.cipher?.type : mediaObj?.cipher;
                    isEncrypted = cipherType === 'BF_CBC_STRIPE' || Boolean(mediaObj?.cipher);
                    mime = mediaObj?.format === 'FLAC' ? 'audio/flac' : 'audio/mpeg';
                    console.log(`[Deezer Stream] Resolved CDN URL for ID #${cleanId} (${targetFormat}), cipher: ${cipherType}`);
                    break;
                  }
                }
              } catch (fmtErr: any) {
                console.warn(`[Deezer Stream] Format ${targetFormat} attempt error:`, fmtErr?.message);
              }
            }
          }

          // Fallback to direct media from song.getData
          if (!mediaUrl && fallbackDirectMedia) {
            console.log(`[Deezer Stream] Using fallback direct media from song.getData`);
            mediaUrl = fallbackDirectMedia;
            isEncrypted = false;
            mime = 'audio/mpeg';
          }
        }
      }
    } catch (err: any) {
      console.warn('[Deezer subscriber stream lookup error]', err?.message);
    }
  }

  // 5. Connect to CDN
  if (mediaUrl) {
    try {
      console.log(`[Deezer Stream] Connecting to CDN for #${cleanId}...`);
      const audioRes = await fetch(mediaUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        },
      });

      if (audioRes.ok && audioRes.body) {
        const total = parseInt(audioRes.headers.get('content-length') || '0', 10);

        // A) Background buffering or preferBuffer mode: download full buffer
        if (options?.preferBuffer || options?.background) {
          const arrayBuf = await audioRes.arrayBuffer();
          const rawBuf = Buffer.from(arrayBuf);
          const finalBuf = isEncrypted ? decryptDeezerBuffer(rawBuf, cleanId) : rawBuf;
          const detectedMime = detectAudioMime(finalBuf, mime);
          audioStreamCache.set(cacheKey, { buffer: finalBuf, mime: detectedMime, timestamp: Date.now() });
          console.log(`[Deezer Stream] Full buffer cached for #${cleanId} (${finalBuf.length} bytes)`);
          return { buffer: finalBuf, mime: detectedMime, total: finalBuf.length };
        }

        // B) Ultra-fast live streaming decryption: stream first byte immediately to browser!
        let resolveInFlight: ((val: { buffer: Buffer; mime: string }) => void) | null = null;
        const inFlightPromise = new Promise<{ buffer: Buffer; mime: string }>((resolve) => {
          resolveInFlight = resolve;
        });
        inFlightDownloads.set(cacheKey, inFlightPromise);

        const decryptStream = createDeezerDecryptStream(cleanId, isEncrypted, (fullBuf) => {
          const detectedMime = detectAudioMime(fullBuf, mime);
          audioStreamCache.set(cacheKey, { buffer: fullBuf, mime: detectedMime, timestamp: Date.now() });
          if (audioStreamCache.size > 25) {
            const oldestKey = audioStreamCache.keys().next().value;
            if (oldestKey) audioStreamCache.delete(oldestKey);
          }
          if (resolveInFlight) resolveInFlight({ buffer: fullBuf, mime: detectedMime });
          inFlightDownloads.delete(cacheKey);
          console.log(`[Deezer Stream] Live streaming completed & cached in background for #${cleanId} (${fullBuf.length} bytes)`);
        });

        const stream = (audioRes.body as any).pipeThrough(decryptStream);
        return { stream, mime, total };
      }
    } catch (cdnErr: any) {
      console.warn('[Deezer Stream] CDN fetch error, checking preview fallback:', cdnErr?.message);
    }
  }

  // 6. Public preview fallback
  try {
    console.log(`[Deezer Stream] Fallback to public api.deezer.com/track/${cleanId}`);
    const pRes = await fetch(`https://api.deezer.com/track/${cleanId}`, {
      headers: {
        'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
        'Accept': 'application/json',
      },
    });
    if (pRes.ok) {
      const pData = await pRes.json();
      if (pData?.preview) {
        const previewRes = await fetch(pData.preview, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          },
        });
        if (previewRes.ok) {
          const arrayBuf = await previewRes.arrayBuffer();
          const finalBuf = Buffer.from(arrayBuf);
          const detectedMime = detectAudioMime(finalBuf, 'audio/mpeg');
          audioStreamCache.set(cacheKey, { buffer: finalBuf, mime: detectedMime, timestamp: Date.now() });
          return { buffer: finalBuf, mime: detectedMime, total: finalBuf.length };
        }
      }
    }
  } catch (err: any) {
    console.warn('[Deezer preview fetch error]', err?.message);
  }

  throw new Error(`Unable to resolve Deezer audio stream for track ID #${cleanId}`);
}
