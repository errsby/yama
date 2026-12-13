/**
 * Fast Artist Profile & Dossier Service
 * Combines Deezer (photos, metrics), Wikipedia + Wikidata (bio, labels,
 * influences, instruments, RYM slug), MusicBrainz (curated genres, tags,
 * disambiguation, origin, members, memberOf, aliases, relations), and
 * optional Discogs artist profile enrichment.
 */

import { getDiscogsArtistById, isDiscogsConfigured } from './discogs';
import {
  buildArtistSocialLinks,
  cleanDiscogsProfileText,
  extractDiscogsArtistIdFromUrl,
  fetchWikipediaSummaryByTitle,
  fetchWikidataEnrichment,
  normalizeWikiTitle,
  parseMusicBrainzRichArtist,
  pickBestMusicBrainzArtist,
  resolveWikipediaArtistSummary,
  type ArtistProfileData,
} from '../src/services/artistProfileShared';

export type { ArtistProfileData, ArtistSocialLink, ArtistMemberRelation } from '../src/services/artistProfileShared';

const cache = new Map<string, { data: ArtistProfileData; timestamp: number }>();
const CACHE_TTL_MS = 1000 * 60 * 60; // 1 hour

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs: number,
  userAgent = 'FMSort/1.0.0 ( err@fmsort.local )',
  retryOnRateLimit = false
): Promise<any> {
  const attempt = async (): Promise<{ status: number; json: any }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': userAgent,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      if (!res.ok) return { status: res.status, json: null };
      return { status: res.status, json: await res.json() };
    } catch {
      return { status: 0, json: null };
    } finally {
      clearTimeout(timer);
    }
  };

  const first = await attempt();
  if (first.json !== null) return first.json;
  if (retryOnRateLimit && (first.status === 503 || first.status === 429 || first.status === 0)) {
    await new Promise(resolve => setTimeout(resolve, 1150));
    const second = await attempt();
    return second.json;
  }
  return null;
}

export interface KnownArtistMetaHint {
  mbid?: string;
  wikipediaUrl?: string;
  wikidataId?: string;
  discogsId?: number;
  deezerId?: number;
  bio?: string;
  genres?: string[];
}

// Polite shared MusicBrainz queue (only runs for artists not yet backed by local MB dump)
let mbQueueTail: Promise<void> = Promise.resolve();
let lastMbCallAt = 0;
function scheduleMbRequest<T>(fn: () => Promise<T>): Promise<T> {
  const run = async (): Promise<T> => {
    const now = Date.now();
    const waitMs = Math.max(0, 1100 - (now - lastMbCallAt));
    if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs));
    lastMbCallAt = Date.now();
    return fn();
  };
  const next = mbQueueTail.then(run, run);
  mbQueueTail = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export async function getArtistProfile(
  artistName: string,
  options?: { deepHarvest?: boolean; knownMeta?: KnownArtistMetaHint; skipDiscogs?: boolean; skipDeezer?: boolean }
): Promise<ArtistProfileData> {
  const cleanName = artistName.trim();
  if (!cleanName) {
    return {
      name: '',
      genres: [],
      socials: [],
    };
  }

  const deepHarvest = Boolean(options?.deepHarvest);
  const known = options?.knownMeta;
  const timeoutMs = deepHarvest ? 5500 : 1900;
  const cacheKey = `v2:${cleanName.toLowerCase()}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    const isRich = Boolean(cached.data.bio && cached.data.genres?.length > 0 && cached.data.musicbrainzUrl);
    if (!options?.skipDeezer && (!deepHarvest || isRich)) {
      return cached.data;
    }
  }

  // Wave 1 (Parallel): Deezer + Wikipedia (direct title if known from MB dump) + MusicBrainz (only if missing local mbid)
  const deezerPromise = (async () => {
    if (options?.skipDeezer) return null;
    if (known?.deezerId) {
      const direct = await fetchJsonWithTimeout(
        `https://api.deezer.com/artist/${known.deezerId}`,
        timeoutMs,
        undefined,
        deepHarvest
      );
      if (direct?.id) return direct;
    }
    const json = await fetchJsonWithTimeout(
      `https://api.deezer.com/search/artist?q=${encodeURIComponent(cleanName)}&limit=1`,
      timeoutMs,
      undefined,
      deepHarvest
    );
    return json?.data?.[0] || null;
  })();

  const wikiPromise = (() => {
    if (known?.bio && known.bio.length > 40) {
      return Promise.resolve({ extract: known.bio, url: known.wikipediaUrl } as any);
    }
    if (known?.wikipediaUrl && known.wikipediaUrl.includes('/wiki/')) {
      const slug = decodeURIComponent(known.wikipediaUrl.split('/wiki/').pop() || '').replace(/_/g, ' ');
      if (slug) {
        return fetchWikipediaSummaryByTitle(slug, (url, ms) =>
          fetchJsonWithTimeout(url, deepHarvest ? Math.max(ms, timeoutMs) : ms, undefined, deepHarvest)
        );
      }
    }
    return resolveWikipediaArtistSummary(cleanName, (url, ms) =>
      fetchJsonWithTimeout(url, deepHarvest ? Math.max(ms, timeoutMs) : ms, undefined, deepHarvest)
    );
  })();

  const mbPromise = (async () => {
    if (known?.mbid) return null; // Already populated from MusicBrainz open dump!
    return scheduleMbRequest(async () => {
      const searchUrl = `https://musicbrainz.org/ws/2/artist?query=artist:%22${encodeURIComponent(
        cleanName
      )}%22&fmt=json&limit=5`;
      const searchJson = await fetchJsonWithTimeout(searchUrl, timeoutMs, undefined, deepHarvest);
      const best = pickBestMusicBrainzArtist(searchJson?.artists || [], cleanName);
      if (!best?.id) return null;

      await new Promise(resolve => setTimeout(resolve, 1050));
      const detailUrl = `https://musicbrainz.org/ws/2/artist/${encodeURIComponent(
        best.id
      )}?inc=url-rels+artist-rels+genres+tags+aliases&fmt=json`;
      const detailJson = await fetchJsonWithTimeout(detailUrl, timeoutMs, undefined, deepHarvest);
      return parseMusicBrainzRichArtist(detailJson, best, cleanName);
    });
  })();

  const [deezer, initialWiki, mb] = await Promise.all([deezerPromise, wikiPromise, mbPromise]);

  // Wave 2 (Parallel): Wikidata entity claims + Optional Discogs artist
  const wikidataId = mb?.wikidataId || known?.wikidataId || initialWiki?.wikibaseId;
  const mbDiscogsUrl = mb?.mbUrls.find(u => u.url.includes('discogs.com'))?.url;
  const discogsArtistId = known?.discogsId
    ? String(known.discogsId)
    : mbDiscogsUrl
    ? extractDiscogsArtistIdFromUrl(mbDiscogsUrl)
    : null;

  const wikidataPromise = wikidataId && (!known?.bio || !known?.genres?.length)
    ? fetchWikidataEnrichment(wikidataId, (url, ms) =>
        fetchJsonWithTimeout(url, deepHarvest ? Math.max(ms, timeoutMs) : ms, undefined, deepHarvest)
      )
    : Promise.resolve(null);

  const discogsPromise =
    !options?.skipDiscogs && discogsArtistId && isDiscogsConfigured()
      ? Promise.race([
          getDiscogsArtistById(discogsArtistId),
          new Promise<null>(resolve => setTimeout(() => resolve(null), deepHarvest ? 4500 : 1400)),
        ]).catch(() => null)
      : Promise.resolve(null);

  const [wikidata, discogs] = await Promise.all([wikidataPromise, discogsPromise]);

  // Authoritative Wikipedia reconciliation: if MusicBrainz/Wikidata points to an exact article title, prefer it over name guesses
  let wiki = initialWiki;
  const authoritativeWikiTitle = mb?.mbWikipediaTitle || wikidata?.enwikiTitle;
  if (authoritativeWikiTitle && normalizeWikiTitle(authoritativeWikiTitle) !== normalizeWikiTitle(wiki?.title)) {
    const exactWiki = await fetchWikipediaSummaryByTitle(authoritativeWikiTitle, (url, ms) =>
      fetchJsonWithTimeout(url, deepHarvest ? Math.max(ms, timeoutMs) : ms, undefined, deepHarvest)
    );
    if (exactWiki) wiki = exactWiki;
  }
  // A page found by name that belongs to a different Wikidata entity is a namesake's
  if (known?.wikidataId && wiki?.wikibaseId && wiki.wikibaseId !== known.wikidataId) wiki = null;

  const picture =
    deezer?.picture_xl ||
    deezer?.picture_big ||
    deezer?.picture_medium ||
    wiki?.thumbnail ||
    discogs?.cover_image ||
    '';
  const backdropUrl =
    deezer?.picture_xl ||
    deezer?.picture_big ||
    wiki?.thumbnail ||
    discogs?.cover_image ||
    '';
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

  const bio = wiki?.extract || cleanDiscogsProfileText(discogs?.profile);

  const result: ArtistProfileData = {
    name: cleanName,
    bio: bio || undefined,
    description: wiki?.description || undefined,
    picture: picture || undefined,
    backdropUrl: backdropUrl || undefined,
    artistType: mb?.artistType,
    disambiguation: mb?.disambiguation,
    origin: mb?.origin,
    formed: mb?.formed,
    disbanded: mb?.disbanded,
    country: mb?.country,
    yearsActive: mb?.yearsActive,
    realName: discogs?.realname || undefined,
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

  if (!options?.skipDeezer) cache.set(cacheKey, { data: result, timestamp: Date.now() });
  return result;
}
