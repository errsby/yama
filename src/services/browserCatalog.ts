import type {
  DiscogsReleaseSummary,
  GroupedAlbum,
  HybridSearchResponse,
  MbReleaseSummary,
  UnifiedArtistSummary,
  UnifiedReleaseSummary,
  UnifiedTrackSummary,
} from '../types';
import { groupRawReleases } from '../utils';
import {
  buildArtistSocialLinks,
  fetchWikipediaSummaryByTitle,
  fetchWikidataEnrichment,
  normalizeWikiTitle,
  parseMusicBrainzRichArtist,
  pickBestMusicBrainzArtist,
  resolveWikipediaArtistSummary,
  type ArtistProfileData,
  type ArtistSocialLink,
} from './artistProfileShared';

export type BrowserArtistSocialLink = ArtistSocialLink;
export type BrowserArtistProfileData = ArtistProfileData;

export interface BrowserSuggestedProject {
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

export interface BrowserReleaseTrack {
  title: string;
  artist: string;
  album: string;
  year: number;
  format: string;
  catalog_no: string;
  barcode: string;
  mbid: string;
  isrc: string;
  length: number;
  bpm: number;
  key: string;
  cover_url?: string;
  preview?: string;
}

export interface BrowserReleaseDetail {
  id: number | string;
  title: string;
  artist: string;
  year: number;
  format: string;
  catalog_no: string;
  barcode: string;
  label: string;
  cover_url: string;
  tracks: BrowserReleaseTrack[];
}

export interface BrowserDiscoverArtistSummary {
  id: number;
  name: string;
  thumb: string;
  nb_album: number;
}

export interface BrowserDiscoverReleaseSummary {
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

export interface BrowserDiscoverTrackSummary {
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

export interface BrowserDiscoverArtistDetails {
  id: number;
  name: string;
  picture: string;
  nb_album: number;
  nb_fan: number;
  topTracks: BrowserDiscoverTrackSummary[];
  albums: BrowserDiscoverReleaseSummary[];
}

export interface BrowserEnrichedTrackMetadata {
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
}

export interface BrowserResolvedShareLinks {
  universal?: string;
  spotify?: string;
  apple?: string;
  deezer?: string;
  ytmusic?: string;
  youtube?: string;
  discogs?: string;
  musicbrainz?: string;
  tidal?: string;
  amazon?: string;
  isDirect: boolean;
}

const CACHE_TTL_MS = 1000 * 60 * 30;
const apiCache = new Map<string, { data: unknown; timestamp: number }>();

function getCached<T>(key: string): T | null {
  const hit = apiCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.timestamp > CACHE_TTL_MS) {
    apiCache.delete(key);
    return null;
  }
  return hit.data as T;
}

function setCached(key: string, data: unknown) {
  apiCache.set(key, { data, timestamp: Date.now() });
  if (apiCache.size > 300) {
    const oldest = apiCache.keys().next().value;
    if (oldest) apiCache.delete(oldest);
  }
}

// ==========================================
// 1. Deezer JSONP Client (Bypasses Browser CORS)
// ==========================================

let jsonpCounter = 0;

/**
 * Queries api.deezer.com via JSONP (<script> tag) because Deezer's public API
 * omits Access-Control-Allow-Origin headers for browser fetch requests.
 */
export function deezerJsonp<T = any>(pathOrUrl: string, opts?: { skipCache?: boolean; timeoutMs?: number }): Promise<T> {
  if (typeof document === 'undefined') {
    return Promise.reject(new Error('JSONP requires a browser DOM'));
  }

  const baseUrl = pathOrUrl.startsWith('http')
    ? pathOrUrl
    : `https://api.deezer.com${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;

  if (!opts?.skipCache) {
    const cached = getCached<T>(`dz:${baseUrl}`);
    if (cached !== null) return Promise.resolve(cached);
  }

  return new Promise<T>((resolve, reject) => {
    const cbName = `__fmsort_dz_${++jsonpCounter}_${Math.random().toString(36).slice(2, 8)}`;
    const sep = baseUrl.includes('?') ? '&' : '?';
    // Avoid sending output=jsonp twice if baseUrl comes from Deezer pagination `next` link
    const cleaned = baseUrl
      .replace(/([?&])output=jsonp(&|$)/, '$1')
      .replace(/([?&])callback=[^&]*(&|$)/, '$1')
      .replace(/[?&]$/, '');
    const cleanSep = cleaned.includes('?') ? '&' : '?';
    const scriptUrl = `${cleaned}${cleanSep}output=jsonp&callback=${cbName}`;

    const script = document.createElement('script');
    let settled = false;
    const timeoutMs = opts?.timeoutMs ?? 8500;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      try {
        delete (window as unknown as Record<string, unknown>)[cbName];
      } catch {
        (window as unknown as Record<string, unknown>)[cbName] = undefined;
      }
      if (script.parentNode) {
        script.parentNode.removeChild(script);
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Deezer JSONP timeout: ${baseUrl}`));
    }, timeoutMs);

    (window as unknown as Record<string, unknown>)[cbName] = (data: T) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (!opts?.skipCache && data && !(data as any).error) {
        setCached(`dz:${baseUrl}`, data);
      }
      resolve(data);
    };

    script.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Deezer JSONP load error: ${baseUrl}`));
    };

    script.src = scriptUrl;
    script.async = true;
    (document.head || document.body || document.documentElement).appendChild(script);
  });
}

export async function browserSearchDeezerArtists(query: string): Promise<BrowserDiscoverArtistSummary[]> {
  const cleanQ = query.trim();
  if (!cleanQ) return [];
  try {
    const json = await deezerJsonp<any>(`/search/artist?q=${encodeURIComponent(cleanQ)}&limit=6`);
    if (!json || !Array.isArray(json.data)) return [];
    return json.data.map((item: any) => ({
      id: item.id,
      name: item.name || 'Unknown Artist',
      thumb: item.picture_small || item.picture_medium || '',
      nb_album: item.nb_album || 0,
    }));
  } catch {
    return [];
  }
}

export async function browserSearchDeezerTracks(query: string): Promise<BrowserDiscoverTrackSummary[]> {
  const q = query.trim();
  if (!q) return [];

  const cleanIsrc = q.replace(/[- ]/g, '').toUpperCase();
  if (/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(cleanIsrc)) {
    try {
      const t = await deezerJsonp<any>(`/track/isrc:${encodeURIComponent(cleanIsrc)}`);
      if (t && t.id && !t.error) {
        return [{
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
        }];
      }
    } catch {}
  }

  try {
    const data = await deezerJsonp<any>(`/search/track?q=${encodeURIComponent(q)}&limit=25`);
    if (!data || !Array.isArray(data.data)) return [];
    return data.data.map((t: any) => ({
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
  } catch {
    return [];
  }
}

export async function browserSearchDeezerReleases(query: string): Promise<BrowserDiscoverReleaseSummary[]> {
  const cleanQ = query.trim();
  if (!cleanQ) return [];

  const isrcClean = cleanQ.replace(/[- ]/g, '').toUpperCase();
  if (/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrcClean)) {
    try {
      const t = await deezerJsonp<any>(`/track/isrc:${encodeURIComponent(isrcClean)}`);
      if (t && t.album && t.album.id) {
        return [{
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
        }];
      }
    } catch {}
  }

  try {
    const json = await deezerJsonp<any>(`/search/album?q=${encodeURIComponent(cleanQ)}&limit=25`);
    if (!json || !Array.isArray(json.data)) return [];
    return json.data.map((item: any) => ({
      id: item.id,
      title: item.title || 'Untitled',
      artist: item.artist?.name || 'Unknown Artist',
      year: 0,
      format: 'Digital Release',
      catalog_no: '—',
      barcode: '—',
      country: '',
      label: '',
      thumb: item.cover_small || item.cover_medium || '',
      track_count: item.nb_tracks || 0,
    }));
  } catch {
    return [];
  }
}

export async function browserGetDeezerArtistDetails(artistId: number | string): Promise<BrowserDiscoverArtistDetails | null> {
  const id = String(artistId).trim();
  const cacheKey = `dz-artist-detail:${id}`;
  const cached = getCached<BrowserDiscoverArtistDetails>(cacheKey);
  if (cached) return cached;

  try {
    const [artistData, topData] = await Promise.all([
      deezerJsonp<any>(`/artist/${id}`).catch(() => ({})),
      deezerJsonp<any>(`/artist/${id}/top?limit=30`).catch(() => ({ data: [] })),
    ]);

    if (!artistData || artistData.error || !artistData.id) return null;

    const allAlbumsData: any[] = [];
    let nextUrl: string | null = `/artist/${id}/albums?limit=100`;
    let pageCount = 0;
    while (nextUrl && pageCount < 6) {
      pageCount++;
      try {
        const albJson: { data?: any[]; next?: string } | null = await deezerJsonp(nextUrl);
        if (Array.isArray(albJson?.data)) {
          allAlbumsData.push(...albJson.data);
        }
        nextUrl = albJson?.next || null;
      } catch {
        break;
      }
    }

    const topTracks: BrowserDiscoverTrackSummary[] = (topData?.data || []).map((t: any) => ({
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

    const albums: BrowserDiscoverReleaseSummary[] = allAlbumsData.map((item: any) => {
      let year = 0;
      if (item.release_date) {
        const match = String(item.release_date).match(/^(\d{4})/);
        if (match && match[1]) year = parseInt(match[1], 10);
      }
      return {
        id: item.id,
        title: item.title || 'Untitled',
        artist: artistData.name || 'Unknown Artist',
        year,
        format: item.record_type ? String(item.record_type).toUpperCase() : 'Album',
        catalog_no: '—',
        barcode: '—',
        country: '',
        label: '',
        thumb: item.cover_medium || item.cover_small || '',
        track_count: item.nb_tracks || 0,
      };
    });

    const result: BrowserDiscoverArtistDetails = {
      id: Number(id),
      name: artistData.name || 'Unknown Artist',
      picture: artistData.picture_big || artistData.picture_medium || artistData.picture || '',
      nb_album: artistData.nb_album || albums.length,
      nb_fan: artistData.nb_fan || 0,
      topTracks,
      albums,
    };

    setCached(cacheKey, result);
    return result;
  } catch {
    return null;
  }
}

export async function browserGetDeezerReleaseDetails(albumId: string | number): Promise<BrowserReleaseDetail> {
  const cacheKey = `dz-album-detail:${albumId}`;
  const cached = getCached<BrowserReleaseDetail>(cacheKey);
  if (cached) return cached;

  const data = await deezerJsonp<any>(`/album/${albumId}`);
  if (!data || data.error) {
    throw new Error(`Deezer album error: ${data?.error?.message || 'Not found'}`);
  }

  const albumTitle = data.title || 'Untitled';
  const albumArtist = data.artist?.name || 'Unknown Artist';
  let year = 0;
  if (data.release_date) {
    const match = String(data.release_date).match(/^(\d{4})/);
    if (match && match[1]) year = parseInt(match[1], 10);
  }

  const barcode = data.upc || '—';
  const label = data.label || '';
  const coverUrl = data.cover_medium || data.cover_big || data.cover_small || '';
  const tracklist: any[] = data.tracks?.data || [];

  // Enrich ISRCs in small batches of 6 via JSONP
  const trackIsrcMap = new Map<number, string>();
  const batchSize = 6;
  for (let i = 0; i < tracklist.length; i += batchSize) {
    const batch = tracklist.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (tr: any) => {
        if (tr.isrc) {
          trackIsrcMap.set(tr.id, tr.isrc);
          return;
        }
        try {
          const tData = await deezerJsonp<any>(`/track/${tr.id}`);
          if (tData?.isrc) trackIsrcMap.set(tr.id, tData.isrc);
        } catch {}
      })
    );
  }

  const tracks: BrowserReleaseTrack[] = tracklist.map((tr: any) => ({
    title: tr.title || tr.title_short || 'Untitled Track',
    artist: tr.artist?.name || albumArtist,
    album: albumTitle,
    year,
    format: 'Digital',
    catalog_no: '—',
    barcode,
    mbid: `deezer-${tr.id}`,
    isrc: trackIsrcMap.get(tr.id) || tr.isrc || '—',
    length: tr.duration || 0,
    bpm: tr.bpm || 0,
    key: '',
    cover_url: coverUrl,
    preview: tr.preview || '',
  }));

  const detail: BrowserReleaseDetail = {
    id: data.id,
    title: albumTitle,
    artist: albumArtist,
    year,
    format: 'Digital Album',
    catalog_no: '—',
    barcode,
    label,
    cover_url: coverUrl,
    tracks,
  };

  setCached(cacheKey, detail);
  return detail;
}

export async function browserGetDeezerTrackPreview(trackId: string | number): Promise<string | null> {
  const cleanId = String(trackId).replace(/^deezer-/, '').trim();
  if (!cleanId) return null;
  try {
    // Always skip cache so expiring signed preview URLs are fresh
    const tData = await deezerJsonp<any>(`/track/${cleanId}`, { skipCache: true });
    return tData?.preview || null;
  } catch {
    return null;
  }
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

export async function browserResolveDeezerTrackId(
  title: string,
  artist: string,
  isrc?: string
): Promise<number | null> {
  const rawTitle = (title || '').trim();
  const rawArtist = (artist || '').trim();
  const cleanIsrc = (isrc || '').replace(/[- ]/g, '').toUpperCase();

  const strippedTitle = rawTitle
    .replace(/\s*\([^)]*(?:remaster|live|mono|stereo|bonus|edit|mix)[^)]*\)/gi, '')
    .replace(/\s*-\s*(?:remaster|live|mono|stereo|bonus|edit|mix).*$/gi, '')
    .trim();

  const cleanTitle = cleanQueryTerm(strippedTitle || rawTitle);
  const cleanArtist = cleanQueryTerm(rawArtist);

  const resolveKey = `resolve:${cleanArtist.toLowerCase()}:::${cleanTitle.toLowerCase()}:::${cleanIsrc}`;
  const cached = getCached<number>(resolveKey);
  if (cached !== null) return cached;

  // 1. Direct ISRC lookup
  if (/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(cleanIsrc)) {
    try {
      const item = await deezerJsonp<any>(`/track/isrc:${encodeURIComponent(cleanIsrc)}`);
      if (item && item.id && !item.error) {
        setCached(resolveKey, item.id);
        return item.id;
      }
    } catch {}
  }

  // 2. Exact field-targeted search
  if (cleanArtist && cleanTitle) {
    try {
      const data = await deezerJsonp<any>(
        `/search?q=artist:"${encodeURIComponent(cleanArtist)}" track:"${encodeURIComponent(cleanTitle)}"&limit=5`
      );
      if (Array.isArray(data?.data) && data.data[0]?.id) {
        setCached(resolveKey, data.data[0].id);
        return data.data[0].id;
      }
    } catch {}
  }

  // 3. Combined query
  if (cleanTitle || cleanArtist) {
    try {
      const combined = `${cleanArtist} ${cleanTitle}`.trim();
      const data = await deezerJsonp<any>(`/search?q=${encodeURIComponent(combined)}&limit=10`);
      if (Array.isArray(data?.data) && data.data[0]?.id) {
        setCached(resolveKey, data.data[0].id);
        return data.data[0].id;
      }
    } catch {}
  }

  // 4. Track title with artist verification fallback
  if (cleanTitle) {
    try {
      const data = await deezerJsonp<any>(`/search?q=track:"${encodeURIComponent(cleanTitle)}"&limit=15`);
      if (Array.isArray(data?.data) && data.data.length > 0) {
        const lowerArtist = cleanArtist.toLowerCase();
        const match = data.data.find((item: any) => {
          const itemArtist = (item.artist?.name || '').toLowerCase();
          return !lowerArtist || itemArtist.includes(lowerArtist) || lowerArtist.includes(itemArtist);
        });
        if (match?.id) {
          setCached(resolveKey, match.id);
          return match.id;
        }
        if (data.data[0]?.id) {
          setCached(resolveKey, data.data[0].id);
          return data.data[0].id;
        }
      }
    } catch {}
  }

  // 5. Artist search fallback
  if (cleanArtist) {
    try {
      const data = await deezerJsonp<any>(`/search?q=artist:"${encodeURIComponent(cleanArtist)}"&limit=25`);
      if (Array.isArray(data?.data) && data.data.length > 0) {
        const lowerTitle = cleanTitle.toLowerCase();
        const match = data.data.find((item: any) => {
          const itemTitle = (item.title || item.title_short || '').toLowerCase();
          return lowerTitle && (itemTitle.includes(lowerTitle) || lowerTitle.includes(itemTitle));
        });
        if (match?.id) {
          setCached(resolveKey, match.id);
          return match.id;
        }
      }
    } catch {}
  }

  return null;
}

export async function browserLookupIsrc(artist: string, title: string): Promise<string> {
  const cleanArtist = (artist || '').replace(/\s\(\d+\)$/, '').trim();
  const cleanTitle = (title || '')
    .replace(/\s\([^)]*mix[^)]*\)/i, '')
    .replace(/\s\(feat\..*?\)/i, '')
    .replace(/^\d+[\s.-]+/, '')
    .trim();
  const q = `${cleanArtist} ${cleanTitle}`.trim();
  if (!q) return '—';

  const cacheKey = `isrc:${q.toLowerCase()}`;
  const cached = getCached<string>(cacheKey);
  if (cached) return cached;

  try {
    const sData = await deezerJsonp<any>(`/search?q=${encodeURIComponent(q)}&limit=1`);
    const top = sData?.data?.[0];
    if (!top?.id) return '—';

    const tData = await deezerJsonp<any>(`/track/${top.id}`);
    const isrc = (tData?.isrc || '').trim() || '—';
    if (isrc !== '—') setCached(cacheKey, isrc);
    return isrc;
  } catch {
    return '—';
  }
}

export async function browserLookupFullTrackMetadata(
  artist: string,
  title: string,
  album?: string
): Promise<BrowserEnrichedTrackMetadata | null> {
  const cleanArtist = (artist || '').replace(/\s\(\d+\)$/, '').trim();
  const cleanTitle = (title || '')
    .replace(/\s\([^)]*mix[^)]*\)/i, '')
    .replace(/\s\(feat\..*?\)/i, '')
    .replace(/^\d+[\s.-]+/, '')
    .trim();
  const q = `${cleanArtist} ${cleanTitle}`.trim();
  if (!q) return null;

  try {
    const sData = await deezerJsonp<any>(`/search?q=${encodeURIComponent(q)}&limit=1`);
    const topHit = sData?.data?.[0];
    if (!topHit?.id) return null;

    const tData = await deezerJsonp<any>(`/track/${topHit.id}`);
    if (!tData || tData.error) return null;

    let barcode: string | undefined;
    let albumReleaseYear: number | undefined;

    if (tData.album?.id) {
      try {
        const aData = await deezerJsonp<any>(`/album/${tData.album.id}`);
        barcode = aData?.upc || undefined;
        if (aData?.release_date) {
          const yr = parseInt(String(aData.release_date).slice(0, 4), 10);
          if (!isNaN(yr)) albumReleaseYear = yr;
        }
      } catch {}
    }

    const releaseDate = tData.release_date || '';
    const dateYear = releaseDate ? parseInt(String(releaseDate).slice(0, 4), 10) : undefined;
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
      isrc: tData.isrc && String(tData.isrc).trim() !== '' ? String(tData.isrc).trim() : undefined,
      bpm: tData.bpm && tData.bpm > 0 ? tData.bpm : undefined,
      duration: tData.duration && tData.duration > 0 ? tData.duration : undefined,
      cover_url: coverUrl,
      barcode,
      format: 'Digital',
      deezerId: topHit.id,
    };
  } catch {
    return null;
  }
}

export async function browserGetArtistSuggestedProjects(artistName: string): Promise<BrowserSuggestedProject[]> {
  const cleanQ = (artistName || '').trim();
  if (!cleanQ) return [];

  const cacheKey = `artist_projects:${cleanQ.toLowerCase()}`;
  const cached = getCached<BrowserSuggestedProject[]>(cacheKey);
  if (cached) return cached;

  const projects: BrowserSuggestedProject[] = [];
  const seenTitles = new Set<string>();
  const normKey = (str: string) => str.toLowerCase().replace(/[^a-z0-9]/g, '');

  try {
    let artistId: number | null = null;
    let canonicalArtistName = cleanQ;

    let aJson = await deezerJsonp<any>(`/search/artist?q="${encodeURIComponent(cleanQ)}"&limit=5`).catch(() => null);
    if (Array.isArray(aJson?.data) && aJson.data.length > 0) {
      const match = aJson.data.find((a: any) => String(a.name).toLowerCase() === cleanQ.toLowerCase()) || aJson.data[0];
      if (match) {
        artistId = match.id;
        canonicalArtistName = match.name;
      }
    }

    if (!artistId) {
      aJson = await deezerJsonp<any>(`/search/artist?q=${encodeURIComponent(cleanQ)}&limit=5`).catch(() => null);
      if (Array.isArray(aJson?.data) && aJson.data.length > 0) {
        const match = aJson.data.find((a: any) => String(a.name).toLowerCase() === cleanQ.toLowerCase()) || aJson.data[0];
        if (match) {
          artistId = match.id;
          canonicalArtistName = match.name;
        }
      }
    }

    if (artistId) {
      const albJson = await deezerJsonp<any>(`/artist/${artistId}/albums?limit=50`).catch(() => null);
      if (Array.isArray(albJson?.data)) {
        for (const item of albJson.data) {
          const rawTitle = String(item.title || '').trim();
          if (!rawTitle) continue;
          const nKey = normKey(rawTitle);
          if (seenTitles.has(nKey)) continue;
          seenTitles.add(nKey);

          const year = item.release_date ? parseInt(String(item.release_date).slice(0, 4), 10) || 0 : 0;
          projects.push({
            id: item.id,
            source: 'deezer',
            title: rawTitle,
            artist: canonicalArtistName,
            year,
            release_date: item.release_date || '',
            record_type: String(item.record_type || 'album').toLowerCase(),
            cover_url: item.cover_xl || item.cover_big || item.cover_medium || item.cover_small || '',
            thumb: item.cover_medium || item.cover_small || '',
            track_count: item.nb_tracks || 0,
          });
        }
      }
    }

    if (projects.length === 0) {
      const rels = await browserSearchDeezerReleases(cleanQ).catch(() => []);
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

    setCached(cacheKey, projects);
    return projects;
  } catch {
    return [];
  }
}

// ==========================================
// 2. MusicBrainz Browser Client (CORS *)
// ==========================================

const mbQueue: { url: string; resolve: (val: any) => void; reject: (err: any) => void }[] = [];
let mbProcessing = false;
let mbLastReq = 0;

async function processMbQueue() {
  if (mbProcessing || mbQueue.length === 0) return;
  mbProcessing = true;

  while (mbQueue.length > 0) {
    const item = mbQueue.shift();
    if (!item) break;

    const elapsed = Date.now() - mbLastReq;
    if (elapsed < 1100) {
      await new Promise(r => setTimeout(r, 1100 - elapsed));
    }

    try {
      mbLastReq = Date.now();
      const res = await fetch(item.url, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`MusicBrainz HTTP ${res.status}`);
      const json = await res.json();
      setCached(`mb:${item.url}`, json);
      item.resolve(json);
    } catch (err) {
      item.reject(err);
    }
  }

  mbProcessing = false;
}

function fetchMbRateLimited<T = any>(url: string): Promise<T> {
  const cached = getCached<T>(`mb:${url}`);
  if (cached !== null) return Promise.resolve(cached);

  return new Promise<T>((resolve, reject) => {
    mbQueue.push({ url, resolve, reject });
    processMbQueue();
  });
}

export async function browserSearchMusicBrainzReleases(query: string): Promise<MbReleaseSummary[]> {
  const cleanQ = query.trim();
  if (!cleanQ) return [];

  const isBarcode = /^\d{8,14}$/.test(cleanQ);
  const mbQuery = isBarcode ? `barcode:${cleanQ}` : cleanQ;
  const url = `https://musicbrainz.org/ws/2/release/?query=${encodeURIComponent(mbQuery)}&fmt=json&limit=25`;
  const data = await fetchMbRateLimited<any>(url);
  if (!data || !Array.isArray(data.releases)) return [];

  return data.releases.map((r: any) => {
    const artist = (r['artist-credit'] || [])
      .map((ac: any) => ac.name + (ac.joinphrase || ''))
      .join('');
    let year = 0;
    if (r.date) {
      const m = String(r.date).match(/^(\d{4})/);
      if (m && m[1]) year = parseInt(m[1], 10);
    }
    const firstMedia = r.media?.[0];
    const format = firstMedia?.format || (r.media?.length ? `${r.media.length}x Media` : 'Release');
    let catalog_no = '—';
    let label = '';
    const labelInfo = r['label-info-list']?.[0];
    if (labelInfo) {
      if (labelInfo['catalog-number']) catalog_no = labelInfo['catalog-number'];
      if (labelInfo.label?.name) label = labelInfo.label.name;
    }

    return {
      id: r.id,
      title: r.title || 'Untitled',
      artist: artist || 'Unknown Artist',
      year,
      format,
      catalog_no,
      barcode: r.barcode || '—',
      country: r.country || '',
      track_count: r['track-count'] || (r.media ? r.media.reduce((acc: number, m: any) => acc + (m['track-count'] || 0), 0) : 0),
      label,
    };
  });
}

export async function browserGetMusicBrainzReleaseDetails(mbid: string): Promise<BrowserReleaseDetail> {
  const url = `https://musicbrainz.org/ws/2/release/${encodeURIComponent(mbid)}?inc=recordings+artists+labels+isrcs&fmt=json`;
  const data = await fetchMbRateLimited<any>(url);

  const albumTitle = data.title || 'Untitled';
  const albumArtist =
    (data['artist-credit'] || []).map((ac: any) => ac.name + (ac.joinphrase || '')).join('') || 'Unknown Artist';

  let year = 0;
  if (data.date) {
    const m = String(data.date).match(/^(\d{4})/);
    if (m && m[1]) year = parseInt(m[1], 10);
  }

  let catalog_no = '—';
  let label = '';
  const labelInfo = data['label-info-list']?.[0];
  if (labelInfo) {
    if (labelInfo['catalog-number']) catalog_no = labelInfo['catalog-number'];
    if (labelInfo.label?.name) label = labelInfo.label.name;
  }

  const barcode = data.barcode || '—';
  const releaseCover = `https://coverartarchive.org/release/${data.id}/front-250`;
  const tracks: BrowserReleaseTrack[] = [];
  const mediaList = data.media || [];

  for (const media of mediaList) {
    const formatName = media.format || 'Digital';
    for (const tr of media.tracks || []) {
      const rec = tr.recording || {};
      const trackTitle = tr.title || rec.title || 'Untitled Track';
      let trackArtist = albumArtist;
      if (tr['artist-credit']?.length > 0) {
        trackArtist = tr['artist-credit'].map((ac: any) => ac.name + (ac.joinphrase || '')).join('');
      } else if (rec['artist-credit']?.length > 0) {
        trackArtist = rec['artist-credit'].map((ac: any) => ac.name + (ac.joinphrase || '')).join('');
      }
      const lengthSeconds = Math.round((tr.length || rec.length || 0) / 1000);
      const isrc = rec.isrcs?.[0] || '—';
      const trackMbid = rec.id || tr.id || data.id;

      tracks.push({
        title: trackTitle,
        artist: trackArtist,
        album: albumTitle,
        year,
        format: formatName,
        catalog_no,
        barcode,
        mbid: trackMbid,
        isrc,
        length: lengthSeconds,
        bpm: 0,
        key: '',
        cover_url: releaseCover,
      });
    }
  }

  return {
    id: data.id,
    title: albumTitle,
    artist: albumArtist,
    year,
    format: mediaList[0]?.format || 'Release',
    catalog_no,
    barcode,
    label,
    cover_url: releaseCover,
    tracks,
  };
}

// ==========================================
// 3. Discogs Browser Client (CORS *, Token in localStorage)
// ==========================================

export function getBrowserDiscogsToken(): string {
  try {
    return (localStorage.getItem('fmsort_discogs_token') || '').trim();
  } catch {
    return '';
  }
}

export function isBrowserDiscogsConfigured(): boolean {
  return getBrowserDiscogsToken().length > 0;
}

export function getBrowserDiscogsTokenPreview(): string {
  const t = getBrowserDiscogsToken();
  if (!t) return '';
  if (t.length <= 8) return '••••';
  return `${t.slice(0, 4)}…${t.slice(-4)}`;
}

const discogsQueue: { url: string; authHeader: string; resolve: (v: any) => void; reject: (e: any) => void }[] = [];
let discogsProcessing = false;
let discogsLastReq = 0;

async function processDiscogsQueue() {
  if (discogsProcessing || discogsQueue.length === 0) return;
  discogsProcessing = true;

  while (discogsQueue.length > 0) {
    const item = discogsQueue.shift();
    if (!item) break;

    const elapsed = Date.now() - discogsLastReq;
    if (elapsed < 1050) {
      await new Promise(r => setTimeout(r, 1050 - elapsed));
    }

    try {
      discogsLastReq = Date.now();
      const res = await fetch(item.url, {
        headers: {
          Authorization: item.authHeader,
          Accept: 'application/json',
        },
      });
      if (res.status === 429) {
        await new Promise(r => setTimeout(r, 2000));
        discogsQueue.unshift(item);
        continue;
      }
      if (!res.ok) {
        throw new Error(`Discogs API error: ${res.status} ${res.statusText}`);
      }
      const json = await res.json();
      setCached(`dc:${item.url}`, json);
      item.resolve(json);
    } catch (err) {
      item.reject(err);
    }
  }

  discogsProcessing = false;
}

function fetchDiscogsRateLimited<T = any>(url: string, token: string): Promise<T> {
  const cached = getCached<T>(`dc:${url}`);
  if (cached !== null) return Promise.resolve(cached);

  return new Promise<T>((resolve, reject) => {
    discogsQueue.push({ url, authHeader: `Discogs token=${token}`, resolve, reject });
    processDiscogsQueue();
  });
}

function parseDiscogsDuration(durationStr?: string): number {
  if (!durationStr || typeof durationStr !== 'string') return 0;
  const parts = durationStr.trim().split(':').map(p => parseInt(p, 10));
  if (parts.some(isNaN)) return 0;
  if (parts.length === 3) return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
  if (parts.length === 2) return (parts[0] || 0) * 60 + (parts[1] || 0);
  if (parts.length === 1) return parts[0] || 0;
  return 0;
}

function parseDiscogsArtistCode(query: string): number | null {
  const clean = query.trim();
  if (!clean) return null;
  const urlMatch = clean.match(/(?:https?:\/\/)?(?:www\.)?discogs\.com\/artist\/(\d+)/i);
  if (urlMatch?.[1]) {
    const id = parseInt(urlMatch[1], 10);
    if (!isNaN(id) && id > 0) return id;
  }
  const codeMatch = clean.match(/^\[?a:?(\d+)\]?$/i);
  if (codeMatch?.[1]) {
    const id = parseInt(codeMatch[1], 10);
    if (!isNaN(id) && id > 0) return id;
  }
  const prefixMatch = clean.match(/^(?:discogs:)?(?:artist[:/=#]|discogs:)(\d+)$/i);
  if (prefixMatch?.[1]) {
    const id = parseInt(prefixMatch[1], 10);
    if (!isNaN(id) && id > 0) return id;
  }
  if (/^\d{1,7}$/.test(clean)) {
    const id = parseInt(clean, 10);
    if (!isNaN(id) && id > 0) return id;
  }
  return null;
}

function isExplicitDiscogsArtistCode(query: string): boolean {
  const clean = query.trim();
  if (!clean) return false;
  return (
    /(?:https?:\/\/)?(?:www\.)?discogs\.com\/artist\/\d+/i.test(clean) ||
    /^\[?a:?\d+\]?$/i.test(clean) ||
    /^(?:discogs:)?(?:artist[:/=#]|discogs:)\d+$/i.test(clean)
  );
}

function parseDiscogsArtistName(query: string): string | null {
  const match = query.trim().match(/^\[a=([^\]]+)\]$/i);
  return match?.[1] ? match[1].trim() : null;
}

function parseDiscogsReleaseCode(query: string): number | null {
  const clean = query.trim();
  if (!clean) return null;
  const urlMatch = clean.match(/(?:https?:\/\/)?(?:www\.)?discogs\.com\/release\/(\d+)/i);
  if (urlMatch?.[1]) return parseInt(urlMatch[1], 10) || null;
  const codeMatch = clean.match(/^\[?r:?(\d+)\]?$/i);
  if (codeMatch?.[1]) return parseInt(codeMatch[1], 10) || null;
  const prefixMatch = clean.match(/^(?:discogs:)?release[:/=#](\d+)$/i);
  if (prefixMatch?.[1]) return parseInt(prefixMatch[1], 10) || null;
  return null;
}

function parseDiscogsMasterCode(query: string): number | null {
  const clean = query.trim();
  if (!clean) return null;
  const urlMatch = clean.match(/(?:https?:\/\/)?(?:www\.)?discogs\.com\/master\/(\d+)/i);
  if (urlMatch?.[1]) return parseInt(urlMatch[1], 10) || null;
  const codeMatch = clean.match(/^\[?m:?(\d+)\]?$/i);
  if (codeMatch?.[1]) return parseInt(codeMatch[1], 10) || null;
  const prefixMatch = clean.match(/^(?:discogs:)?master[:/=#](\d+)$/i);
  if (prefixMatch?.[1]) return parseInt(prefixMatch[1], 10) || null;
  return null;
}

export async function browserGetDiscogsArtistById(artistId: number | string) {
  const token = getBrowserDiscogsToken();
  if (!token) return null;
  const idNum = typeof artistId === 'number' ? artistId : parseInt(artistId, 10);
  if (isNaN(idNum) || idNum <= 0) return null;
  try {
    const data = await fetchDiscogsRateLimited<any>(`https://api.discogs.com/artists/${idNum}`, token);
    if (!data?.id || !data?.name) return null;
    let thumb = '';
    if (Array.isArray(data.images) && data.images.length > 0) {
      const primary = data.images.find((i: any) => i.type === 'primary') || data.images[0];
      thumb = primary?.uri150 || primary?.uri || primary?.resource_url || '';
    }
    return { id: data.id as number, name: data.name as string, thumb };
  } catch {
    return null;
  }
}

export async function browserGetDiscogsArtistReleases(artistId: number | string): Promise<DiscogsReleaseSummary[]> {
  const token = getBrowserDiscogsToken();
  if (!token) return [];
  const idNum = typeof artistId === 'number' ? artistId : parseInt(artistId, 10);
  if (isNaN(idNum) || idNum <= 0) return [];
  try {
    const data = await fetchDiscogsRateLimited<any>(
      `https://api.discogs.com/artists/${idNum}/releases?page=1&per_page=30&sort=year&sort_order=desc`,
      token
    );
    if (!Array.isArray(data?.releases)) return [];
    return data.releases.map((r: any) => ({
      id: r.main_release || r.id,
      title: r.title || 'Untitled',
      artist: r.artist || 'Unknown Artist',
      year: r.year ? parseInt(r.year, 10) || 0 : 0,
      format: r.format || (r.type === 'master' ? 'Vinyl LP / Master' : 'Release'),
      catalog_no: '—',
      barcode: '—',
      country: '',
      label: '',
      thumb: r.thumb || '',
    }));
  } catch {
    return [];
  }
}

export async function browserSearchDiscogsArtists(query: string): Promise<{ id: number; name: string; thumb: string }[]> {
  const token = getBrowserDiscogsToken();
  if (!token) return [];
  const cleanQ = query.trim();
  if (!cleanQ) return [];

  const artistId = parseDiscogsArtistCode(cleanQ);
  if (artistId) {
    const direct = await browserGetDiscogsArtistById(artistId);
    if (direct) return [direct];
  }

  const searchTerm = parseDiscogsArtistName(cleanQ) || cleanQ;
  const data = await fetchDiscogsRateLimited<any>(
    `https://api.discogs.com/database/search?q=${encodeURIComponent(searchTerm)}&type=artist&per_page=6`,
    token
  );
  if (!Array.isArray(data?.results)) return [];
  return data.results.map((r: any) => ({
    id: r.id,
    name: r.title,
    thumb: r.thumb || r.cover_image || '',
  }));
}

export async function browserGetDiscogsReleaseDetails(releaseId: string | number): Promise<BrowserReleaseDetail> {
  const token = getBrowserDiscogsToken();
  if (!token) {
    throw new Error('NO_TOKEN');
  }

  const data = await fetchDiscogsRateLimited<any>(`https://api.discogs.com/releases/${releaseId}`, token);
  const albumTitle = data.title || 'Untitled';
  const albumArtist = (data.artists || []).map((a: any) => a.name).join(', ') || 'Unknown Artist';
  const year = data.year || (data.released ? parseInt(String(data.released).slice(0, 4), 10) : 0) || 0;

  let formatName = 'Release';
  if (Array.isArray(data.formats) && data.formats.length > 0) {
    const f = data.formats[0];
    const descs = Array.isArray(f.descriptions) ? f.descriptions.join(', ') : '';
    formatName = `${f.name || 'Release'}${descs ? ` (${descs})` : ''}`;
  }

  let catalog_no = '—';
  let labelName = '';
  if (Array.isArray(data.labels) && data.labels.length > 0) {
    const l = data.labels[0];
    if (l.catno) catalog_no = l.catno;
    if (l.name) labelName = l.name;
  }

  let barcode = '—';
  let releaseIsrc = '—';
  if (Array.isArray(data.identifiers)) {
    const bc = data.identifiers.find((i: any) => i.type && String(i.type).toLowerCase().includes('barcode'));
    if (bc?.value) barcode = bc.value;
    const is = data.identifiers.find((i: any) => i.type && String(i.type).toLowerCase().includes('isrc'));
    if (is?.value) releaseIsrc = is.value;
  }

  let coverUrl = data.thumb || '';
  if (Array.isArray(data.images) && data.images.length > 0) {
    coverUrl = data.images[0].uri || data.images[0].resource_url || data.thumb || '';
  }

  const tracks: BrowserReleaseTrack[] = [];
  for (const tr of data.tracklist || []) {
    if (tr.type_ && tr.type_ !== 'track') continue;
    let trackArtist = albumArtist;
    if (Array.isArray(tr.artists) && tr.artists.length > 0) {
      trackArtist = tr.artists.map((a: any) => a.name).join(', ');
    }
    tracks.push({
      title: tr.title || 'Untitled Track',
      artist: trackArtist,
      album: albumTitle,
      year,
      format: formatName,
      catalog_no,
      barcode,
      mbid: `discogs-${data.id}`,
      isrc: releaseIsrc,
      length: parseDiscogsDuration(tr.duration),
      bpm: 0,
      key: '',
      cover_url: coverUrl,
    });
  }

  return {
    id: data.id,
    title: albumTitle,
    artist: albumArtist,
    year,
    format: formatName,
    catalog_no,
    barcode,
    label: labelName,
    cover_url: coverUrl,
    tracks,
  };
}

export async function browserSearchDiscogsReleases(query: string): Promise<DiscogsReleaseSummary[]> {
  const token = getBrowserDiscogsToken();
  if (!token) throw new Error('NO_TOKEN');

  const cleanQ = query.trim();
  if (!cleanQ) return [];

  const isExplicitArtist = isExplicitDiscogsArtistCode(cleanQ);
  const artistId = parseDiscogsArtistCode(cleanQ);
  if (isExplicitArtist && artistId) {
    return browserGetDiscogsArtistReleases(artistId);
  }

  const releaseId = parseDiscogsReleaseCode(cleanQ);
  if (releaseId) {
    const details = await browserGetDiscogsReleaseDetails(releaseId).catch(() => null);
    if (details) {
      return [{
        id: Number(details.id),
        title: details.title,
        artist: details.artist,
        year: details.year,
        format: details.format,
        catalog_no: details.catalog_no,
        barcode: details.barcode,
        country: '',
        label: details.label,
        thumb: details.cover_url,
      }];
    }
  }

  const masterId = parseDiscogsMasterCode(cleanQ);
  if (masterId) {
    try {
      const mData = await fetchDiscogsRateLimited<any>(`https://api.discogs.com/masters/${masterId}`, token);
      const targetRelId = mData?.main_release || masterId;
      const details = await browserGetDiscogsReleaseDetails(targetRelId).catch(() => null);
      if (details) {
        return [{
          id: Number(details.id),
          title: details.title,
          artist: details.artist,
          year: details.year,
          format: details.format,
          catalog_no: details.catalog_no,
          barcode: details.barcode,
          country: '',
          label: details.label,
          thumb: details.cover_url,
        }];
      }
    } catch {}
  }

  const isBarcode = /^\d{8,14}$/.test(cleanQ);
  const searchParam = isBarcode ? `barcode=${encodeURIComponent(cleanQ)}` : `q=${encodeURIComponent(cleanQ)}`;
  let data = await fetchDiscogsRateLimited<any>(
    `https://api.discogs.com/database/search?${searchParam}&type=release&per_page=30`,
    token
  );

  if (!Array.isArray(data?.results) || data.results.length === 0) {
    if (isBarcode) {
      data = await fetchDiscogsRateLimited<any>(
        `https://api.discogs.com/database/search?q=${encodeURIComponent(cleanQ)}&type=release&per_page=30`,
        token
      );
    } else {
      const catnoData = await fetchDiscogsRateLimited<any>(
        `https://api.discogs.com/database/search?catno=${encodeURIComponent(cleanQ)}&type=release&per_page=30`,
        token
      ).catch(() => null);
      if (catnoData && Array.isArray(catnoData.results) && catnoData.results.length > 0) {
        data = catnoData;
      }
    }
  }

  if ((!Array.isArray(data?.results) || data.results.length === 0) && artistId) {
    const artistReleases = await browserGetDiscogsArtistReleases(artistId);
    if (artistReleases.length > 0) return artistReleases;
  }

  if (!Array.isArray(data?.results)) return [];

  return data.results.map((r: any) => {
    let artist = 'Unknown Artist';
    let albumTitle = r.title || 'Untitled';
    if (r.title && String(r.title).includes(' - ')) {
      const parts = String(r.title).split(' - ');
      artist = (parts[0] || '').trim();
      albumTitle = parts.slice(1).join(' - ').trim();
    }
    return {
      id: r.id,
      title: albumTitle,
      artist,
      year: r.year ? parseInt(r.year, 10) || 0 : 0,
      format: Array.isArray(r.format) ? r.format.join(', ') : r.format || 'Release',
      catalog_no: r.catno || '—',
      barcode: Array.isArray(r.barcode) && r.barcode.length > 0 ? r.barcode[0] : (r.barcode || '—'),
      country: r.country || '',
      label: Array.isArray(r.label) && r.label.length > 0 ? r.label[0] : (r.label || ''),
      thumb: r.thumb || r.cover_image || '',
    };
  });
}

export async function browserGetDiscogsBiggerArtwork(
  query: string,
  type: 'artist' | 'release'
): Promise<{ cover_image: string; thumb: string }> {
  const token = getBrowserDiscogsToken();
  if (!token) return { cover_image: '', thumb: '' };
  const cleanQ = query.trim();
  if (!cleanQ) return { cover_image: '', thumb: '' };
  try {
    const data = await fetchDiscogsRateLimited<any>(
      `https://api.discogs.com/database/search?q=${encodeURIComponent(cleanQ)}&type=${type}&per_page=1`,
      token
    );
    const first = data?.results?.[0];
    if (!first) return { cover_image: '', thumb: '' };
    return {
      cover_image: first.cover_image || first.thumb || '',
      thumb: first.thumb || '',
    };
  } catch {
    return { cover_image: '', thumb: '' };
  }
}

// ==========================================
// 4. Hybrid Search & Streaming Search
// ==========================================

function deduplicateArtists(artists: UnifiedArtistSummary[]): UnifiedArtistSummary[] {
  const artistMap = new Map<string, UnifiedArtistSummary>();
  for (const a of artists) {
    const cleanName = a.name.replace(/\s\(\d+\)$/, '').trim();
    const key = cleanName.toLowerCase();
    const existing = artistMap.get(key);
    if (!existing) {
      artistMap.set(key, { ...a, name: cleanName });
    } else {
      if (!existing.thumb && a.thumb) existing.thumb = a.thumb;
      if (a.nb_album && (!existing.nb_album || a.nb_album > existing.nb_album)) {
        existing.nb_album = a.nb_album;
      }
    }
  }
  return Array.from(artistMap.values());
}

async function resolveBrowserArtistCodeQuery(q: string) {
  const isExplicitArtist = isExplicitDiscogsArtistCode(q);
  const artistId = parseDiscogsArtistCode(q);
  let searchQuery = q;
  let directArtist: UnifiedArtistSummary | null = null;

  if (artistId && isBrowserDiscogsConfigured()) {
    const dArtist = await browserGetDiscogsArtistById(artistId);
    if (dArtist) {
      directArtist = {
        source: 'discogs',
        id: dArtist.id,
        name: dArtist.name,
        thumb: dArtist.thumb,
        nb_album: 0,
      };
      if (isExplicitArtist) searchQuery = dArtist.name;
    }
  } else {
    const bbName = parseDiscogsArtistName(q);
    if (bbName) searchQuery = bbName;
  }

  return { searchQuery, directArtist, artistId, isExplicitArtist };
}

export async function browserStreamHybridSearch(
  query: string,
  onUpdate: (data: HybridSearchResponse) => void,
  signal?: AbortSignal
): Promise<void> {
  const q = query.trim();
  const discogsEnabled = isBrowserDiscogsConfigured();

  if (!q) {
    onUpdate({
      artists: [],
      albums: [],
      tracks: [],
      releases: [],
      discogsConfigured: discogsEnabled,
      discogsLoading: false,
    });
    return;
  }

  const { searchQuery, directArtist, artistId, isExplicitArtist } = await resolveBrowserArtistCodeQuery(q);
  if (signal?.aborted) return;

  // Tier 1: Fast Phase (Deezer JSONP)
  const [deezerReleases, deezerArtists, deezerTracks] = await Promise.all([
    browserSearchDeezerReleases(searchQuery).catch(() => []),
    browserSearchDeezerArtists(searchQuery).catch(() => []),
    browserSearchDeezerTracks(searchQuery).catch(() => []),
  ]);

  if (signal?.aborted) return;

  const fastRaw: UnifiedReleaseSummary[] = deezerReleases.map(d => ({
    source: 'deezer' as const,
    id: d.id,
    title: d.title,
    artist: d.artist,
    year: d.year,
    format: d.format || 'Digital Album',
    catalog_no: d.catalog_no,
    barcode: d.barcode,
    country: d.country,
    label: d.label,
    thumb: d.thumb,
    track_count: d.track_count,
  }));

  const fastArtists = deduplicateArtists([
    ...(directArtist ? [directArtist] : []),
    ...deezerArtists.map(a => ({
      source: 'deezer' as const,
      id: a.id,
      name: a.name,
      thumb: a.thumb,
      nb_album: a.nb_album,
    })),
  ]);

  const fastTracks: UnifiedTrackSummary[] = deezerTracks.map(t => ({
    id: t.id,
    title: t.title,
    artist: t.artist,
    album: t.album,
    duration: t.duration,
    cover: t.cover,
    preview: t.preview,
    isrc: t.isrc,
    source: 'deezer' as const,
  }));

  const fastAlbums: GroupedAlbum[] = groupRawReleases(fastRaw);

  onUpdate({
    artists: fastArtists,
    albums: fastAlbums,
    tracks: fastTracks,
    releases: fastRaw,
    counts: {
      artists: fastArtists.length,
      albums: fastAlbums.length,
      tracks: fastTracks.length,
      totalVersions: fastAlbums.reduce((acc, a) => acc + a.versions.length, 0),
      deezerCount: fastRaw.length,
      discogsCount: 0,
    },
    discogsLoading: discogsEnabled,
    discogsConfigured: discogsEnabled,
    phase: 'fast',
  });

  if (signal?.aborted) return;

  // Tier 2: Discogs (if configured) + MusicBrainz enrichment
  const discogsReleasesPromise = (async () => {
    if (!discogsEnabled) return [];
    if (isExplicitArtist && artistId) return browserGetDiscogsArtistReleases(artistId);
    const releases = await browserSearchDiscogsReleases(q).catch(() => []);
    if (artistId && releases.length === 0) {
      return browserGetDiscogsArtistReleases(artistId).catch(() => []);
    }
    return releases;
  })();

  const discogsArtistsPromise = (async () => {
    if (!discogsEnabled) return [];
    if (directArtist) {
      return [{ id: directArtist.id, name: directArtist.name, thumb: directArtist.thumb }];
    }
    return browserSearchDiscogsArtists(q).catch(() => []);
  })();

  const [discogsReleases, discogsArtists, mbReleases] = await Promise.all([
    discogsReleasesPromise,
    discogsArtistsPromise,
    browserSearchMusicBrainzReleases(searchQuery).catch(() => []),
  ]);

  if (signal?.aborted) return;

  const discogsRaw: UnifiedReleaseSummary[] = discogsReleases.map(d => ({
    source: 'discogs' as const,
    id: d.id,
    title: d.title,
    artist: d.artist,
    year: d.year,
    format: d.format || 'Vinyl',
    catalog_no: d.catalog_no,
    barcode: d.barcode,
    country: d.country,
    label: d.label,
    thumb: d.thumb,
    track_count: 0,
  }));

  const mbRaw: UnifiedReleaseSummary[] = mbReleases.map(m => ({
    source: 'musicbrainz' as const,
    id: m.id,
    title: m.title,
    artist: m.artist,
    year: m.year,
    format: m.format || 'CD',
    catalog_no: m.catalog_no,
    barcode: m.barcode,
    country: m.country,
    label: m.label,
    thumb: '',
    track_count: m.track_count,
  }));

  const combinedRaw = [...fastRaw, ...discogsRaw, ...mbRaw];
  const combinedAlbums = groupRawReleases(combinedRaw);
  const combinedArtists = deduplicateArtists([
    ...(directArtist ? [directArtist] : []),
    ...fastArtists,
    ...discogsArtists.map(a => ({
      source: 'discogs' as const,
      id: a.id,
      name: a.name,
      thumb: a.thumb,
      nb_album: 0,
    })),
  ]);

  onUpdate({
    artists: combinedArtists,
    albums: combinedAlbums,
    tracks: fastTracks,
    releases: combinedRaw,
    counts: {
      artists: combinedArtists.length,
      albums: combinedAlbums.length,
      tracks: fastTracks.length,
      totalVersions: combinedAlbums.reduce((acc, a) => acc + a.versions.length, 0),
      deezerCount: fastRaw.length,
      discogsCount: discogsReleases.length,
    },
    discogsLoading: false,
    discogsConfigured: discogsEnabled,
    phase: 'discogs',
  });
}

export async function browserHybridSearch(query: string): Promise<HybridSearchResponse> {
  let latest: HybridSearchResponse = {
    artists: [],
    albums: [],
    tracks: [],
    releases: [],
    discogsConfigured: isBrowserDiscogsConfigured(),
  };
  await browserStreamHybridSearch(query, (data) => {
    latest = data;
  });
  return latest;
}

// ==========================================
// 5. Artist Profile (Deezer + Wikipedia + MusicBrainz)
// ==========================================

export async function browserGetArtistProfile(artistName: string): Promise<BrowserArtistProfileData> {
  const cleanName = artistName.trim();
  if (!cleanName) {
    return { name: '', genres: [], socials: [] };
  }

  const cacheKey = `artist_profile_v2:${cleanName.toLowerCase()}`;
  const cached = getCached<BrowserArtistProfileData>(cacheKey);
  if (cached) return cached;

  const deezerPromise = (async () => {
    try {
      const json = await deezerJsonp<any>(`/search/artist?q=${encodeURIComponent(cleanName)}&limit=1`);
      return json?.data?.[0] || null;
    } catch {
      return null;
    }
  })();

  const fetchBrowserJson = async (url: string, timeoutMs: number): Promise<any> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  };

  const wikiPromise = resolveWikipediaArtistSummary(cleanName, fetchBrowserJson);

  const mbPromise = (async () => {
    try {
      const json = await fetchMbRateLimited<any>(
        `https://musicbrainz.org/ws/2/artist?query=artist:%22${encodeURIComponent(cleanName)}%22&fmt=json&limit=5`
      );
      const best = pickBestMusicBrainzArtist(json?.artists || [], cleanName);
      if (!best?.id) return null;

      let detailJson: any = null;
      try {
        detailJson = await fetchMbRateLimited<any>(
          `https://musicbrainz.org/ws/2/artist/${encodeURIComponent(best.id)}?inc=url-rels+artist-rels+genres+tags+aliases&fmt=json`
        );
      } catch {}

      return parseMusicBrainzRichArtist(detailJson, best, cleanName);
    } catch {
      return null;
    }
  })();

  const [deezer, initialWiki, mb] = await Promise.all([deezerPromise, wikiPromise, mbPromise]);

  const wikidataId = mb?.wikidataId || initialWiki?.wikibaseId;
  const wikidata = wikidataId ? await fetchWikidataEnrichment(wikidataId, fetchBrowserJson) : null;

  let wiki = initialWiki;
  const authoritativeWikiTitle = mb?.mbWikipediaTitle || wikidata?.enwikiTitle;
  if (authoritativeWikiTitle && normalizeWikiTitle(authoritativeWikiTitle) !== normalizeWikiTitle(wiki?.title)) {
    const exactWiki = await fetchWikipediaSummaryByTitle(authoritativeWikiTitle, fetchBrowserJson);
    if (exactWiki) wiki = exactWiki;
  }

  const picture = deezer?.picture_xl || deezer?.picture_big || deezer?.picture_medium || wiki?.thumbnail || '';
  const backdropUrl = deezer?.picture_xl || deezer?.picture_big || wiki?.thumbnail || '';
  const fanCount = typeof deezer?.nb_fan === 'number' ? deezer.nb_fan : undefined;
  const albumCount = typeof deezer?.nb_album === 'number' ? deezer.nb_album : undefined;
  const deezerId = deezer?.id;
  const deezerUrl = deezer?.link || (deezerId ? `https://www.deezer.com/artist/${deezerId}` : undefined);
  const wikipediaUrl = wiki?.url;

  const { socials, discogsUrl, resolvedRymUrl } = buildArtistSocialLinks({
    cleanName,
    deezerUrl,
    wikipediaUrl,
    mbUrls: mb?.mbUrls,
    musicbrainzUrl: mb?.musicbrainzUrl,
    rymUrl: wikidata?.rymUrl,
  });

  const result: BrowserArtistProfileData = {
    name: cleanName,
    bio: wiki?.extract || undefined,
    description: wiki?.description || undefined,
    picture: picture || undefined,
    backdropUrl: backdropUrl || undefined,
    artistType: mb?.artistType,
    disambiguation: mb?.disambiguation,
    origin: mb?.origin,
    formed: mb?.formed,
    disbanded: mb?.disbanded,
    country: mb?.country || undefined,
    yearsActive: mb?.yearsActive || undefined,
    aliases: mb?.aliases && mb.aliases.length > 0 ? mb.aliases : undefined,
    genres: mb?.genres || [],
    styles: mb?.styles && mb.styles.length > 0 ? mb.styles : undefined,
    instruments: wikidata?.instruments && wikidata.instruments.length > 0 ? wikidata.instruments : undefined,
    labels: wikidata?.labels && wikidata.labels.length > 0 ? wikidata.labels : undefined,
    influences: wikidata?.influences && wikidata.influences.length > 0 ? wikidata.influences : undefined,
    members: mb?.members && mb.members.length > 0 ? mb.members : undefined,
    memberOf: mb?.memberOf && mb.memberOf.length > 0 ? mb.memberOf : undefined,
    relatedArtists: mb?.relatedArtists && mb.relatedArtists.length > 0 ? mb.relatedArtists : undefined,
    fanCount,
    albumCount,
    deezerId,
    deezerUrl,
    wikipediaUrl,
    musicbrainzUrl: mb?.musicbrainzUrl || undefined,
    rymUrl: resolvedRymUrl,
    discogsUrl,
    socials,
  };

  setCached(cacheKey, result);
  return result;
}

// ==========================================
// 6. Share Links Browser Resolver
// ==========================================

async function searchItunesUrl(term: string, entity: 'song' | 'album' | 'musicArtist'): Promise<string | null> {
  const clean = term.trim();
  if (!clean) return null;
  try {
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(clean)}&entity=${entity}&limit=1`,
      { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(3500) }
    );
    if (!res.ok) return null;
    const json = await res.json();
    const item = json?.results?.[0];
    if (!item) return null;
    if (entity === 'song') return item.trackViewUrl || null;
    if (entity === 'album') return item.collectionViewUrl || null;
    if (entity === 'musicArtist') return item.artistLinkUrl || null;
    return null;
  } catch {
    return null;
  }
}

export async function browserResolveShareLinks(params: {
  type: 'track' | 'album' | 'artist';
  title: string;
  artist?: string;
  album?: string;
  isrc?: string;
  mb?: string;
}): Promise<BrowserResolvedShareLinks> {
  const { type, title, artist = '', isrc = '', mb = '' } = params;
  const cleanTitle = title.trim();
  const cleanArtist = artist.trim();
  const cleanIsrc = isrc.replace(/[- ]/g, '').toUpperCase();
  const cleanMb = mb.trim();

  const cacheKey = `share:${type}:::${cleanTitle.toLowerCase()}:::${cleanArtist.toLowerCase()}:::${cleanIsrc}:::${cleanMb}`;
  const cached = getCached<BrowserResolvedShareLinks>(cacheKey);
  if (cached) return cached;

  const searchQuery = type === 'artist' ? cleanTitle : `${cleanArtist} ${cleanTitle}`.trim();
  const links: BrowserResolvedShareLinks = { isDirect: false };

  try {
    if (type === 'track') {
      let deezerUrl: string | null = null;
      if (cleanMb.startsWith('deezer-')) {
        deezerUrl = `https://www.deezer.com/track/${cleanMb.replace('deezer-', '')}`;
      } else {
        const resolvedId = await browserResolveDeezerTrackId(cleanTitle, cleanArtist, cleanIsrc);
        if (resolvedId) deezerUrl = `https://www.deezer.com/track/${resolvedId}`;
      }
      if (deezerUrl) {
        links.deezer = deezerUrl;
        links.isDirect = true;
      }

      const itunesTrackUrl = await searchItunesUrl(searchQuery, 'song');
      if (itunesTrackUrl) {
        links.apple = itunesTrackUrl;
        links.isDirect = true;
      }

      if (deezerUrl) {
        links.universal = `https://song.link/${deezerUrl}`;
      } else if (links.apple) {
        links.universal = `https://song.link/${links.apple}`;
      }

      links.discogs = cleanMb.startsWith('discogs-')
        ? `https://www.discogs.com/release/${cleanMb.replace('discogs-', '')}`
        : `https://www.discogs.com/search/?q=${encodeURIComponent(searchQuery)}&type=release`;

      links.musicbrainz = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanMb)
        ? `https://musicbrainz.org/recording/${cleanMb}`
        : `https://musicbrainz.org/search?query=${encodeURIComponent(searchQuery)}&type=recording`;
    } else if (type === 'album') {
      let deezerUrl: string | null = null;
      if (cleanMb.startsWith('deezer-')) {
        deezerUrl = `https://www.deezer.com/album/${cleanMb.replace('deezer-', '')}`;
      } else {
        const releases = await browserSearchDeezerReleases(searchQuery);
        if (releases[0]?.id) deezerUrl = `https://www.deezer.com/album/${releases[0].id}`;
      }
      if (deezerUrl) {
        links.deezer = deezerUrl;
        links.isDirect = true;
      }

      const itunesAlbumUrl = await searchItunesUrl(searchQuery, 'album');
      if (itunesAlbumUrl) {
        links.apple = itunesAlbumUrl;
        links.isDirect = true;
      }

      if (deezerUrl) {
        links.universal = `https://album.link/${deezerUrl}`;
      } else if (links.apple) {
        links.universal = `https://album.link/${links.apple}`;
      }

      links.discogs = cleanMb.startsWith('discogs-')
        ? `https://www.discogs.com/release/${cleanMb.replace('discogs-', '')}`
        : `https://www.discogs.com/search/?q=${encodeURIComponent(searchQuery)}&type=master`;

      links.musicbrainz = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanMb)
        ? `https://musicbrainz.org/release/${cleanMb}`
        : `https://musicbrainz.org/search?query=${encodeURIComponent(searchQuery)}&type=release`;
    } else {
      const [dzArtists, itunesArtistUrl, profile] = await Promise.all([
        browserSearchDeezerArtists(cleanTitle),
        searchItunesUrl(cleanTitle, 'musicArtist'),
        browserGetArtistProfile(cleanTitle),
      ]);

      if (dzArtists[0]?.id) {
        links.deezer = `https://www.deezer.com/artist/${dzArtists[0].id}`;
        links.isDirect = true;
      }
      if (itunesArtistUrl) {
        links.apple = itunesArtistUrl;
        links.isDirect = true;
      }

      if (profile?.socials) {
        const spot = profile.socials.find(s => s.platform === 'spotify');
        if (spot?.url && !spot.url.includes('/search/')) {
          links.spotify = spot.url;
          links.isDirect = true;
        }
        const disc = profile.socials.find(s => s.platform === 'discogs');
        if (disc?.url && !disc.url.includes('/search/')) {
          links.discogs = disc.url;
          links.isDirect = true;
        }
        const yt = profile.socials.find(s => s.platform === 'youtube');
        if (yt?.url) {
          links.youtube = yt.url;
          links.isDirect = true;
        }
        if (profile.deezerUrl && !links.deezer) {
          links.deezer = profile.deezerUrl;
          links.isDirect = true;
        }
      }

      links.musicbrainz = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanMb)
        ? `https://musicbrainz.org/artist/${cleanMb}`
        : `https://musicbrainz.org/search?query=${encodeURIComponent(cleanTitle)}&type=artist`;
    }
  } catch {}

  if (type === 'artist') {
    if (!links.spotify) links.spotify = `https://open.spotify.com/search/${encodeURIComponent(cleanTitle)}`;
    if (!links.apple) links.apple = `https://music.apple.com/search?term=${encodeURIComponent(cleanTitle)}`;
    if (!links.deezer) links.deezer = `https://www.deezer.com/search/${encodeURIComponent(cleanTitle)}`;
    if (!links.ytmusic) links.ytmusic = `https://music.youtube.com/search?q=${encodeURIComponent(cleanTitle)}`;
    if (!links.youtube) links.youtube = `https://www.youtube.com/results?search_query=${encodeURIComponent(cleanTitle)}`;
    if (!links.discogs) links.discogs = `https://www.discogs.com/search/?q=${encodeURIComponent(cleanTitle)}&type=artist`;
    if (!links.musicbrainz) links.musicbrainz = `https://musicbrainz.org/search?query=${encodeURIComponent(cleanTitle)}&type=artist`;
  } else {
    if (!links.spotify) links.spotify = `https://open.spotify.com/search/${encodeURIComponent(searchQuery)}`;
    if (!links.apple) links.apple = `https://music.apple.com/search?term=${encodeURIComponent(searchQuery)}`;
    if (!links.deezer) links.deezer = `https://www.deezer.com/search/${encodeURIComponent(searchQuery)}`;
    if (!links.ytmusic) links.ytmusic = `https://music.youtube.com/search?q=${encodeURIComponent(searchQuery)}`;
    if (!links.youtube) links.youtube = `https://www.youtube.com/results?search_query=${encodeURIComponent(searchQuery)}`;
    if (!links.discogs) links.discogs = `https://www.discogs.com/search/?q=${encodeURIComponent(searchQuery)}&type=${type === 'album' ? 'master' : 'release'}`;
    if (!links.musicbrainz) links.musicbrainz = `https://musicbrainz.org/search?query=${encodeURIComponent(searchQuery)}&type=${type === 'album' ? 'release' : 'recording'}`;
  }

  setCached(cacheKey, links);
  return links;
}
