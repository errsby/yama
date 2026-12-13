/**
 * Shared Artist Profile / RYM-style Dossier Enrichment Helpers
 * Platform-agnostic (works cleanly in both Node/Bun server and browser fallback).
 */

export type ArtistSocialPlatform =
  | 'deezer'
  | 'spotify'
  | 'apple'
  | 'youtube'
  | 'discogs'
  | 'bandcamp'
  | 'soundcloud'
  | 'wikipedia'
  | 'rym'
  | 'musicbrainz'
  | 'allmusic'
  | 'genius'
  | 'official'
  | 'instagram'
  | 'twitter'
  | 'web';

export interface ArtistSocialLink {
  platform: ArtistSocialPlatform;
  label: string;
  url: string;
}

export interface ArtistMemberRelation {
  name: string;
  role?: string;
  years?: string;
  active?: boolean;
}

export interface ArtistProfileData {
  name: string;
  bio?: string;
  description?: string;
  picture?: string;
  backdropUrl?: string;
  artistType?: string;
  disambiguation?: string;
  origin?: string;
  formed?: string;
  disbanded?: string;
  country?: string;
  yearsActive?: string;
  realName?: string;
  aliases?: string[];
  genres: string[];
  styles?: string[];
  instruments?: string[];
  labels?: string[];
  influences?: string[];
  members?: ArtistMemberRelation[];
  memberOf?: ArtistMemberRelation[];
  relatedArtists?: string[];
  fanCount?: number;
  albumCount?: number;
  deezerId?: number;
  deezerUrl?: string;
  wikipediaUrl?: string;
  musicbrainzUrl?: string;
  rymUrl?: string;
  discogsUrl?: string;
  priorityAll?: boolean;
  priorityFields?: string[];
  socials: ArtistSocialLink[];
}

export interface WikiArtistSummary {
  title?: string;
  extract?: string;
  description?: string;
  url?: string;
  thumbnail?: string;
  wikibaseId?: string;
}

export interface MbRichArtistResult {
  mbid: string;
  musicbrainzUrl: string;
  artistType?: string;
  disambiguation?: string;
  country?: string;
  origin?: string;
  formed?: string;
  disbanded?: string;
  yearsActive?: string;
  genres: string[];
  styles: string[];
  aliases: string[];
  members: ArtistMemberRelation[];
  memberOf: ArtistMemberRelation[];
  relatedArtists: string[];
  mbUrls: { type: string; url: string }[];
  wikidataId?: string;
  mbWikipediaTitle?: string;
}

export interface WikidataArtistEnrichment {
  labels: string[];
  influences: string[];
  instruments: string[];
  rymUrl?: string;
  enwikiTitle?: string;
}

const NOISY_TAG_PATTERNS = [
  /^seen live$/i,
  /^favorite/i,
  /^favourites?$/i,
  /^under \d+ listeners$/i,
  /^spotify$/i,
  /^fixme$/i,
  /^to clean/i,
  /^checked$/i,
  /^\d{4}$/,
];

export function isMusicWikiSummary(combinedText: string): boolean {
  return /music|band|duo|trio|quartet|quintet|singer|songwriter|vocalist|composer|producer|musician|rapper|dj|artist|electronic|techno|house|ambient|idm|rock|metal|pop|hip hop|punk|indie|post-punk|new wave|jazz|folk|soul|classical|soundtrack|record label|discography/i.test(
    combinedText
  );
}

export function isLikelyNonArtistWikiPage(summaryJson: any): boolean {
  if (!summaryJson) return true;
  if (summaryJson.type === 'disambiguation') return true;
  const desc = String(summaryJson.description || '').trim();
  const extractStart = String(summaryJson.extract || '').slice(0, 260);
  const title = String(summaryJson.title || '');

  if (
    /\b(?:studio |live |debut |compilation |remix |video )?album\b|\b(?:song|single|extended play|ep|soundtrack|film|movie|novel|book|television|tv series|episode|video game|musical work)\b/i.test(
      desc
    )
  ) {
    return true;
  }

  if (
    /\bis (?:the|a|an) (?:\d+\w* )?(?:studio |live |debut |compilation |remix )?album by\b|\bis a \d{4} (?:song|single|album|ep|film|novel)\b|\bis a (?:song|single|track) by\b|\b(?:album|song|single) by (?:the )?[A-Z]/i.test(
      extractStart
    )
  ) {
    return true;
  }

  if (/\((?:\d{4} )?(?:album|song|EP|single|film)\)$/i.test(title)) {
    return true;
  }

  return false;
}

export function parseEnWikipediaTitleFromUrl(url: string): string | undefined {
  const match = url.match(/^https?:\/\/en\.wikipedia\.org\/wiki\/([^#?]+)/i);
  if (!match?.[1]) return undefined;
  try {
    return decodeURIComponent(match[1]).replace(/_/g, ' ');
  } catch {
    return match[1].replace(/_/g, ' ');
  }
}

export function normalizeWikiTitle(title?: string): string {
  return (title || '').trim().replace(/_/g, ' ').toLowerCase();
}

function scoreWikiSearchTitle(candidateTitle: string, snippet: string, artistName: string): number {
  const cleanTarget = artistName.trim().toLowerCase();
  const titleLower = candidateTitle.trim().toLowerCase();
  const baseNoParen = titleLower.replace(/\s*\([^)]*\)$/, '').trim();
  let score = 0;

  if (titleLower === cleanTarget) score += 80;
  else if (baseNoParen === cleanTarget) score += 70;
  else if (baseNoParen.replace(/^the\s+/, '') === cleanTarget.replace(/^the\s+/, '')) score += 45;
  else if (titleLower.includes(cleanTarget)) score += 15;
  else score -= 30;

  if (/\((?:[^)]*\b)?(?:band|duo|group|musician|singer|rapper|composer|producer|dj|artist)\b/i.test(titleLower)) {
    score += 40;
  }
  if (/\((?:[^)]*\b)?(?:album|song|ep|single|film|discography)\b/i.test(titleLower)) {
    score -= 80;
  }
  if (/studio album by|song by|single by/i.test(snippet)) {
    score -= 80;
  }
  if (/\b(?:band|musician|singer|post-punk|rock|electronic|duo|producer)\b/i.test(snippet)) {
    score += 15;
  }
  return score;
}

export async function resolveWikipediaArtistSummary(
  artistName: string,
  fetchJson: (url: string, timeoutMs: number) => Promise<any>
): Promise<WikiArtistSummary | null> {
  const toSummary = (json: any): WikiArtistSummary => ({
    title: typeof json.title === 'string' ? json.title : undefined,
    extract: typeof json.extract === 'string' ? json.extract : undefined,
    description: typeof json.description === 'string' ? json.description : undefined,
    url: json.content_urls?.desktop?.page as string | undefined,
    thumbnail: (json.originalimage?.source || json.thumbnail?.source) as string | undefined,
    wikibaseId: typeof json.wikibase_item === 'string' ? json.wikibase_item : undefined,
  });

  // 1. Direct summary title
  const directUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
    artistName.replace(/ /g, '_')
  )}`;
  const directJson = await fetchJson(directUrl, 1600);
  if (directJson && !isLikelyNonArtistWikiPage(directJson)) {
    const combined = `${directJson.description || ''} ${directJson.extract || ''}`;
    if (isMusicWikiSummary(combined)) {
      return toSummary(directJson);
    }
  }

  // 2. Scored Wikipedia search (prevents album/song pages like "Carl and the Passions" matching artist queries)
  const searchQuery = `"${artistName}" (band OR musician OR singer OR rapper OR producer OR group)`;
  const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    searchQuery
  )}&srlimit=5&utf8=&format=json&origin=*`;
  const sJson = await fetchJson(searchUrl, 1600);
  const candidates: any[] = Array.isArray(sJson?.query?.search) ? sJson.query.search : [];
  const ranked = candidates
    .map(c => ({
      title: String(c?.title || ''),
      score: scoreWikiSearchTitle(String(c?.title || ''), String(c?.snippet || ''), artistName),
    }))
    .filter(c => c.title && c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2);

  for (const cand of ranked) {
    const sumUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
      cand.title.replace(/ /g, '_')
    )}`;
    const sumJson = await fetchJson(sumUrl, 1500);
    if (!sumJson || isLikelyNonArtistWikiPage(sumJson)) continue;
    const combined = `${sumJson.description || ''} ${sumJson.extract || ''}`;
    if (isMusicWikiSummary(combined)) {
      return toSummary(sumJson);
    }
  }

  return null;
}

export async function fetchWikipediaSummaryByTitle(
  title: string,
  fetchJson: (url: string, timeoutMs: number) => Promise<any>
): Promise<WikiArtistSummary | null> {
  const cleanTitle = title.trim();
  if (!cleanTitle) return null;
  const sumUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
    cleanTitle.replace(/ /g, '_')
  )}`;
  const sumJson = await fetchJson(sumUrl, 1500);
  if (!sumJson || sumJson.type === 'disambiguation') return null;
  return {
    title: typeof sumJson.title === 'string' ? sumJson.title : cleanTitle,
    extract: typeof sumJson.extract === 'string' ? sumJson.extract : undefined,
    description: typeof sumJson.description === 'string' ? sumJson.description : undefined,
    url: sumJson.content_urls?.desktop?.page as string | undefined,
    thumbnail: (sumJson.originalimage?.source || sumJson.thumbnail?.source) as string | undefined,
    wikibaseId: typeof sumJson.wikibase_item === 'string' ? sumJson.wikibase_item : undefined,
  };
}

export function normalizeTagLabel(raw: string): string {
  const clean = raw.trim();
  if (!clean) return '';
  if (clean === clean.toUpperCase() && clean.length <= 5) return clean;
  return clean.replace(/\b([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

function isUsefulTag(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length < 2 || trimmed.length > 42) return false;
  return !NOISY_TAG_PATTERNS.some(rx => rx.test(trimmed));
}

export function extractWikidataIdFromUrl(url: string): string | undefined {
  const match = url.match(/wikidata\.org\/wiki\/(Q\d+)/i);
  return match?.[1]?.toUpperCase();
}

export function extractDiscogsArtistIdFromUrl(url: string): number | null {
  const match = url.match(/discogs\.com\/(?:[a-z]{2}\/)?artist\/(\d+)/i);
  if (!match?.[1]) return null;
  const parsed = parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function cleanDiscogsProfileText(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .replace(/\[(?:a|l|m|r|b|url)=([^\]]+)\]/gi, '$1')
    .replace(/\[\/?(?:a|l|m|r|b|i|u|url)\]/gi, '')
    .replace(/\[(?:a|l|m|r)(\d+)\]/gi, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return cleaned || undefined;
}

export function scoreMusicBrainzArtistCandidate(candidate: any, targetName: string): number {
  const target = targetName.trim().toLowerCase();
  const candName = String(candidate?.name || '').trim().toLowerCase();
  const sortName = String(candidate?.['sort-name'] || '').trim().toLowerCase();
  let score = typeof candidate?.score === 'number' ? candidate.score : 0;

  if (candName === target) score += 60;
  else if (candName.replace(/^the\s+/i, '') === target.replace(/^the\s+/i, '')) score += 35;
  else if (sortName === target) score += 20;

  if (candidate?.type) score += 10;
  if (candidate?.['life-span']?.begin) score += 10;
  if (candidate?.country || candidate?.area?.name) score += 8;
  if (Array.isArray(candidate?.tags) && candidate.tags.length > 0) score += 10;
  if (candidate?.disambiguation && /tribute|cover band/i.test(String(candidate.disambiguation))) {
    score -= 35;
  }
  return score;
}

export function pickBestMusicBrainzArtist(artists: any[], targetName: string): any | null {
  if (!Array.isArray(artists) || artists.length === 0) return null;
  let best = artists[0] ?? null;
  let bestScore = best ? scoreMusicBrainzArtistCandidate(best, targetName) : -Infinity;
  for (let i = 1; i < artists.length; i++) {
    const cand = artists[i];
    if (!cand) continue;
    const s = scoreMusicBrainzArtistCandidate(cand, targetName);
    if (s > bestScore) {
      best = cand;
      bestScore = s;
    }
  }
  return best;
}

function formatRelationYears(begin?: string | null, end?: string | null, ended?: boolean): string | undefined {
  const b = begin ? String(begin).slice(0, 4) : '';
  const e = end ? String(end).slice(0, 4) : ended ? 'Ended' : b ? 'Present' : '';
  if (!b && !e) return undefined;
  if (b && e) return b === e ? b : `${b}–${e}`;
  return b || e;
}

export function parseMusicBrainzRichArtist(detail: any, searchFallback: any, artistName: string): MbRichArtistResult {
  const a = detail || searchFallback || {};
  const mbid = String(a.id || searchFallback?.id || '');

  const countryCode = a.country || searchFallback?.country || '';
  const areaName = a.area?.name || searchFallback?.area?.name || '';
  const beginAreaName = a['begin-area']?.name || searchFallback?.['begin-area']?.name || '';

  const originParts: string[] = [];
  if (beginAreaName) originParts.push(beginAreaName);
  if (areaName && areaName.toLowerCase() !== beginAreaName.toLowerCase()) {
    originParts.push(areaName);
  } else if (!areaName && countryCode && countryCode.toLowerCase() !== beginAreaName.toLowerCase()) {
    originParts.push(countryCode);
  }
  const origin = originParts.join(', ') || countryCode || '';
  const country = countryCode || areaName || '';

  const life = a['life-span'] || searchFallback?.['life-span'];
  let formed = '';
  let disbanded = '';
  let yearsActive = '';
  if (life) {
    const beginYear = life.begin ? String(life.begin).slice(0, 4) : '';
    const endYear = life.end ? String(life.end).slice(0, 4) : life.ended ? 'Ended' : 'Present';
    if (life.begin) formed = String(life.begin);
    if (life.end) disbanded = String(life.end);
    else if (life.ended) disbanded = 'Ended';
    if (beginYear) yearsActive = `${beginYear} – ${endYear}`;
  }

  // Curated MB genres + community tags
  const rawGenres: { name: string; count: number }[] = Array.isArray(a.genres) ? a.genres : [];
  const rawTags: { name: string; count: number }[] =
    Array.isArray(a.tags) && a.tags.length > 0
      ? a.tags
      : Array.isArray(searchFallback?.tags)
        ? searchFallback.tags
        : [];

  const genres: string[] = [];
  const seenGenreKeys = new Set<string>();

  for (const g of [...rawGenres].sort((x, y) => (y.count || 0) - (x.count || 0))) {
    const name = String(g?.name || '').trim();
    if (!isUsefulTag(name)) continue;
    const key = name.toLowerCase();
    if (seenGenreKeys.has(key)) continue;
    seenGenreKeys.add(key);
    genres.push(normalizeTagLabel(name));
    if (genres.length >= 8) break;
  }

  const styles: string[] = [];
  for (const t of [...rawTags].sort((x, y) => (y.count || 0) - (x.count || 0))) {
    const name = String(t?.name || '').trim();
    if (!isUsefulTag(name)) continue;
    const key = name.toLowerCase();
    if (genres.length < 6 && !seenGenreKeys.has(key) && rawGenres.length === 0) {
      seenGenreKeys.add(key);
      genres.push(normalizeTagLabel(name));
    } else if (!seenGenreKeys.has(key)) {
      seenGenreKeys.add(key);
      styles.push(normalizeTagLabel(name));
      if (styles.length >= 12) break;
    }
  }

  // Aliases
  const selfLower = artistName.trim().toLowerCase();
  const aliasSet = new Set<string>();
  const aliases: string[] = [];
  for (const al of Array.isArray(a.aliases) ? a.aliases : []) {
    const n = String(al?.name || '').trim();
    if (!n || n.toLowerCase() === selfLower || aliasSet.has(n.toLowerCase())) continue;
    if (al?.type === 'Search hint') continue;
    aliasSet.add(n.toLowerCase());
    aliases.push(n);
    if (aliases.length >= 6) break;
  }

  // URL relations + Artist relations (members, member of, collaborations)
  const mbUrls: { type: string; url: string }[] = [];
  const membersMap = new Map<string, { name: string; roles: Set<string>; years?: string; active: boolean }>();
  const memberOfMap = new Map<string, { name: string; roles: Set<string>; years?: string; active: boolean }>();
  const relatedSet = new Set<string>();
  const relatedArtists: string[] = [];
  let wikidataId: string | undefined;
  let mbWikipediaTitle: string | undefined;

  for (const rel of Array.isArray(a.relations) ? a.relations : []) {
    if (rel?.url?.resource) {
      const resource = String(rel.url.resource);
      const relType = String(rel.type || '');
      mbUrls.push({ type: relType, url: resource });
      if (!wikidataId && (relType === 'wikidata' || resource.includes('wikidata.org/wiki/'))) {
        wikidataId = extractWikidataIdFromUrl(resource);
      }
      if (!mbWikipediaTitle && resource.includes('en.wikipedia.org/wiki/')) {
        mbWikipediaTitle = parseEnWikipediaTitleFromUrl(resource);
      }
      continue;
    }

    const relArtistName = String(rel?.artist?.name || '').trim();
    if (!relArtistName || relArtistName.toLowerCase() === selfLower) continue;

    const relType = String(rel.type || '').toLowerCase();
    const attrs: string[] = Array.isArray(rel.attributes)
      ? rel.attributes.map((x: any) => String(x).trim()).filter(Boolean)
      : [];
    const years = formatRelationYears(rel.begin, rel.end, rel.ended);
    const active = !rel.ended && !rel.end;

    if (relType === 'member of band') {
      const targetMap = rel.direction === 'forward' ? memberOfMap : membersMap;
      const key = relArtistName.toLowerCase();
      const existing = targetMap.get(key);
      if (existing) {
        for (const attr of attrs) existing.roles.add(attr);
        if (active) existing.active = true;
        if (!existing.years && years) existing.years = years;
      } else {
        targetMap.set(key, {
          name: relArtistName,
          roles: new Set(attrs),
          years,
          active,
        });
      }
    } else if (
      relType === 'collaboration' ||
      relType === 'subgroup' ||
      relType === 'supporting musician' ||
      relType === 'instrumental supporting musician' ||
      relType === 'vocal supporting musician'
    ) {
      const key = relArtistName.toLowerCase();
      if (!relatedSet.has(key) && relatedArtists.length < 10) {
        relatedSet.add(key);
        relatedArtists.push(relArtistName);
      }
    }
  }

  const toMemberArray = (map: Map<string, { name: string; roles: Set<string>; years?: string; active: boolean }>) =>
    Array.from(map.values())
      .sort((x, y) => Number(y.active) - Number(x.active))
      .slice(0, 18)
      .map(item => ({
        name: item.name,
        role: item.roles.size > 0 ? Array.from(item.roles).slice(0, 3).join(', ') : undefined,
        years: item.years,
        active: item.active,
      }));

  return {
    mbid,
    musicbrainzUrl: mbid ? `https://musicbrainz.org/artist/${mbid}` : '',
    artistType: a.type ? String(a.type) : undefined,
    disambiguation: a.disambiguation ? String(a.disambiguation) : undefined,
    country: country || undefined,
    origin: origin || undefined,
    formed: formed || undefined,
    disbanded: disbanded || undefined,
    yearsActive: yearsActive || undefined,
    genres,
    styles,
    aliases,
    members: toMemberArray(membersMap),
    memberOf: toMemberArray(memberOfMap),
    relatedArtists,
    mbUrls,
    wikidataId,
    mbWikipediaTitle,
  };
}

function extractClaimEntityIds(claims: any, prop: string, limit = 8): string[] {
  const list = claims?.[prop];
  if (!Array.isArray(list)) return [];
  const ids: string[] = [];
  for (const stmt of list) {
    const id = stmt?.mainsnak?.datavalue?.value?.id;
    if (typeof id === 'string' && /^Q\d+$/i.test(id)) {
      ids.push(id.toUpperCase());
      if (ids.length >= limit) break;
    }
  }
  return ids;
}

function extractClaimString(claims: any, prop: string): string | undefined {
  const list = claims?.[prop];
  if (!Array.isArray(list) || list.length === 0) return undefined;
  const val = list[0]?.mainsnak?.datavalue?.value;
  return typeof val === 'string' && val.trim() ? val.trim() : undefined;
}

/**
 * Fetches structured labels, influences, instruments, and exact RateYourMusic slug (P5404)
 * from Wikidata in at most 2 fast JSON requests.
 */
export async function fetchWikidataEnrichment(
  wikidataId: string,
  fetchJson: (url: string, timeoutMs: number) => Promise<any>
): Promise<WikidataArtistEnrichment | null> {
  if (!/^Q\d+$/i.test(wikidataId)) return null;
  try {
    const entityUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(
      wikidataId
    )}&props=claims|sitelinks&sitefilter=enwiki&format=json&origin=*`;
    const json = await fetchJson(entityUrl, 1500);
    const entity = json?.entities?.[wikidataId];
    const claims = entity?.claims;
    if (!claims) return null;

    const rawEnwikiTitle = entity?.sitelinks?.enwiki?.title;
    const enwikiTitle = typeof rawEnwikiTitle === 'string' && rawEnwikiTitle.trim() ? rawEnwikiTitle.trim() : undefined;

    const rymSlug = extractClaimString(claims, 'P5404');
    const rymUrl = rymSlug
      ? `https://rateyourmusic.com/artist/${rymSlug.replace(/^artist\//i, '')}`
      : undefined;

    const labelIds = extractClaimEntityIds(claims, 'P264', 8); // record label
    const influenceIds = extractClaimEntityIds(claims, 'P737', 8); // influenced by
    const instrumentIds = extractClaimEntityIds(claims, 'P1303', 8); // instrument

    const allTargetIds = Array.from(new Set([...labelIds, ...influenceIds, ...instrumentIds]));
    const labelMap = new Map<string, string>();

    if (allTargetIds.length > 0) {
      const batchUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(
        allTargetIds.join('|')
      )}&props=labels&languages=en&format=json&origin=*`;
      const labelsJson = await fetchJson(batchUrl, 1200);
      const entities = labelsJson?.entities || {};
      for (const id of allTargetIds) {
        const text = entities?.[id]?.labels?.en?.value;
        if (typeof text === 'string' && text.trim()) {
          labelMap.set(id, text.trim());
        }
      }
    }

    const resolveList = (ids: string[]) =>
      Array.from(
        new Set(
          ids
            .map(id => labelMap.get(id))
            .filter((v): v is string => Boolean(v))
        )
      );

    return {
      labels: resolveList(labelIds),
      influences: resolveList(influenceIds),
      instruments: resolveList(instrumentIds),
      rymUrl,
      enwikiTitle,
    };
  } catch {
    return null;
  }
}

export function buildArtistSocialLinks(params: {
  cleanName: string;
  deezerUrl?: string;
  wikipediaUrl?: string;
  mbUrls?: { type: string; url: string }[];
  musicbrainzUrl?: string;
  rymUrl?: string;
}): {
  socials: ArtistSocialLink[];
  discogsUrl?: string;
  resolvedRymUrl: string;
} {
  const { cleanName, deezerUrl, wikipediaUrl, mbUrls = [], musicbrainzUrl, rymUrl } = params;
  const socialsMap = new Map<string, ArtistSocialLink>();

  const mbRym = mbUrls.find(u => u.url.includes('rateyourmusic.com'));
  const resolvedRymUrl =
    rymUrl ||
    mbRym?.url ||
    `https://rateyourmusic.com/search?searchterm=${encodeURIComponent(cleanName)}&searchtype=a`;

  socialsMap.set('rym', {
    platform: 'rym',
    label: 'RateYourMusic',
    url: resolvedRymUrl,
  });

  if (deezerUrl) {
    socialsMap.set('deezer', { platform: 'deezer', label: 'Deezer', url: deezerUrl });
  }

  const mbSpotify = mbUrls.find(u => u.url.includes('spotify.com'));
  socialsMap.set('spotify', {
    platform: 'spotify',
    label: 'Spotify',
    url: mbSpotify ? mbSpotify.url : `https://open.spotify.com/search/${encodeURIComponent(cleanName)}`,
  });

  const mbApple = mbUrls.find(u => u.url.includes('apple.com'));
  if (mbApple) {
    socialsMap.set('apple', { platform: 'apple', label: 'Apple Music', url: mbApple.url });
  }

  const mbBandcamp = mbUrls.find(u => u.url.includes('bandcamp.com'));
  socialsMap.set('bandcamp', {
    platform: 'bandcamp',
    label: 'Bandcamp',
    url: mbBandcamp ? mbBandcamp.url : `https://bandcamp.com/search?q=${encodeURIComponent(cleanName)}`,
  });

  const mbSoundcloud = mbUrls.find(u => u.url.includes('soundcloud.com'));
  socialsMap.set('soundcloud', {
    platform: 'soundcloud',
    label: 'SoundCloud',
    url: mbSoundcloud ? mbSoundcloud.url : `https://soundcloud.com/search/people?q=${encodeURIComponent(cleanName)}`,
  });

  const mbDiscogs = mbUrls.find(u => u.url.includes('discogs.com'));
  const discogsUrl =
    mbDiscogs?.url || `https://www.discogs.com/search/?q=${encodeURIComponent(cleanName)}&type=artist`;
  socialsMap.set('discogs', {
    platform: 'discogs',
    label: 'Discogs',
    url: discogsUrl,
  });

  if (musicbrainzUrl) {
    socialsMap.set('musicbrainz', {
      platform: 'musicbrainz',
      label: 'MusicBrainz',
      url: musicbrainzUrl,
    });
  }

  const mbAllMusic = mbUrls.find(u => u.url.includes('allmusic.com'));
  if (mbAllMusic) {
    socialsMap.set('allmusic', { platform: 'allmusic', label: 'AllMusic', url: mbAllMusic.url });
  }

  const mbGenius = mbUrls.find(u => u.url.includes('genius.com'));
  if (mbGenius) {
    socialsMap.set('genius', { platform: 'genius', label: 'Genius', url: mbGenius.url });
  }

  const mbYoutube = mbUrls.find(u => u.url.includes('youtube.com'));
  socialsMap.set('youtube', {
    platform: 'youtube',
    label: 'YouTube',
    url: mbYoutube
      ? mbYoutube.url
      : `https://www.youtube.com/results?search_query=${encodeURIComponent(`${cleanName} official music`)}`,
  });

  if (wikipediaUrl) {
    socialsMap.set('wikipedia', { platform: 'wikipedia', label: 'Wikipedia', url: wikipediaUrl });
  }

  const mbTwitter = mbUrls.find(u => /(?:^|https?:\/\/(?:www\.)?)(?:twitter\.com|x\.com)\//i.test(u.url));
  if (mbTwitter) {
    socialsMap.set('twitter', { platform: 'twitter', label: 'X / Twitter', url: mbTwitter.url });
  }

  const mbInstagram = mbUrls.find(u => u.url.includes('instagram.com'));
  if (mbInstagram) {
    socialsMap.set('instagram', { platform: 'instagram', label: 'Instagram', url: mbInstagram.url });
  }

  const mbOfficial = mbUrls.find(u => u.type === 'official homepage');
  if (mbOfficial) {
    socialsMap.set('official', { platform: 'official', label: 'Official Site', url: mbOfficial.url });
  }

  return {
    socials: Array.from(socialsMap.values()),
    discogsUrl: mbDiscogs?.url,
    resolvedRymUrl,
  };
}
