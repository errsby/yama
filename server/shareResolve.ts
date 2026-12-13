/**
 * Share Links Resolver Service
 * Resolves exact, direct track, album, and artist links across streaming and catalog platforms
 * (Spotify, Apple Music, Deezer, YouTube Music, YouTube, Discogs, MusicBrainz, and Universal Songlink).
 */

import { resolveDeezerTrackId, searchDeezerReleases, searchDeezerArtists } from './deezer';
import { getArtistProfile } from './artistProfile';

export interface ResolveShareParams {
  type: 'track' | 'album' | 'artist';
  title: string;
  artist?: string;
  album?: string;
  isrc?: string;
  mb?: string;
}

export interface ResolvedShareLinks {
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

const resolveCache = new Map<string, { data: ResolvedShareLinks; timestamp: number }>();
const CACHE_TTL_MS = 1000 * 60 * 60; // 1 hour

/**
 * Queries Odesli (Songlink) API to fetch verified direct platform links
 */
async function fetchOdesliLinks(streamingUrl: string): Promise<Record<string, string> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);

  try {
    const odesliUrl = `https://api.odesli.co/v1-alpha.1/links?url=${encodeURIComponent(streamingUrl)}&userCountry=US`;
    const res = await fetch(odesliUrl, {
      headers: {
        'User-Agent': 'FMSort/1.0.0 ( https://github.com/err/fmsort )',
        'Accept': 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) return null;
    const data = await res.json();
    if (!data) return null;

    const links: Record<string, string> = {};
    if (data.pageUrl) {
      links.universal = data.pageUrl;
    }

    const lp = data.linksByPlatform || {};
    if (lp.spotify?.url) links.spotify = lp.spotify.url;
    if (lp.appleMusic?.url) links.apple = lp.appleMusic.url;
    if (lp.deezer?.url) links.deezer = lp.deezer.url;
    if (lp.youtubeMusic?.url) links.ytmusic = lp.youtubeMusic.url;
    if (lp.youtube?.url) links.youtube = lp.youtube.url;
    if (lp.tidal?.url) links.tidal = lp.tidal.url;
    if (lp.amazonMusic?.url) links.amazon = lp.amazonMusic.url;

    return links;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

/**
 * Searches iTunes API for track, album, or artist direct links
 */
async function searchItunesUrl(
  term: string,
  entity: 'song' | 'album' | 'musicArtist'
): Promise<string | null> {
  const clean = term.trim();
  if (!clean) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);

  try {
    const itunesUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(clean)}&entity=${entity}&limit=1`;
    const res = await fetch(itunesUrl, {
      headers: { 'Accept': 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) return null;
    const json = await res.json();
    const item = json?.results?.[0];
    if (!item) return null;

    if (entity === 'song') return item.trackViewUrl || null;
    if (entity === 'album') return item.collectionViewUrl || null;
    if (entity === 'musicArtist') return item.artistLinkUrl || null;
    return null;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

export async function resolveShareLinks(params: ResolveShareParams): Promise<ResolvedShareLinks> {
  const { type, title, artist = '', album = '', isrc = '', mb = '' } = params;
  const cleanTitle = title.trim();
  const cleanArtist = artist.trim();
  const cleanIsrc = isrc.replace(/[- ]/g, '').toUpperCase();
  const cleanMb = mb.trim();

  const cacheKey = `${type}:::${cleanTitle.toLowerCase()}:::${cleanArtist.toLowerCase()}:::${cleanIsrc}:::${cleanMb}`;
  const cached = resolveCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }

  const searchQuery = type === 'artist'
    ? cleanTitle
    : `${cleanArtist} ${cleanTitle}`.trim();

  const links: ResolvedShareLinks = {
    isDirect: false,
  };

  try {
    if (type === 'track') {
      let deezerUrl: string | null = null;

      // 1. Check if Deezer ID is already encoded in mb
      if (cleanMb.startsWith('deezer-')) {
        const did = cleanMb.replace('deezer-', '');
        deezerUrl = `https://www.deezer.com/track/${did}`;
      }

      // 2. Resolve Deezer track ID via ISRC or metadata matching
      if (!deezerUrl) {
        const resolvedTrackId = await resolveDeezerTrackId(cleanTitle, cleanArtist, cleanIsrc);
        if (resolvedTrackId) {
          deezerUrl = `https://www.deezer.com/track/${resolvedTrackId}`;
        }
      }

      if (deezerUrl) {
        links.deezer = deezerUrl;
        links.isDirect = true;
      }

      // 3. Query Odesli using Deezer streaming URL
      let odesliLinks: Record<string, string> | null = null;
      if (deezerUrl) {
        odesliLinks = await fetchOdesliLinks(deezerUrl);
      }

      // 4. If Odesli had no match or no Deezer URL, try iTunes song search
      if (!odesliLinks && (!deezerUrl || !odesliLinks)) {
        const itunesTrackUrl = await searchItunesUrl(searchQuery, 'song');
        if (itunesTrackUrl) {
          links.apple = itunesTrackUrl;
          links.isDirect = true;
          odesliLinks = await fetchOdesliLinks(itunesTrackUrl);
        }
      }

      // 5. Merge Odesli direct links
      if (odesliLinks) {
        links.isDirect = true;
        if (odesliLinks.universal) links.universal = odesliLinks.universal;
        if (odesliLinks.spotify) links.spotify = odesliLinks.spotify;
        if (odesliLinks.apple) links.apple = odesliLinks.apple;
        if (odesliLinks.deezer) links.deezer = odesliLinks.deezer;
        if (odesliLinks.ytmusic) links.ytmusic = odesliLinks.ytmusic;
        if (odesliLinks.youtube) links.youtube = odesliLinks.youtube;
        if (odesliLinks.tidal) links.tidal = odesliLinks.tidal;
        if (odesliLinks.amazon) links.amazon = odesliLinks.amazon;
      }

      // 6. Safe Universal Songlink (only when valid streaming URL exists)
      if (!links.universal) {
        if (deezerUrl) {
          links.universal = `https://song.link/${deezerUrl}`;
        } else if (links.apple) {
          links.universal = `https://song.link/${links.apple}`;
        }
      }

      // 7. Discogs & MusicBrainz
      if (cleanMb.startsWith('discogs-')) {
        links.discogs = `https://www.discogs.com/release/${cleanMb.replace('discogs-', '')}`;
      } else {
        links.discogs = `https://www.discogs.com/search/?q=${encodeURIComponent(searchQuery)}&type=release`;
      }

      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanMb)) {
        links.musicbrainz = `https://musicbrainz.org/recording/${cleanMb}`;
      } else {
        links.musicbrainz = `https://musicbrainz.org/search?query=${encodeURIComponent(searchQuery)}&type=recording`;
      }

    } else if (type === 'album') {
      let deezerUrl: string | null = null;

      // 1. Check if Deezer ID is in mb
      if (cleanMb.startsWith('deezer-')) {
        const did = cleanMb.replace('deezer-', '');
        deezerUrl = `https://www.deezer.com/album/${did}`;
      }

      // 2. Search Deezer releases
      if (!deezerUrl) {
        const releases = await searchDeezerReleases(searchQuery);
        if (releases.length > 0 && releases[0].id) {
          deezerUrl = `https://www.deezer.com/album/${releases[0].id}`;
        }
      }

      if (deezerUrl) {
        links.deezer = deezerUrl;
        links.isDirect = true;
      }

      // 3. Query Odesli
      let odesliLinks: Record<string, string> | null = null;
      if (deezerUrl) {
        odesliLinks = await fetchOdesliLinks(deezerUrl);
      }

      // 4. iTunes album fallback
      if (!odesliLinks) {
        const itunesAlbumUrl = await searchItunesUrl(searchQuery, 'album');
        if (itunesAlbumUrl) {
          links.apple = itunesAlbumUrl;
          links.isDirect = true;
          odesliLinks = await fetchOdesliLinks(itunesAlbumUrl);
        }
      }

      // 5. Merge Odesli links
      if (odesliLinks) {
        links.isDirect = true;
        if (odesliLinks.universal) links.universal = odesliLinks.universal;
        if (odesliLinks.spotify) links.spotify = odesliLinks.spotify;
        if (odesliLinks.apple) links.apple = odesliLinks.apple;
        if (odesliLinks.deezer) links.deezer = odesliLinks.deezer;
        if (odesliLinks.ytmusic) links.ytmusic = odesliLinks.ytmusic;
        if (odesliLinks.youtube) links.youtube = odesliLinks.youtube;
        if (odesliLinks.tidal) links.tidal = odesliLinks.tidal;
        if (odesliLinks.amazon) links.amazon = odesliLinks.amazon;
      }

      // 6. Safe Universal Albumlink (only when valid streaming URL exists)
      if (!links.universal) {
        if (deezerUrl) {
          links.universal = `https://album.link/${deezerUrl}`;
        } else if (links.apple) {
          links.universal = `https://album.link/${links.apple}`;
        }
      }

      // 7. Discogs & MusicBrainz
      if (cleanMb.startsWith('discogs-')) {
        links.discogs = `https://www.discogs.com/release/${cleanMb.replace('discogs-', '')}`;
      } else {
        links.discogs = `https://www.discogs.com/search/?q=${encodeURIComponent(searchQuery)}&type=master`;
      }

      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanMb)) {
        links.musicbrainz = `https://musicbrainz.org/release/${cleanMb}`;
      } else {
        links.musicbrainz = `https://musicbrainz.org/search?query=${encodeURIComponent(searchQuery)}&type=release`;
      }

    } else if (type === 'artist') {
      // 1. Deezer Artist lookup
      const deezerArtists = await searchDeezerArtists(cleanTitle);
      if (deezerArtists.length > 0 && deezerArtists[0].id) {
        links.deezer = `https://www.deezer.com/artist/${deezerArtists[0].id}`;
        links.isDirect = true;
      }

      // 2. iTunes Artist direct link
      const itunesArtistUrl = await searchItunesUrl(cleanTitle, 'musicArtist');
      if (itunesArtistUrl) {
        links.apple = itunesArtistUrl;
        links.isDirect = true;
      }

      // 3. MusicBrainz relations via artist profile (Spotify, Discogs, Official, YouTube)
      const profile = await getArtistProfile(cleanTitle);
      if (profile && Array.isArray(profile.socials)) {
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

      // 4. MusicBrainz Artist link
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanMb)) {
        links.musicbrainz = `https://musicbrainz.org/artist/${cleanMb}`;
        links.isDirect = true;
      } else {
        links.musicbrainz = `https://musicbrainz.org/search?query=${encodeURIComponent(cleanTitle)}&type=artist`;
      }

    }
  } catch (err: any) {
    console.warn('[ShareResolve error]', err?.message);
  }

  // Fallback defaults for any unpopulated platforms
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

  resolveCache.set(cacheKey, { data: links, timestamp: Date.now() });
  return links;
}
