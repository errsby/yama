/**
 * Playback sources beyond Deezer: the pure parts, shared by the player and its tests.
 *
 *   scoreCandidate / bestMatch   is this Spotify or Apple Music track the one in your library?
 *   resolveSourceOrder           which sources to try for a track, in your order, linked ones only
 *   tokenStorageFor              where a provider's token is kept (accounts: the server; else this browser)
 */
import { foldSearch } from '../searchText';
import { primaryArtistKey } from '../matchKeys';

export type ExternalSourceId = 'spotify' | 'apple';
export type SourceId = 'deezer' | ExternalSourceId;

export const SOURCE_IDS: readonly SourceId[] = ['deezer', 'spotify', 'apple'];
export const SOURCE_LABELS: Record<SourceId, string> = { deezer: 'Deezer', spotify: 'Spotify', apple: 'Apple Music' };
export const isSourceId = (v: unknown): v is SourceId => typeof v === 'string' && (SOURCE_IDS as readonly string[]).includes(v);

// ------------------------------------------------------------------ matching

/** What we know about the track in the library. */
export interface MatchTarget {
  t: string;
  a: string;
  /** Length in seconds (0 or missing: unknown). */
  len?: number;
  isrc?: string;
}

/** A track the provider offers. */
export interface MatchCandidate {
  id: string;
  title: string;
  artist: string;
  durationMs?: number;
  isrc?: string;
}

/** Below this a match is not trusted, and the next source is tried. */
export const MATCH_THRESHOLD = 0.8;

const cleanIsrc = (v: string | undefined) => String(v || '').replace(/[^a-z0-9]/gi, '').toUpperCase();
/** ISRCs are 12 characters: two letters, three letters or digits, seven digits. */
export const isIsrc = (v: string | undefined): boolean => /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(cleanIsrc(v));

// Remaster tags don't change the recording; live, remix, acoustic, demo and instrumental do, so they stay
const REMASTER = /\s*[([][^)\]]*remaster[^)\]]*[)\]]|\s+-\s+[^-]*remaster[^-]*$/gi;
const FEAT = /\s*[([]?\s*(feat\.?|ft\.?|featuring)\s+[^)\]]*[)\]]?/gi;
const titleWords = (s: string) => foldSearch(String(s || '').replace(REMASTER, '').replace(FEAT, ' ')).split(' ').filter(Boolean);

/** Share of words in common (0–1), by the larger set, so extra words count against. */
function overlap(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const sb = new Set(b);
  const common = new Set(a.filter(w => sb.has(w))).size;
  return common / Math.max(new Set(a).size, sb.size);
}

/** How sure we are (0–1) that the candidate is this track. */
export function scoreCandidate(target: MatchTarget, c: MatchCandidate): number {
  const ti = cleanIsrc(target.isrc);
  const ci = cleanIsrc(c.isrc);
  const sameIsrc = isIsrc(ti) && ti === ci;

  const tw = titleWords(target.t);
  const cw = titleWords(c.title);
  const title = tw.join(' ') === cw.join(' ') && tw.length > 0 ? 1 : overlap(tw, cw);

  const ta = primaryArtistKey(target.a);
  const ca = primaryArtistKey(c.artist);
  const artist = ta && ta === ca ? 1 : overlap(foldSearch(target.a).split(' ').filter(Boolean), foldSearch(c.artist).split(' ').filter(Boolean));

  const tl = Number(target.len) || 0;
  const cl = (Number(c.durationMs) || 0) / 1000;
  let duration = 0.5; // unknown on either side: neutral
  if (tl > 0 && cl > 0) {
    const d = Math.abs(tl - cl);
    duration = d <= 3 ? 1 : d <= 10 ? 0.6 : d <= 30 ? 0.2 : 0;
  }

  if (sameIsrc) {
    // The same recording code: trust it unless the names plainly disagree (a wrong ISRC on one side)
    return title >= 0.5 || artist >= 0.5 ? 1 : 0.6;
  }
  let score = 0.5 * title + 0.35 * artist + 0.15 * duration;
  // Both have an ISRC and they differ: likely another recording (live, re-recording) of the same song
  if (isIsrc(ti) && isIsrc(ci)) score *= 0.85;
  return Math.round(score * 1000) / 1000;
}

/** The best candidate if it is trusted, else null. */
export function bestMatch(target: MatchTarget, candidates: readonly MatchCandidate[]): { candidate: MatchCandidate; score: number } | null {
  let best: { candidate: MatchCandidate; score: number } | null = null;
  for (const c of candidates) {
    const score = scoreCandidate(target, c);
    if (!best || score > best.score) best = { candidate: c, score };
  }
  return best && best.score >= MATCH_THRESHOLD ? best : null;
}

/** The key a match is cached under: the ISRC when there is one, else the folded artist and title. */
export function matchCacheKey(target: MatchTarget): string {
  const isrc = cleanIsrc(target.isrc);
  if (isIsrc(isrc)) return `isrc:${isrc}`;
  const a = primaryArtistKey(target.a);
  const t = titleWords(target.t).join(' ');
  return a && t ? `t:${a}|${t}`.slice(0, 200) : '';
}

// ------------------------------------------------------------------ which source plays

export interface SourceAvailability {
  /** Turned on in the curator panel (with its keys set). */
  enabled: boolean;
  /** This listener linked their account. */
  linked: boolean;
}

/**
 * The sources to try for a track, best first. Your saved order decides; sources missing from it go
 * after, in the default order. Spotify and Apple Music only when enabled and linked. Deezer is always
 * there (full tracks with a Deezer link, else previews), so a track never has nowhere to play.
 */
export function resolveSourceOrder(saved: readonly unknown[] | null | undefined, available: Partial<Record<ExternalSourceId, SourceAvailability>>): SourceId[] {
  const wanted: SourceId[] = [];
  for (const s of saved || []) if (isSourceId(s) && !wanted.includes(s)) wanted.push(s);
  for (const s of SOURCE_IDS) if (!wanted.includes(s)) wanted.push(s);
  return wanted.filter(s => s === 'deezer' || (available[s]?.enabled === true && available[s]?.linked === true));
}

/** The sources after the one that failed, for falling back. */
export const fallbacksAfter = (order: readonly SourceId[], failed: SourceId): SourceId[] => order.slice(order.indexOf(failed) + 1);

// ------------------------------------------------------------------ where tokens live

export type TokenStorage = 'server' | 'browser';

/**
 * Only accounts save to the server (CLAUDE.md rule 10): signed in, a provider's long-lived token
 * (Spotify refresh token, Apple music user token) is kept with the account, so every device signed in
 * can play; signed out, it stays in this browser only.
 */
export const tokenStorageFor = (signedIn: boolean): TokenStorage => (signedIn ? 'server' : 'browser');

/** A Spotify track id: 22 base-62 characters. An Apple Music catalogue song id: digits. */
export function isValidExternalId(provider: ExternalSourceId, id: unknown): id is string {
  if (typeof id !== 'string') return false;
  return provider === 'spotify' ? /^[0-9A-Za-z]{22}$/.test(id) : /^\d{1,20}$/.test(id);
}
