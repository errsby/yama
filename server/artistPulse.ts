/**
 * Artist Pulse: the in-house API behind the "Did You Know?" feed.
 *
 * For one artist it gathers recent news (Google News RSS), personal facts (API Ninjas' celebrity API when
 * CELEBRITY_API_KEY is set, Wikidata otherwise), the latest release (Deezer) and the profile already used by
 * Discover (bio and links), and turns them into ready-to-show cards. Every card carries "learn more" links.
 *
 *   GET /api/pulse/artist?name=Radiohead
 */
import { parseRssItems } from './mediaNews';
import { getArtistProfile } from './artistProfile';
import { getDeezerCooldownRemainingMs, noteDeezerRateLimit, searchDeezerArtists } from './deezer';
import type { ArtistProfileData } from '../src/services/artistProfileShared';

export type PulseCardKind = 'news' | 'fact' | 'release' | 'profile' | 'connection';

export interface PulseLink {
  label: string;
  url: string;
  kind: 'news' | 'wikipedia' | 'wikidata' | 'deezer' | 'musicbrainz' | 'discogs' | 'rym' | 'social' | 'web';
}

export interface PulseCard {
  id: string;
  key: string;
  kind: PulseCardKind;
  artistName: string;
  eyebrow: string;
  title: string;
  body: string;
  details?: string;
  highlights: string[];
  imageUrl?: string;
  publishedAt?: string;
  sourceName?: string;
  learnMore: PulseLink[];
}

export interface ArtistPulse {
  artist: string;
  imageUrl?: string;
  cards: PulseCard[];
  generatedAt: number;
}

const TTL_MS = 6 * 60 * 60 * 1000;
const MAX_CACHED = 500;
const cache = new Map<string, { at: number; pulse: Promise<ArtistPulse> }>();
const UA = 'Yama-ArtistPulse/1.0';

async function getJson(url: string, init: RequestInit = {}, timeoutMs = 6000): Promise<any | null> {
  try {
    const res = await fetch(url, {
      ...init,
      headers: { Accept: 'application/json', 'User-Agent': UA, ...(init.headers || {}) },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

const clean = (s?: string | null) => (s || '').replace(/\s+/g, ' ').trim();
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const sameName = (a: string, b: string) => a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') === b.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

function firstSentences(text: string, max = 260): string {
  const t = clean(text);
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > 80 ? cut.slice(0, end + 1) : `${cut.trimEnd()}…`;
}

// ---------------------------------------------------------------- news

interface NewsItem {
  title: string;
  url: string;
  sourceName: string;
  publishedAt: string;
  summary: string;
  imageUrl?: string;
}

const REFERENCE_SITES = /britannica|wikipedia|allmusic|genius\.com|last\.fm|discogs|imdb/i;

async function fetchArtistNews(artist: string): Promise<NewsItem[]> {
  const q = encodeURIComponent(`"${artist}" (music OR album OR tour OR song OR band OR singer OR rapper) when:30d`);
  const url = `https://news.google.com/rss/search?q=${q}&hl=en-US&gl=US&ceid=US:en`;
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/rss+xml, application/xml, text/xml, */*', 'User-Agent': UA },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const items = parseRssItems(await res.text(), {
      id: `pulse-${slug(artist)}`,
      url,
      sourceName: 'Google News',
      feedKind: 'google_news',
      hintSubsection: 'headlines',
    });
    const needle = artist.toLowerCase();
    return items
      .filter(i => `${i.title} ${i.summary}`.toLowerCase().includes(needle)) // the name must really appear
      .filter(i => !REFERENCE_SITES.test(`${i.sourceName} ${i.link}`)) // encyclopedia pages are not news
      .slice(0, 6)
      .map(i => ({
        title: clean(i.title),
        url: i.link,
        sourceName: clean(i.sourceName).split(/\s+[-|–]\s+/)[0] || 'News',
        publishedAt: i.pubDate,
        summary: clean(i.summary),
        imageUrl: i.imageUrl,
      }));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------- personal facts

interface PersonFacts {
  birthday?: string;
  birthPlace?: string;
  nationality?: string;
  occupations: string[];
  awards: string[];
  labels: string[];
  instruments: string[];
  formed?: string;
  formedIn?: string;
  height?: string;
  netWorth?: string;
  wikidataUrl?: string;
  source: 'API Ninjas' | 'Wikidata';
}

/** API Ninjas' celebrity endpoint (needs CELEBRITY_API_KEY). */
async function fetchCelebrityApi(artist: string): Promise<PersonFacts | null> {
  const key = process.env.CELEBRITY_API_KEY || process.env.API_NINJAS_KEY;
  if (!key) return null;
  const data = await getJson(`https://api.api-ninjas.com/v1/celebrity?name=${encodeURIComponent(artist)}`, { headers: { 'X-Api-Key': key } });
  const hit = Array.isArray(data) ? data.find((c: any) => sameName(String(c?.name || ''), artist)) : null;
  if (!hit) return null;
  const titleCase = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  return {
    birthday: hit.birthday || undefined,
    nationality: hit.nationality ? String(hit.nationality).toUpperCase() : undefined,
    occupations: Array.isArray(hit.occupation) ? hit.occupation.map((o: string) => titleCase(o)).slice(0, 4) : [],
    awards: [],
    labels: [],
    instruments: [],
    height: hit.height ? `${Number(hit.height).toFixed(2)} m` : undefined,
    netWorth: hit.net_worth ? `$${Number(hit.net_worth).toLocaleString('en-US')}` : undefined,
    source: 'API Ninjas',
  };
}

const WD_PROPS = {
  birth: 'P569',
  birthPlace: 'P19',
  citizenship: 'P27',
  occupation: 'P106',
  awards: 'P166',
  label: 'P264',
  instrument: 'P1303',
  inception: 'P571',
  formedIn: 'P740',
} as const;

/** Wikidata: free and keyless. Found through the Wikipedia article when known, else by searching the name. */
async function fetchWikidataFacts(artist: string, wikipediaUrl?: string): Promise<PersonFacts | null> {
  let qid: string | undefined;
  const wikiTitle = wikipediaUrl?.match(/\/wiki\/([^?#]+)/)?.[1];
  if (wikiTitle) {
    const page = await getJson(
      `https://en.wikipedia.org/w/api.php?action=query&prop=pageprops&ppprop=wikibase_item&redirects=1&format=json&titles=${wikiTitle}`
    );
    const pages = page?.query?.pages ? Object.values(page.query.pages) : [];
    qid = (pages[0] as any)?.pageprops?.wikibase_item;
  }
  if (!qid) {
    const search = await getJson(
      `https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&language=en&type=item&limit=5&search=${encodeURIComponent(artist)}`
    );
    const musical = (search?.search || []).find(
      (s: any) => sameName(s.label || '', artist) && /(musician|singer|band|rapper|composer|DJ|group|producer|songwriter|duo)/i.test(s.description || '')
    );
    qid = musical?.id;
  }
  if (!qid) return null;

  const entity = await getJson(`https://www.wikidata.org/wiki/Special:EntityData/${qid}.json`, {}, 8000);
  const claims = entity?.entities?.[qid]?.claims;
  if (!claims) return null;
  const ids = (p: string) =>
    ((claims[p] || []) as any[]).map(c => c?.mainsnak?.datavalue?.value?.id).filter((v): v is string => typeof v === 'string');
  const time = (p: string) => {
    const raw = claims[p]?.[0]?.mainsnak?.datavalue?.value;
    if (!raw?.time) return undefined;
    const m = String(raw.time).match(/^\+?(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return undefined;
    // precision 11 = day, 10 = month, 9 = year
    if (raw.precision >= 11 && m[2] !== '00' && m[3] !== '00') return `${m[1]}-${m[2]}-${m[3]}`;
    if (raw.precision === 10 && m[2] !== '00') return `${m[1]}-${m[2]}`;
    return m[1];
  };

  const wanted = {
    birthPlace: ids(WD_PROPS.birthPlace).slice(0, 1),
    citizenship: ids(WD_PROPS.citizenship).slice(0, 1),
    occupation: ids(WD_PROPS.occupation).slice(0, 5),
    awards: ids(WD_PROPS.awards).slice(0, 6),
    label: ids(WD_PROPS.label).slice(0, 4),
    instrument: ids(WD_PROPS.instrument).slice(0, 4),
    formedIn: ids(WD_PROPS.formedIn).slice(0, 1),
  };
  const all = [...new Set(Object.values(wanted).flat())];
  const labels = new Map<string, string>();
  if (all.length > 0) {
    const res = await getJson(
      `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=labels&languages=en&ids=${all.slice(0, 50).join('|')}`
    );
    for (const [id, e] of Object.entries<any>(res?.entities || {})) {
      const label = e?.labels?.en?.value;
      if (label) labels.set(id, label);
    }
  }
  const named = (list: string[]) => list.map(id => labels.get(id)).filter((v): v is string => Boolean(v));
  return {
    birthday: time(WD_PROPS.birth),
    birthPlace: named(wanted.birthPlace)[0],
    nationality: named(wanted.citizenship)[0],
    occupations: named(wanted.occupation),
    awards: named(wanted.awards),
    labels: named(wanted.label),
    instruments: named(wanted.instrument)
      .filter(i => !/^(voice|vocals?|human voice)$/i.test(i))
      .map(i => i.replace(/^keyboard instrument$/i, 'keyboards')),
    formed: time(WD_PROPS.inception),
    formedIn: named(wanted.formedIn)[0],
    wikidataUrl: `https://www.wikidata.org/wiki/${qid}`,
    source: 'Wikidata',
  };
}

// ---------------------------------------------------------------- latest release

interface LatestRelease {
  title: string;
  releaseDate: string;
  type: string;
  cover?: string;
  url: string;
  fans?: number;
}

async function fetchLatestRelease(artist: string, deezerId?: number): Promise<LatestRelease | null> {
  if (getDeezerCooldownRemainingMs() > 0) return null;
  let id = deezerId;
  if (!id) {
    const found = (await searchDeezerArtists(artist).catch(() => [])).find(a => sameName(a.name, artist));
    id = found?.id;
  }
  if (!id) return null;
  const data = await getJson(`https://api.deezer.com/artist/${id}/albums?limit=50`);
  if (data?.error?.code === 4) noteDeezerRateLimit(30_000);
  const albums = (data?.data || []) as any[];
  const newest = albums
    .filter(a => a?.release_date && a?.title)
    .sort((a, b) => String(b.release_date).localeCompare(String(a.release_date)))[0];
  if (!newest) return null;
  return {
    title: newest.title,
    releaseDate: newest.release_date,
    type: String(newest.record_type || 'album'),
    cover: newest.cover_big || newest.cover_medium || undefined,
    url: newest.link || `https://www.deezer.com/album/${newest.id}`,
    fans: newest.fans,
  };
}

// ---------------------------------------------------------------- cards

function profileLinks(p: ArtistProfileData | null, facts: PersonFacts | null): PulseLink[] {
  const links: PulseLink[] = [];
  const add = (label: string, url: string | undefined, kind: PulseLink['kind']) => {
    if (url && /^https?:\/\//.test(url) && !links.some(l => l.url === url)) links.push({ label, url, kind });
  };
  add('Wikipedia', p?.wikipediaUrl, 'wikipedia');
  add('Wikidata', facts?.wikidataUrl, 'wikidata');
  add('Deezer', p?.deezerUrl, 'deezer');
  add('MusicBrainz', p?.musicbrainzUrl, 'musicbrainz');
  add('Discogs', p?.discogsUrl, 'discogs');
  add('Rate Your Music', p?.rymUrl, 'rym');
  for (const s of (p?.socials || []).slice(0, 3)) add(s.label || s.platform || 'Official', s.url, 'social');
  return links;
}

function ageOn(birthday: string): number | null {
  const m = birthday.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const born = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const now = new Date();
  let age = now.getUTCFullYear() - born.getUTCFullYear();
  if (now.getUTCMonth() < born.getUTCMonth() || (now.getUTCMonth() === born.getUTCMonth() && now.getUTCDate() < born.getUTCDate())) age--;
  return age >= 0 && age < 120 ? age : null;
}

function prettyDate(d: string): string {
  const m = d.match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/);
  if (!m) return d;
  const date = new Date(Date.UTC(Number(m[1]), m[2] ? Number(m[2]) - 1 : 0, m[3] ? Number(m[3]) : 1));
  return date.toLocaleDateString('en-US', {
    timeZone: 'UTC',
    year: 'numeric',
    ...(m[2] ? { month: 'long' } : {}),
    ...(m[3] ? { day: 'numeric' } : {}),
  });
}

function buildCards(artist: string, p: ArtistProfileData | null, facts: PersonFacts | null, news: NewsItem[], release: LatestRelease | null): PulseCard[] {
  const links = profileLinks(p, facts);
  const image = p?.picture || undefined;
  const base = slug(artist);
  const cards: PulseCard[] = [];
  const card = (c: Omit<PulseCard, 'id' | 'artistName'>) => cards.push({ ...c, id: `${c.key}-${Date.now().toString(36)}`, artistName: artist });

  for (const n of news.slice(0, 3)) {
    card({
      key: `pulse:news:${base}:${slug(n.title)}`,
      kind: 'news',
      eyebrow: `In the news · ${n.sourceName}`,
      title: n.title,
      // Google News descriptions mostly repeat the headline; only a real summary is shown
      body: n.summary.length > n.title.length + 40 && !n.summary.toLowerCase().startsWith(n.title.toLowerCase().slice(0, 30)) ? firstSentences(n.summary, 220) : `${n.sourceName} has a new story on ${artist}. Read it for the full picture.`,
      highlights: [n.sourceName, n.publishedAt ? new Date(n.publishedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : ''].filter(Boolean),
      imageUrl: n.imageUrl || image,
      publishedAt: n.publishedAt,
      sourceName: n.sourceName,
      learnMore: [{ label: `Read on ${n.sourceName}`, url: n.url, kind: 'news' }, ...links.slice(0, 2)],
    });
  }

  if (release) {
    const days = Math.round((Date.now() - Date.parse(release.releaseDate)) / 86_400_000);
    const when = days < 0 ? `out ${prettyDate(release.releaseDate)}` : days <= 45 ? `released ${days === 0 ? 'today' : `${days} day${days === 1 ? '' : 's'} ago`}` : `released ${prettyDate(release.releaseDate)}`;
    card({
      key: `pulse:release:${base}:${slug(release.title)}`,
      kind: 'release',
      eyebrow: days <= 45 ? 'Fresh release' : 'Latest release',
      title: release.title,
      body: `${artist}'s most recent ${release.type === 'single' ? 'single' : release.type === 'ep' ? 'EP' : 'release'}, ${when}.`,
      highlights: [release.type.toUpperCase(), prettyDate(release.releaseDate), release.fans ? `${release.fans.toLocaleString('en-US')} fans on Deezer` : ''].filter(Boolean),
      imageUrl: release.cover || image,
      learnMore: [{ label: 'Listen on Deezer', url: release.url, kind: 'deezer' }, ...links.slice(0, 2)],
    });
  }

  if (facts) {
    const personal: string[] = [];
    if (facts.birthday) {
      const age = ageOn(facts.birthday);
      personal.push(`Born ${prettyDate(facts.birthday)}${facts.birthPlace ? ` in ${facts.birthPlace}` : ''}${age !== null ? ` (now ${age})` : ''}.`);
    } else if (facts.formed) {
      personal.push(`Formed ${/^\d{4}$/.test(facts.formed) ? 'in ' : ''}${prettyDate(facts.formed)}${facts.formedIn ? ` in ${facts.formedIn}` : ''}.`);
    }
    if (facts.occupations.length) personal.push(`Known as ${facts.occupations.slice(0, 3).join(', ').toLowerCase()}.`);
    if (facts.instruments.length) personal.push(`Plays ${facts.instruments.slice(0, 3).join(', ').toLowerCase()}.`);
    if (personal.length) {
      card({
        key: `pulse:fact:person:${base}`,
        kind: 'fact',
        eyebrow: facts.birthday ? 'Behind the music' : 'Origin story',
        title: artist,
        body: personal.join(' '),
        details: [facts.nationality ? `Nationality: ${facts.nationality}` : '', facts.height ? `Height: ${facts.height}` : '', facts.netWorth ? `Estimated net worth: ${facts.netWorth}` : '']
          .filter(Boolean)
          .join(' · ') || undefined,
        highlights: [facts.nationality || '', ...facts.labels.slice(0, 2)].filter(Boolean),
        imageUrl: image,
        sourceName: facts.source,
        learnMore: links,
      });
    }
    if (facts.awards.length) {
      card({
        key: `pulse:fact:awards:${base}`,
        kind: 'fact',
        eyebrow: 'Recognition',
        title: `${artist}'s honours`,
        body: `${artist} has received ${facts.awards.length === 1 ? 'the' : `${facts.awards.length} recorded honours, including the`} ${facts.awards[0]}.`,
        highlights: facts.awards.slice(0, 5),
        imageUrl: image,
        sourceName: facts.source,
        learnMore: links,
      });
    }
    if (facts.labels.length > 1) {
      card({
        key: `pulse:fact:labels:${base}`,
        kind: 'fact',
        eyebrow: 'Label history',
        title: `Where ${artist} has released`,
        body: `${artist} has put out records through ${facts.labels.slice(0, -1).join(', ')} and ${facts.labels[facts.labels.length - 1]}.`,
        highlights: facts.labels,
        imageUrl: image,
        sourceName: facts.source,
        learnMore: links,
      });
    }
  }

  if (p?.bio) {
    card({
      key: `pulse:profile:${base}`,
      kind: 'profile',
      eyebrow: p.origin ? `From ${p.origin}` : 'Artist story',
      title: artist,
      body: firstSentences(p.bio, 240),
      details: firstSentences(p.bio, 900),
      highlights: [...(p.genres || []).slice(0, 3), p.yearsActive || ''].filter(Boolean),
      imageUrl: image,
      sourceName: 'Wikipedia',
      learnMore: links,
    });
  }

  const related = [...(p?.influences || []).map(n => ({ n, how: 'influenced by' })), ...(p?.relatedArtists || []).map(n => ({ n, how: 'often mentioned with' }))];
  if (related.length >= 2) {
    const pick = related.slice(0, 4);
    card({
      key: `pulse:connection:${base}`,
      kind: 'connection',
      eyebrow: 'Go deeper',
      title: `If ${artist} clicks for you`,
      body: `${artist} is ${pick[0]!.how} ${pick.map(r => r.n).slice(0, 3).join(', ')}. A good next step from where your taste already is.`,
      highlights: pick.map(r => r.n),
      imageUrl: image,
      learnMore: links,
    });
  }

  return cards;
}

async function buildPulse(artist: string): Promise<ArtistPulse> {
  const profile = await getArtistProfile(artist, { skipDiscogs: true }).catch(() => null);
  const name = profile?.name || artist;
  const [news, celeb, release] = await Promise.all([
    fetchArtistNews(name),
    fetchCelebrityApi(name),
    fetchLatestRelease(name, profile?.deezerId),
  ]);
  const facts = celeb ?? (await fetchWikidataFacts(name, profile?.wikipediaUrl).catch(() => null));
  return { artist: name, imageUrl: profile?.picture || undefined, cards: buildCards(name, profile, facts, news, release), generatedAt: Date.now() };
}

export function getArtistPulse(artist: string): Promise<ArtistPulse> {
  const key = artist.trim().toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.pulse;
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value as string);
  const pulse = buildPulse(artist.trim());
  cache.set(key, { at: Date.now(), pulse });
  pulse.catch(() => cache.delete(key)); // a failed build is retried on the next request
  return pulse;
}
