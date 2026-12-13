import type { Database } from 'bun:sqlite';
import { db } from './db';

export type MediaSubsectionKey =
  | 'headlines'
  | 'releases'
  | 'business'
  | 'live'
  | 'culture'
  | 'tech';

export interface MediaSourceRef {
  name: string;
  url: string;
  title: string;
  publishedAt: string;
}

export interface MediaNewsArticle {
  id: string;
  title: string;
  summary: string;
  url: string;
  sourceName: string;
  sourceDomain: string;
  sourceKind: 'google_news' | 'music_press';
  publishedAt: string;
  timestamp: number;
  imageUrl?: string;
  subsection: MediaSubsectionKey;
  subsectionLabel: string;
  importanceScore: number;
  importanceReason: string;
  clusterSize: number;
  relatedSources: MediaSourceRef[];
  matchedArtists: string[];
  inLibrary: boolean;
  detectedArtist?: string;
  previewTrack?: {
    id: number;
    title: string;
    artist: string;
    album: string;
    duration: number;
    coverUrl: string;
    previewUrl: string;
  };
}

export interface MediaChartTrack {
  id: number;
  position: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  coverUrl: string;
  previewUrl: string;
  rank: number;
}

export interface MediaChartAlbum {
  id: number;
  position: number;
  title: string;
  artist: string;
  coverUrl: string;
}

export interface MediaSubsectionFeed {
  key: MediaSubsectionKey;
  label: string;
  kicker: string;
  accentColor: string;
  articles: MediaNewsArticle[];
}

export interface MediaArchiveSummary {
  dateKey: string;
  editionDate: string;
  generatedAt: string;
  leadTitle: string;
  storyCount: number;
  sourcesCount: number;
  diffRatio: number;
}

export interface MediaNewsResponse {
  generatedAt: string;
  cached: boolean;
  stale: boolean;
  editionDate: string;
  isArchived?: boolean;
  archiveDateKey?: string | null;
  diffRatio?: number;
  availableArchives?: MediaArchiveSummary[];
  heroStory: MediaNewsArticle | null;
  secondaryStories: MediaNewsArticle[];
  rankedWire: MediaNewsArticle[];
  carouselSubsections: MediaSubsectionFeed[];
  charts: {
    tracks: MediaChartTrack[];
    albums: MediaChartAlbum[];
  };
  libraryMatchedCount: number;
  stats: {
    rawFetched: number;
    clusteredStories: number;
    sourcesCount: number;
    googleNewsFeeds: number;
    musicPressFeeds: number;
  };
}

export interface RawFeedItem {
  title: string;
  link: string;
  pubDate: string;
  summary: string;
  sourceName: string;
  sourceUrl: string;
  imageUrl?: string;
  feedKind: 'google_news' | 'music_press';
  hintSubsection: MediaSubsectionKey;
}

interface FeedSourceConfig {
  id: string;
  url: string;
  sourceName: string;
  feedKind: 'google_news' | 'music_press';
  hintSubsection: MediaSubsectionKey;
}

export const SUBSECTION_META: Record<
  MediaSubsectionKey,
  { label: string; kicker: string; accentColor: string }
> = {
  headlines: {
    label: 'Top Headlines',
    kicker: 'Front Page · Ranked by Importance',
    accentColor: '#f3a87b',
  },
  releases: {
    label: 'Releases & Criticism',
    kicker: 'Albums, Singles & Reviews',
    accentColor: '#60a5fa',
  },
  business: {
    label: 'Industry & Business',
    kicker: 'Labels, Streaming & Catalogs',
    accentColor: '#fbbf24',
  },
  live: {
    label: 'Live & Festivals',
    kicker: 'Tours, Venues & Lineups',
    accentColor: '#34d399',
  },
  culture: {
    label: 'Scenes & Culture',
    kicker: 'Profiles, Heritage & Movements',
    accentColor: '#c084fc',
  },
  tech: {
    label: 'Audio & Tech',
    kicker: 'Gear, Production & AI',
    accentColor: '#38bdf8',
  },
};

const FEED_SOURCES: FeedSourceConfig[] = [
  {
    id: 'gn-top',
    url: 'https://news.google.com/rss/search?q=(music+OR+album+OR+%22record+label%22+OR+billboard+OR+grammy)+when:5d&hl=en-US&gl=US&ceid=US:en',
    sourceName: 'Google News · Top Music',
    feedKind: 'google_news',
    hintSubsection: 'headlines',
  },
  {
    id: 'gn-releases',
    url: 'https://news.google.com/rss/search?q=(%22new+album%22+OR+%22album+review%22+OR+%22debut+album%22+OR+%22new+single%22+OR+%22surprise+album%22)+music+when:7d&hl=en-US&gl=US&ceid=US:en',
    sourceName: 'Google News · Releases',
    feedKind: 'google_news',
    hintSubsection: 'releases',
  },
  {
    id: 'gn-business',
    url: 'https://news.google.com/rss/search?q=(%22music+industry%22+OR+%22Spotify%22+OR+%22Apple+Music%22+OR+%22Universal+Music%22+OR+%22Live+Nation%22+OR+%22vinyl+sales%22+OR+%22streaming+royalties%22)+when:10d&hl=en-US&gl=US&ceid=US:en',
    sourceName: 'Google News · Business',
    feedKind: 'google_news',
    hintSubsection: 'business',
  },
  {
    id: 'gn-live',
    url: 'https://news.google.com/rss/search?q=(%22world+tour%22+OR+%22music+festival%22+OR+Coachella+OR+Glastonbury+OR+%22concert+tour%22+OR+headliner)+music+when:10d&hl=en-US&gl=US&ceid=US:en',
    sourceName: 'Google News · Live',
    feedKind: 'google_news',
    hintSubsection: 'live',
  },
  {
    id: 'gn-tech',
    url: 'https://news.google.com/rss/search?q=(synthesizer+OR+%22music+production%22+OR+%22AI+music%22+OR+%22Dolby+Atmos%22+OR+turntable+OR+Ableton)+when:14d&hl=en-US&gl=US&ceid=US:en',
    sourceName: 'Google News · Audio & Tech',
    feedKind: 'google_news',
    hintSubsection: 'tech',
  },
  {
    id: 'rss-pitchfork',
    url: 'https://pitchfork.com/feed/feed-news/rss',
    sourceName: 'Pitchfork',
    feedKind: 'music_press',
    hintSubsection: 'releases',
  },
  {
    id: 'rss-mbw',
    url: 'https://www.musicbusinessworldwide.com/feed/',
    sourceName: 'Music Business Worldwide',
    feedKind: 'music_press',
    hintSubsection: 'business',
  },
  {
    id: 'rss-stereogum',
    url: 'https://www.stereogum.com/feed/',
    sourceName: 'Stereogum',
    feedKind: 'music_press',
    hintSubsection: 'culture',
  },
  {
    id: 'rss-nme',
    url: 'https://www.nme.com/news/music/feed',
    sourceName: 'NME',
    feedKind: 'music_press',
    hintSubsection: 'headlines',
  },
  {
    id: 'rss-consequence',
    url: 'https://consequence.net/feed/',
    sourceName: 'Consequence',
    feedKind: 'music_press',
    hintSubsection: 'culture',
  },
];

const PUBLISHER_AUTHORITY: Array<{ match: RegExp; weight: number }> = [
  { match: /\bfinancial times\b|\bft\.com\b/i, weight: 24 },
  { match: /\bnew york times\b|\bnytimes\b/i, weight: 22 },
  { match: /\bwall street journal\b|\bwsj\b/i, weight: 22 },
  { match: /\bbloomberg\b|\breuters\b|\bassociated press\b|\bap news\b/i, weight: 21 },
  { match: /\bmusic business worldwide\b/i, weight: 21 },
  { match: /\bbillboard\b/i, weight: 20 },
  { match: /\bpitchfork\b/i, weight: 20 },
  { match: /\brolling stone\b/i, weight: 19 },
  { match: /\bthe guardian\b|\bbbc\b|\bnpr\b/i, weight: 19 },
  { match: /\bvariety\b|\bthe hollywood reporter\b/i, weight: 17 },
  { match: /\bstereogum\b|\bresident advisor\b|\bbandcamp\b/i, weight: 17 },
  { match: /\bnme\b|\bconsequence\b|\bmixmag\b|\bspin\b|\bbrooklynvegan\b/i, weight: 16 },
  { match: /\bmusicradar\b|\bsound on sound\b|\bheadphonesty\b|\bwhat hi-fi\b/i, weight: 15 },
  { match: /\bforbes\b|\bthe verge\b|\bwired\b|\btechcrunch\b/i, weight: 15 },
];

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'of', 'in', 'on', 'at', 'to', 'for',
  'with', 'by', 'from', 'as', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'this', 'that', 'these', 'those', 'it', 'its', 'his', 'her', 'their', 'our',
  'new', 'music', 'song', 'songs', 'album', 'albums', 'track', 'tracks', 'band',
  'artist', 'artists', 'says', 'reveals', 'shares', 'announces', 'announced',
  'releases', 'released', 'drops', 'watch', 'listen', 'here', 'now', 'over',
  'after', 'before', 'into', 'about', 'first', 'more', 'all', 'out', 'off',
  'up', 'via', 'why', 'how', 'what', 'when', 'will', 'has', 'have', 'had',
]);

const MUSIC_RELEVANCE_TERMS = [
  'album', 'ep', 'lp', 'single', 'track', 'song', 'music', 'musician', 'singer',
  'songwriter', 'rapper', 'dj', 'producer', 'band', 'tour', 'concert', 'festival',
  'coachella', 'glastonbury', 'grammy', 'grammys', 'billboard', 'spotify',
  'apple music', 'deezer', 'tidal', 'vinyl', 'record label', 'record store',
  'universal music', 'sony music', 'warner music', 'live nation', 'ticketmaster',
  'guitar', 'synthesizer', 'synth', 'orchestra', 'symphony', 'jazz', 'hip-hop',
  'hip hop', 'indie', 'rock', 'punk', 'metal', 'electronic', 'techno', 'house',
  'folk', 'pop', 'r&b', 'soul', 'soundtrack', 'debut', 'reissue', 'remix',
  'livestream', 'setlist', 'headliner', 'residency', 'recording', 'studio',
  'audio', 'dolby atmos', 'ableton', 'turntable', 'saxophonist', 'pianist',
  'drummer', 'vocalist', 'k-pop', 'afrobeats', 'latin music', 'country music',
];

const NON_MUSIC_SPAM_TERMS = [
  'promo code', 'coupon code', 'black friday deal', 'cyber monday', 'horoscope',
  'crossword', 'wordle', 'fantasy football', 'nfl draft', 'nba trade', 'mlb ',
  'nhl ', 'premier league', 'stock price target', 'mortgage rate',
];

const CACHE_TTL_MS = 30 * 60 * 1000;
const DEEZER_ART_CACHE_TTL_MS = 60 * 60 * 1000;
export const DAILY_ARCHIVE_MIN_DIFF_RATIO = 0.4;

type CachedBaseResponse = Omit<
  MediaNewsResponse,
  'cached' | 'stale' | 'libraryMatchedCount' | 'isArchived' | 'archiveDateKey' | 'diffRatio' | 'availableArchives'
>;

let cachedMediaBundle: {
  expiresAt: number;
  baseResponse: CachedBaseResponse;
} | null = null;
let inFlightCuration: Promise<CachedBaseResponse> | null = null;

const deezerArtCache = new Map<
  string,
  { expiresAt: number; coverUrl?: string; previewTrack?: MediaNewsArticle['previewTrack'] }
>();

export function decodeHtmlEntities(input: string): string {
  if (!input) return '';
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : '';
    });
}

export function stripHtml(input: string): string {
  const decoded = decodeHtmlEntities(input);
  return decoded
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeHttpUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function extractTag(block: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`, 'i');
  const match = block.match(re);
  return match?.[1] ? match[1].trim() : '';
}

function extractAttr(block: string, tagName: string, attrName: string): string {
  const re = new RegExp(`<${tagName}\\b[^>]*\\b${attrName}=["']([^"']+)["'][^>]*>`, 'i');
  const match = block.match(re);
  return match?.[1] ? decodeHtmlEntities(match[1].trim()) : '';
}

function extractImageFromItem(block: string, descriptionHtml: string): string | undefined {
  const candidates = [
    extractAttr(block, 'media:thumbnail', 'url'),
    extractAttr(block, 'media:content', 'url'),
    extractAttr(block, 'enclosure', 'url'),
  ];
  for (const c of candidates) {
    const safe = sanitizeHttpUrl(c);
    if (safe && !/googleusercontent\.com\/-DR60l-K8vnyi/i.test(safe)) {
      return safe;
    }
  }
  const imgMatch = decodeHtmlEntities(descriptionHtml).match(/<img[^>]+src=["']([^"']+)["']/i);
  if (imgMatch?.[1]) {
    const safe = sanitizeHttpUrl(imgMatch[1]);
    if (safe && !/pixel|1x1|feedburner|gravatar/i.test(safe)) {
      return safe;
    }
  }
  return undefined;
}

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

export function cleanHeadlineAndSource(
  rawTitle: string,
  fallbackSourceName: string,
  feedKind: 'google_news' | 'music_press'
): { title: string; sourceName: string } {
  const decoded = stripHtml(rawTitle);
  if (feedKind === 'google_news') {
    const sepIdx = decoded.lastIndexOf(' - ');
    if (sepIdx > 12) {
      const candidateHeadline = decoded.slice(0, sepIdx).trim();
      const candidateSource = decoded.slice(sepIdx + 3).trim();
      if (candidateSource.length > 0 && candidateSource.length <= 48) {
        return {
          title: candidateHeadline,
          sourceName: candidateSource || fallbackSourceName,
        };
      }
    }
  }
  return {
    title: decoded,
    sourceName: fallbackSourceName,
  };
}

export function parseRssItems(xml: string, config: FeedSourceConfig): RawFeedItem[] {
  const items: RawFeedItem[] = [];
  const itemMatches = xml.matchAll(/<item\b[\s\S]*?<\/item>/gi);
  for (const m of itemMatches) {
    const block = m[0];
    const rawTitle = extractTag(block, 'title');
    const rawLink = extractTag(block, 'link');
    const pubDate = stripHtml(extractTag(block, 'pubDate'));
    const rawDesc = extractTag(block, 'description');
    const rawContent = extractTag(block, 'content:encoded');
    const sourceTagName = stripHtml(extractTag(block, 'source'));
    const sourceTagUrl = extractAttr(block, 'source', 'url');

    const link = sanitizeHttpUrl(decodeHtmlEntities(rawLink).trim());
    if (!rawTitle || !link) continue;

    const { title, sourceName } = cleanHeadlineAndSource(
      rawTitle,
      sourceTagName || config.sourceName,
      config.feedKind
    );
    if (!title || title.length < 10) continue;

    let summary = stripHtml(rawDesc || rawContent);
    // Google News descriptions repeat the headline + publisher name; avoid noisy duplication
    if (config.feedKind === 'google_news') {
      const normalizedSummary = summary.toLowerCase();
      const normalizedTitle = title.toLowerCase();
      if (
        normalizedSummary.startsWith(normalizedTitle) &&
        summary.length <= title.length + sourceName.length + 18
      ) {
        summary = '';
      }
    }
    if (summary.length > 260) {
      summary = `${summary.slice(0, 256).trimEnd()}…`;
    }

    const imageUrl = extractImageFromItem(block, rawDesc || rawContent);

    items.push({
      title,
      link,
      pubDate,
      summary,
      sourceName: sourceTagName || sourceName,
      sourceUrl: sanitizeHttpUrl(sourceTagUrl) || link,
      imageUrl,
      feedKind: config.feedKind,
      hintSubsection: config.hintSubsection,
    });
  }
  return items;
}

export function isMusicRelevant(item: RawFeedItem): boolean {
  const hay = `${item.title} ${item.summary} ${item.sourceName}`.toLowerCase();
  for (const spam of NON_MUSIC_SPAM_TERMS) {
    if (hay.includes(spam)) return false;
  }
  if (
    item.feedKind === 'music_press' &&
    /pitchfork|music business worldwide|stereogum|nme/i.test(item.sourceName)
  ) {
    // Direct dedicated music feeds are relevant unless clearly pure TV/film gossip
    if (/\b(kelsey grammer|sitcom|season finale|box office|nfl|nba|mlb)\b/i.test(hay)) {
      return MUSIC_RELEVANCE_TERMS.some(term => hay.includes(term));
    }
    return true;
  }
  return MUSIC_RELEVANCE_TERMS.some(term => hay.includes(term));
}

export function tokenizeHeadline(title: string): string[] {
  const clean = title
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ');
  const tokens = clean.split(/\s+/).filter(Boolean);
  return Array.from(
    new Set(tokens.filter(t => t.length >= 3 && !STOPWORDS.has(t)))
  );
}

export function classifySubsection(item: RawFeedItem): MediaSubsectionKey {
  const hay = `${item.title} ${item.summary}`.toLowerCase();

  if (
    /\b(spotify|apple music|deezer|universal music|sony music|warner music|live nation|ticketmaster|aeg|ipo|valuation|acquisition|royalt|copyright|lawsuit|settlement|antitrust|streaming|label|executive|gm |ceo |market share|vinyl sales|revenue|billion|million deal|publisher)\b/i.test(
      hay
    )
  ) {
    return 'business';
  }

  if (
    /\b(tour|world tour|festival|coachella|glastonbury|primavera|lollapalooza|bonnaroo|headliner|residency|arena|stadium|concert|live show|setlist|lineup|on sale|tickets)\b/i.test(
      hay
    )
  ) {
    return 'live';
  }

  if (
    /\b(synthesizer|synth|ableton|pro tools|dolby atmos|spatial audio|turntable|headphone|vinyl pressing|ai music|artificial intelligence|deepfake|stem|plugin|daw|audio gear|guitar pedal|fender|gibson|roland|korg|moog)\b/i.test(
      hay
    )
  ) {
    return 'tech';
  }

  if (
    /\b(new album|album review|debut album|new single|drops|releases|tracklist|lp|ep|reissue|deluxe edition|music video|premiere|listen to|stream)\b/i.test(
      hay
    )
  ) {
    return 'releases';
  }

  if (
    /\b(dies at|tribute|reunion|hall of fame|interview|profile|documentary|archive|scene|underground|history|legacy|memoir|book)\b/i.test(
      hay
    )
  ) {
    return 'culture';
  }

  return item.hintSubsection === 'headlines' ? 'headlines' : item.hintSubsection;
}

function getAuthorityWeight(sourceName: string): number {
  for (const entry of PUBLISHER_AUTHORITY) {
    if (entry.match.test(sourceName)) {
      return entry.weight;
    }
  }
  return 9;
}

export function computeImportanceScore(params: {
  clusterSize: number;
  sourceNames: string[];
  timestamp: number;
  title: string;
  summary: string;
  hasImage: boolean;
  inLibrary: boolean;
  nowMs?: number;
}): { score: number; reason: string } {
  const now = params.nowMs ?? Date.now();
  const ageHours = Math.max(0, (now - params.timestamp) / (1000 * 60 * 60));

  // 1. Cross-outlet consensus (strongest objective signal of story importance)
  const clusterPoints =
    params.clusterSize <= 1
      ? 6
      : Math.min(40, 14 + (params.clusterSize - 1) * 11);

  // 2. Highest publisher authority in the cluster
  const maxAuthority = params.sourceNames.reduce(
    (best, name) => Math.max(best, getAuthorityWeight(name)),
    8
  );

  // 3. Recency curve (fresh stories surface cleanly without drowning major 48h stories)
  let recencyPoints = 4;
  if (ageHours <= 6) recencyPoints = 24;
  else if (ageHours <= 16) recencyPoints = 20;
  else if (ageHours <= 36) recencyPoints = 15;
  else if (ageHours <= 72) recencyPoints = 10;
  else if (ageHours <= 120) recencyPoints = 6;

  // 4. Objective event significance keywords
  const hay = `${params.title} ${params.summary}`.toLowerCase();
  let eventPoints = 0;
  if (/\b(grammy|mercury prize|pulitzer|billboard hot 100|number one|#1)\b/i.test(hay)) {
    eventPoints += 8;
  }
  if (/\b(dies at|dead at|obit|passes away|passed away|tribute)\b/i.test(hay)) {
    eventPoints += 8;
  }
  if (/\b(ipo|billion|acquisition|antitrust|lawsuit|settlement|copyright)\b/i.test(hay)) {
    eventPoints += 7;
  }
  if (/\b(world tour|coachella|glastonbury|reunion|surprise album|new album)\b/i.test(hay)) {
    eventPoints += 6;
  }
  if (/\b(ai|royalties|streaming|vinyl)\b/i.test(hay)) {
    eventPoints += 4;
  }

  // 5. Media richness & personal library bonus
  const visualBonus = params.hasImage ? 4 : 0;
  const libraryBonus = params.inLibrary ? 6 : 0;

  const rawTotal =
    clusterPoints +
    maxAuthority +
    recencyPoints +
    eventPoints +
    visualBonus +
    libraryBonus;
  const score = Math.max(12, Math.min(99, Math.round(rawTotal)));

  const reasonParts: string[] = [];
  if (params.clusterSize > 1) {
    reasonParts.push(`${params.clusterSize} outlets reporting`);
  } else {
    reasonParts.push('Direct wire');
  }
  if (ageHours <= 12) {
    reasonParts.push('Breaking');
  } else if (ageHours <= 36) {
    reasonParts.push('Recent');
  }
  if (params.inLibrary) {
    reasonParts.push('In your library');
  }

  return {
    score,
    reason: reasonParts.join(' · '),
  };
}

function stableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function extractEntityCandidate(title: string): string | undefined {
  // Prefer quoted album/song or leading capitalized artist/entity sequence
  const leadingMatch = title.match(
    /^([A-Z][A-Za-z0-9&.'-]+(?:\s+(?:of|the|and|&|[A-Z][A-Za-z0-9&.'-]+)){0,2})\s+(?:announces|announce|releases|release|drops|drop|shares|share|joins|signs|plots|reunites|taps|unveils|reveals|set to|sued|settles|expands|dead|dies)/
  );
  if (leadingMatch?.[1]) {
    const candidate = leadingMatch[1].trim();
    if (candidate.length >= 3 && !/^(The|New|Watch|Listen|How|Why)$/i.test(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

export function clusterAndRankItems(
  rawItems: RawFeedItem[],
  libraryArtists: string[] = [],
  nowMs = Date.now()
): MediaNewsArticle[] {
  const normalizedLibArtists = libraryArtists
    .map(a => a.trim())
    .filter(a => a.length >= 3);

  interface Cluster {
    items: Array<RawFeedItem & { tokens: string[]; timestamp: number }>;
    tokenSet: Set<string>;
    latestTs: number;
  }

  const clusters: Cluster[] = [];

  for (const item of rawItems) {
    if (!isMusicRelevant(item)) continue;
    const parsedTs = item.pubDate ? Date.parse(item.pubDate) : NaN;
    const timestamp = Number.isFinite(parsedTs) ? parsedTs : nowMs - 24 * 3600 * 1000;
    // Skip very stale articles (>16 days)
    if (nowMs - timestamp > 16 * 24 * 3600 * 1000) continue;

    const tokens = tokenizeHeadline(item.title);
    if (tokens.length < 2) continue;

    let matchedCluster: Cluster | null = null;
    for (const cluster of clusters) {
      if (Math.abs(cluster.latestTs - timestamp) > 72 * 3600 * 1000) continue;
      let shared = 0;
      for (const t of tokens) {
        if (cluster.tokenSet.has(t)) shared++;
      }
      const union = new Set([...tokens, ...cluster.tokenSet]).size;
      const jaccard = union > 0 ? shared / union : 0;
      if (jaccard >= 0.38 || (shared >= 3 && jaccard >= 0.25)) {
        matchedCluster = cluster;
        break;
      }
    }

    if (matchedCluster) {
      matchedCluster.items.push({ ...item, tokens, timestamp });
      for (const t of tokens) matchedCluster.tokenSet.add(t);
      if (timestamp > matchedCluster.latestTs) matchedCluster.latestTs = timestamp;
    } else {
      clusters.push({
        items: [{ ...item, tokens, timestamp }],
        tokenSet: new Set(tokens),
        latestTs: timestamp,
      });
    }
  }

  const articles: MediaNewsArticle[] = [];

  for (const cluster of clusters) {
    // Pick best canonical article inside cluster: prefer music_press + image + authority
    const sortedMembers = [...cluster.items].sort((a, b) => {
      const scoreA =
        (a.feedKind === 'music_press' ? 30 : 0) +
        (a.imageUrl ? 18 : 0) +
        (a.summary ? 8 : 0) +
        getAuthorityWeight(a.sourceName);
      const scoreB =
        (b.feedKind === 'music_press' ? 30 : 0) +
        (b.imageUrl ? 18 : 0) +
        (b.summary ? 8 : 0) +
        getAuthorityWeight(b.sourceName);
      if (scoreB !== scoreA) return scoreB - scoreA;
      return b.timestamp - a.timestamp;
    });

    const primary = sortedMembers[0];
    if (!primary) continue;

    // Deduplicate outlets inside the cluster
    const seenOutlets = new Set<string>();
    const relatedSources: MediaSourceRef[] = [];
    let bestImage = primary.imageUrl;
    let bestSummary = primary.summary;

    for (const m of sortedMembers) {
      if (!bestImage && m.imageUrl) bestImage = m.imageUrl;
      if (!bestSummary && m.summary) bestSummary = m.summary;
      const outletKey = m.sourceName.toLowerCase();
      if (!seenOutlets.has(outletKey)) {
        seenOutlets.add(outletKey);
        relatedSources.push({
          name: m.sourceName,
          url: m.link,
          title: m.title,
          publishedAt: new Date(m.timestamp).toISOString(),
        });
      }
    }

    const hayLower = `${primary.title} ${bestSummary}`.toLowerCase();
    const matchedArtists = normalizedLibArtists
      .filter(artist => {
        const lower = artist.toLowerCase();
        if (lower.length < 4) return false;
        const idx = hayLower.indexOf(lower);
        if (idx === -1) return false;
        const before = idx > 0 ? hayLower[idx - 1] : ' ';
        const after =
          idx + lower.length < hayLower.length ? hayLower[idx + lower.length] : ' ';
        return !/[a-z0-9]/i.test(before || '') && !/[a-z0-9]/i.test(after || '');
      })
      .slice(0, 4);

    const subsection = classifySubsection({
      ...primary,
      summary: bestSummary,
    });

    const { score, reason } = computeImportanceScore({
      clusterSize: relatedSources.length,
      sourceNames: relatedSources.map(s => s.name),
      timestamp: cluster.latestTs,
      title: primary.title,
      summary: bestSummary,
      hasImage: Boolean(bestImage),
      inLibrary: matchedArtists.length > 0,
      nowMs,
    });

    const sourceDomain = extractDomain(primary.sourceUrl || primary.link);
    const detectedArtist = matchedArtists[0] || extractEntityCandidate(primary.title);

    articles.push({
      id: `news-${stableHash(`${primary.title}:${primary.sourceName}`)}`,
      title: primary.title,
      summary:
        bestSummary ||
        `${primary.sourceName} reports on ${primary.title.replace(/\.$/, '')}.`,
      url: primary.link,
      sourceName: primary.sourceName,
      sourceDomain,
      sourceKind: primary.feedKind,
      publishedAt: new Date(cluster.latestTs).toISOString(),
      timestamp: cluster.latestTs,
      imageUrl: bestImage,
      subsection,
      subsectionLabel: SUBSECTION_META[subsection].label,
      importanceScore: score,
      importanceReason: reason,
      clusterSize: relatedSources.length,
      relatedSources,
      matchedArtists,
      inLibrary: matchedArtists.length > 0,
      detectedArtist,
    });
  }

  return articles.sort((a, b) => {
    if (b.importanceScore !== a.importanceScore) {
      return b.importanceScore - a.importanceScore;
    }
    return b.timestamp - a.timestamp;
  });
}

async function fetchFeedXml(config: FeedSourceConfig): Promise<RawFeedItem[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    const res = await fetch(config.url, {
      headers: {
        Accept: 'application/rss+xml, application/xml, text/xml, */*',
        'User-Agent': 'FMSort-MediaAggregator/1.0',
      },
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const xml = await res.text();
    return parseRssItems(xml, config);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function fetchDeezerCharts(): Promise<{
  tracks: MediaChartTrack[];
  albums: MediaChartAlbum[];
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch('https://api.deezer.com/chart/0', {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return { tracks: [], albums: [] };
    const data = await res.json();
    const tracks: MediaChartTrack[] = Array.isArray(data?.tracks?.data)
      ? data.tracks.data.slice(0, 12).map((tr: any, idx: number) => ({
          id: Number(tr.id),
          position: Number(tr.position || idx + 1),
          title: String(tr.title || ''),
          artist: String(tr.artist?.name || ''),
          album: String(tr.album?.title || ''),
          duration: Number(tr.duration || 0),
          coverUrl: String(
            tr.album?.cover_medium || tr.album?.cover || tr.artist?.picture_medium || ''
          ),
          previewUrl: String(tr.preview || ''),
          rank: Number(tr.rank || 0),
        }))
      : [];
    const albums: MediaChartAlbum[] = Array.isArray(data?.albums?.data)
      ? data.albums.data.slice(0, 10).map((al: any, idx: number) => ({
          id: Number(al.id),
          position: Number(al.position || idx + 1),
          title: String(al.title || ''),
          artist: String(al.artist?.name || ''),
          coverUrl: String(al.cover_big || al.cover_medium || al.cover || ''),
        }))
      : [];
    return { tracks, albums };
  } catch {
    return { tracks: [], albums: [] };
  } finally {
    clearTimeout(timer);
  }
}

async function lookupDeezerArtworkForEntity(
  entityName: string
): Promise<{ coverUrl?: string; previewTrack?: MediaNewsArticle['previewTrack'] }> {
  const key = entityName.trim().toLowerCase();
  if (!key) return {};
  const existing = deezerArtCache.get(key);
  if (existing && existing.expiresAt > Date.now()) {
    return { coverUrl: existing.coverUrl, previewTrack: existing.previewTrack };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2400);
  try {
    const res = await fetch(
      `https://api.deezer.com/search/track?q=${encodeURIComponent(entityName)}&limit=1`,
      { headers: { Accept: 'application/json' }, signal: controller.signal }
    );
    if (!res.ok) return {};
    const json = await res.json();
    const tr = Array.isArray(json?.data) ? json.data[0] : null;
    if (!tr) {
      deezerArtCache.set(key, { expiresAt: Date.now() + DEEZER_ART_CACHE_TTL_MS });
      return {};
    }
    const coverUrl =
      tr.album?.cover_xl ||
      tr.album?.cover_big ||
      tr.artist?.picture_xl ||
      tr.artist?.picture_big ||
      tr.album?.cover_medium ||
      undefined;
    const previewTrack = tr.preview
      ? {
          id: Number(tr.id),
          title: String(tr.title || ''),
          artist: String(tr.artist?.name || entityName),
          album: String(tr.album?.title || ''),
          duration: Number(tr.duration || 30),
          coverUrl: String(tr.album?.cover_medium || coverUrl || ''),
          previewUrl: String(tr.preview),
        }
      : undefined;

    deezerArtCache.set(key, {
      expiresAt: Date.now() + DEEZER_ART_CACHE_TTL_MS,
      coverUrl,
      previewTrack,
    });
    return { coverUrl, previewTrack };
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}

async function enrichTopStoriesMedia(
  articles: MediaNewsArticle[],
  chartTracks: MediaChartTrack[]
): Promise<void> {
  // 1. Instant match against live Deezer chart artists
  for (const art of articles) {
    const titleLower = art.title.toLowerCase();
    const chartMatch = chartTracks.find(
      ct => ct.artist.length >= 3 && titleLower.includes(ct.artist.toLowerCase())
    );
    if (chartMatch) {
      if (!art.imageUrl && chartMatch.coverUrl) art.imageUrl = chartMatch.coverUrl;
      if (!art.previewTrack && chartMatch.previewUrl) {
        art.previewTrack = {
          id: chartMatch.id,
          title: chartMatch.title,
          artist: chartMatch.artist,
          album: chartMatch.album,
          duration: chartMatch.duration,
          coverUrl: chartMatch.coverUrl,
          previewUrl: chartMatch.previewUrl,
        };
      }
      if (!art.detectedArtist) art.detectedArtist = chartMatch.artist;
    }
  }

  // 2. For top 10 highest-importance stories with a detected artist but missing artwork/preview,
  // enrich quickly from Deezer in parallel
  const candidates = articles
    .slice(0, 14)
    .filter(a => a.detectedArtist && (!a.imageUrl || !a.previewTrack))
    .slice(0, 8);

  await Promise.all(
    candidates.map(async art => {
      if (!art.detectedArtist) return;
      const enriched = await lookupDeezerArtworkForEntity(art.detectedArtist);
      if (!art.imageUrl && enriched.coverUrl) art.imageUrl = enriched.coverUrl;
      if (!art.previewTrack && enriched.previewTrack) art.previewTrack = enriched.previewTrack;
    })
  );
}

function getLibraryArtistsForUser(userId?: string): string[] {
  try {
    const rows = userId
      ? (db
          .query(
            `SELECT DISTINCT artist FROM tracks WHERE user_id = ? AND deleted_at IS NULL AND artist IS NOT NULL AND artist != '' LIMIT 250`
          )
          .all(userId) as Array<{ artist: string }>)
      : (db
          .query(
            `SELECT DISTINCT artist FROM tracks WHERE deleted_at IS NULL AND artist IS NOT NULL AND artist != '' LIMIT 250`
          )
          .all() as Array<{ artist: string }>);
    return rows.map(r => r.artist).filter(Boolean);
  } catch {
    return [];
  }
}

function buildSubsections(ranked: MediaNewsArticle[]): MediaSubsectionFeed[] {
  const keys: MediaSubsectionKey[] = [
    'headlines',
    'releases',
    'business',
    'live',
    'culture',
    'tech',
  ];

  return keys.map(key => {
    const meta = SUBSECTION_META[key];
    const items =
      key === 'headlines'
        ? ranked.slice(0, 12)
        : ranked.filter(a => a.subsection === key).slice(0, 12);

    return {
      key,
      label: meta.label,
      kicker: meta.kicker,
      accentColor: meta.accentColor,
      articles: items,
    };
  });
}

function formatEditionDate(now = new Date()): string {
  return now.toLocaleDateString('en-US', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function formatArchiveDateKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function computeStoryDiffRatio(
  candidateArticles: Array<{ id: string; title: string }>,
  previousArticles: Array<{ id: string; title: string }>
): number {
  if (candidateArticles.length === 0) return 0;
  if (previousArticles.length === 0) return 1;

  const prevIds = new Set(previousArticles.map(a => a.id));
  const prevTokens = previousArticles.map(a => new Set(tokenizeHeadline(a.title)));

  let differentCount = 0;
  for (const cand of candidateArticles) {
    if (prevIds.has(cand.id)) continue;

    const candTokens = tokenizeHeadline(cand.title);
    let matchesPreviousHeadline = false;
    if (candTokens.length >= 2) {
      for (const prevSet of prevTokens) {
        if (prevSet.size < 2) continue;
        let shared = 0;
        for (const tok of candTokens) {
          if (prevSet.has(tok)) shared++;
        }
        const union = new Set([...candTokens, ...prevSet]).size;
        const jaccard = union > 0 ? shared / union : 0;
        if (jaccard >= 0.5 || (shared >= 3 && jaccard >= 0.35)) {
          matchesPreviousHeadline = true;
          break;
        }
      }
    }

    if (!matchesPreviousHeadline) {
      differentCount++;
    }
  }

  return differentCount / candidateArticles.length;
}

export function getMediaArchiveSummaries(targetDb: Database = db): MediaArchiveSummary[] {
  try {
    const rows = targetDb
      .query(
        `SELECT date_key, edition_date, generated_at, lead_title, story_count, sources_count, diff_ratio
         FROM media_wire_archives
         ORDER BY date_key DESC
         LIMIT 365`
      )
      .all() as Array<{
      date_key: string;
      edition_date: string;
      generated_at: string;
      lead_title: string;
      story_count: number;
      sources_count: number;
      diff_ratio: number;
    }>;

    return rows.map(r => ({
      dateKey: r.date_key,
      editionDate: r.edition_date,
      generatedAt: r.generated_at,
      leadTitle: r.lead_title,
      storyCount: r.story_count,
      sourcesCount: r.sources_count,
      diffRatio: r.diff_ratio,
    }));
  } catch {
    return [];
  }
}

export function archiveWireIfEligible(
  baseResponse: CachedBaseResponse,
  targetDb: Database = db,
  nowMs = Date.now()
): { archived: boolean; dateKey: string; diffRatio: number; reason: string } {
  const dateKey = formatArchiveDateKey(new Date(nowMs));
  const candidateStories = baseResponse.rankedWire.map(a => ({
    id: a.id,
    title: a.title,
  }));

  if (candidateStories.length === 0) {
    return { archived: false, dateKey, diffRatio: 0, reason: 'empty_wire' };
  }

  const prevRow = targetDb
    .query(
      `SELECT date_key, story_ids_json
       FROM media_wire_archives
       WHERE date_key < ?
       ORDER BY date_key DESC
       LIMIT 1`
    )
    .get(dateKey) as { date_key: string; story_ids_json: string } | null;

  let diffRatio = 1.0;
  if (prevRow?.story_ids_json) {
    try {
      const parsed = JSON.parse(prevRow.story_ids_json) as Array<{ id: string; title: string }>;
      if (Array.isArray(parsed) && parsed.length > 0) {
        diffRatio = computeStoryDiffRatio(candidateStories, parsed);
      }
    } catch {
      diffRatio = 1.0;
    }
  }

  if (prevRow && diffRatio < DAILY_ARCHIVE_MIN_DIFF_RATIO) {
    return {
      archived: false,
      dateKey,
      diffRatio,
      reason: 'below_diff_threshold',
    };
  }

  const nowIso = new Date(nowMs).toISOString();
  const leadTitle = baseResponse.heroStory?.title || baseResponse.rankedWire[0]?.title || '';
  targetDb
    .prepare(
      `INSERT INTO media_wire_archives (
        date_key, edition_date, generated_at, lead_title, story_count, sources_count, diff_ratio, story_ids_json, payload_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(date_key) DO UPDATE SET
        edition_date = excluded.edition_date,
        generated_at = excluded.generated_at,
        lead_title = excluded.lead_title,
        story_count = excluded.story_count,
        sources_count = excluded.sources_count,
        diff_ratio = excluded.diff_ratio,
        story_ids_json = excluded.story_ids_json,
        payload_json = excluded.payload_json,
        updated_at = excluded.updated_at`
    )
    .run(
      dateKey,
      baseResponse.editionDate,
      baseResponse.generatedAt,
      leadTitle,
      baseResponse.stats.clusteredStories,
      baseResponse.stats.sourcesCount,
      diffRatio,
      JSON.stringify(candidateStories),
      JSON.stringify(baseResponse),
      nowIso,
      nowIso
    );

  return {
    archived: true,
    dateKey,
    diffRatio,
    reason: prevRow ? 'archived_daily_diff_met' : 'archived_initial',
  };
}

function personalizeResponseForUser(
  base: CachedBaseResponse,
  libraryArtists: string[],
  meta: {
    cached: boolean;
    stale: boolean;
    isArchived: boolean;
    archiveDateKey: string | null;
    diffRatio?: number;
    availableArchives: MediaArchiveSummary[];
  }
): MediaNewsResponse {
  const lowerArtists = libraryArtists.map(a => a.trim()).filter(a => a.length >= 4);
  const taggedWire =
    lowerArtists.length === 0
      ? base.rankedWire
      : base.rankedWire.map(a => {
          const hay = `${a.title} ${a.summary}`.toLowerCase();
          const matched = lowerArtists.filter(ar => hay.includes(ar.toLowerCase())).slice(0, 4);
          return matched.length > 0 ? { ...a, matchedArtists: matched, inLibrary: true } : a;
        });
  const libraryMatchedCount = taggedWire.filter(a => a.inLibrary).length;

  return {
    ...base,
    heroStory: taggedWire[0] || null,
    secondaryStories: taggedWire.slice(1, 5),
    rankedWire: taggedWire,
    carouselSubsections: buildSubsections(taggedWire),
    cached: meta.cached,
    stale: meta.stale,
    isArchived: meta.isArchived,
    archiveDateKey: meta.archiveDateKey,
    diffRatio: meta.diffRatio,
    availableArchives: meta.availableArchives,
    libraryMatchedCount,
  };
}

async function curateAndCacheMediaWire(): Promise<CachedBaseResponse> {
  if (inFlightCuration) {
    return inFlightCuration;
  }

  inFlightCuration = (async () => {
    const now = Date.now();
    const [feedResults, charts] = await Promise.all([
      Promise.all(FEED_SOURCES.map(src => fetchFeedXml(src))),
      fetchDeezerCharts(),
    ]);

    const rawItems = feedResults.flat();
    const ranked = clusterAndRankItems(rawItems, [], now);
    await enrichTopStoriesMedia(ranked, charts.tracks);

    const uniqueSources = new Set<string>();
    for (const item of ranked) {
      for (const s of item.relatedSources) {
        uniqueSources.add(s.name);
      }
    }

    const baseResponse: CachedBaseResponse = {
      generatedAt: new Date(now).toISOString(),
      editionDate: formatEditionDate(new Date(now)),
      heroStory: ranked[0] || null,
      secondaryStories: ranked.slice(1, 5),
      rankedWire: ranked.slice(0, 60),
      carouselSubsections: buildSubsections(ranked),
      charts,
      stats: {
        rawFetched: rawItems.length,
        clusteredStories: ranked.length,
        sourcesCount: uniqueSources.size,
        googleNewsFeeds: FEED_SOURCES.filter(f => f.feedKind === 'google_news').length,
        musicPressFeeds: FEED_SOURCES.filter(f => f.feedKind === 'music_press').length,
      },
    };

    if (ranked.length > 0) {
      cachedMediaBundle = {
        expiresAt: now + CACHE_TTL_MS,
        baseResponse,
      };
      try {
        const archiveRes = archiveWireIfEligible(baseResponse, db, now);
        console.log(
          `[MediaWire Curator] Curated ${ranked.length} stories (${uniqueSources.size} outlets); archive ${archiveRes.dateKey}: ${archiveRes.archived ? 'saved' : 'skipped'} (${Math.round(archiveRes.diffRatio * 100)}% new)`
        );
      } catch (err: any) {
        console.warn('[MediaWire Curator] Archive error:', err?.message || err);
      }
    }

    return baseResponse;
  })();

  try {
    return await inFlightCuration;
  } finally {
    inFlightCuration = null;
  }
}

export function hydrateCacheFromLatestArchive(targetDb: Database = db): boolean {
  if (cachedMediaBundle) return true;
  try {
    const row = targetDb
      .query(
        `SELECT payload_json, generated_at
         FROM media_wire_archives
         ORDER BY date_key DESC
         LIMIT 1`
      )
      .get() as { payload_json: string; generated_at: string } | null;
    if (!row?.payload_json) return false;
    const parsed = JSON.parse(row.payload_json) as CachedBaseResponse;
    if (!parsed || !Array.isArray(parsed.rankedWire) || parsed.rankedWire.length === 0) {
      return false;
    }
    const genMs = Date.parse(row.generated_at);
    const isRecent = Number.isFinite(genMs) && Date.now() - genMs < CACHE_TTL_MS;
    cachedMediaBundle = {
      expiresAt: isRecent ? genMs + CACHE_TTL_MS : 0,
      baseResponse: parsed,
    };
    return true;
  } catch {
    return false;
  }
}

export function startMediaWireBackgroundCurator(
  intervalMs = 30 * 60 * 1000
): () => void {
  hydrateCacheFromLatestArchive(db);

  const initialTimer = setTimeout(() => {
    curateAndCacheMediaWire().catch(err => {
      console.warn('[MediaWire Curator] Initial curation error:', err?.message || err);
    });
  }, 1500);

  const recurringTimer = setInterval(() => {
    curateAndCacheMediaWire().catch(err => {
      console.warn('[MediaWire Curator] Periodic curation error:', err?.message || err);
    });
  }, intervalMs);

  return () => {
    clearTimeout(initialTimer);
    clearInterval(recurringTimer);
  };
}

export async function getAggregatedMediaNews(options?: {
  forceRefresh?: boolean;
  userId?: string;
  dateKey?: string;
}): Promise<MediaNewsResponse> {
  const now = Date.now();
  const libraryArtists = getLibraryArtistsForUser(options?.userId);
  const availableArchives = getMediaArchiveSummaries(db);

  if (!cachedMediaBundle && !options?.forceRefresh && !options?.dateKey) {
    hydrateCacheFromLatestArchive(db);
  }

  // If a specific archived day is requested (YYYY-MM-DD)
  if (options?.dateKey) {
    const cleanDate = options.dateKey.trim();
    const row = db
      .query(
        `SELECT date_key, diff_ratio, payload_json
         FROM media_wire_archives
         WHERE date_key = ?
         LIMIT 1`
      )
      .get(cleanDate) as {
      date_key: string;
      diff_ratio: number;
      payload_json: string;
    } | null;

    if (!row) {
      throw new Error(`No archived Music Wire edition found for ${cleanDate}`);
    }

    const parsed = JSON.parse(row.payload_json) as CachedBaseResponse;
    return personalizeResponseForUser(parsed, libraryArtists, {
      cached: true,
      stale: false,
      isArchived: true,
      archiveDateKey: row.date_key,
      diffRatio: row.diff_ratio,
      availableArchives,
    });
  }

  // Serve warm background-curated wire immediately
  if (!options?.forceRefresh && cachedMediaBundle && cachedMediaBundle.expiresAt > now) {
    return personalizeResponseForUser(cachedMediaBundle.baseResponse, libraryArtists, {
      cached: true,
      stale: false,
      isArchived: false,
      archiveDateKey: null,
      availableArchives,
    });
  }

  // If cache is cold or stale, kick off curation (or serve stale while refreshing)
  if (!options?.forceRefresh && cachedMediaBundle) {
    curateAndCacheMediaWire().catch(() => {});
    return personalizeResponseForUser(cachedMediaBundle.baseResponse, libraryArtists, {
      cached: true,
      stale: true,
      isArchived: false,
      archiveDateKey: null,
      availableArchives,
    });
  }

  try {
    const baseResponse = await curateAndCacheMediaWire();
    const refreshedArchives = getMediaArchiveSummaries(db);
    return personalizeResponseForUser(baseResponse, libraryArtists, {
      cached: false,
      stale: false,
      isArchived: false,
      archiveDateKey: null,
      availableArchives: refreshedArchives,
    });
  } catch (err) {
    if (cachedMediaBundle) {
      return personalizeResponseForUser(cachedMediaBundle.baseResponse, libraryArtists, {
        cached: true,
        stale: true,
        isArchived: false,
        archiveDateKey: null,
        availableArchives,
      });
    }
    throw err;
  }
}
