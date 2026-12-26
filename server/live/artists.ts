/**
 * Who a show's artist is, and which artists someone's library is about.
 *
 * Namesakes: a library knows artists by name only. When the catalogue knows the name, the best-known artist
 * with it is who the library means; a show by someone with a different MusicBrainz id is a different person.
 * A show with no id counts only when the name isn't shared by comparable artists. When unsure: no match.
 */
import type { Database } from 'bun:sqlite';
import { notMerged } from '../artistMerges';
import { uuidFromBlob } from '../catalogStore';
import { db as defaultDb } from '../db';
import { artistKey, liveCatalog, placeholders } from './store';

interface Identity {
  mbid: string;
  /** Two artists share the name and neither is clearly the known one. */
  ambiguous: boolean;
  image: string;
}
const identities = new Map<string, { at: number; id: Identity }>();
export const clearIdentityCache = (): void => identities.clear();

export function identityOf(name: string): Identity {
  const key = name.toLowerCase();
  const hit = identities.get(key);
  if (hit && Date.now() - hit.at < 3_600_000) return hit.id;
  const cat = liveCatalog();
  const id: Identity = { mbid: '', ambiguous: false, image: '' };
  if (cat) {
    const rows = cat
      .query(`SELECT mbid, fan_count, picture FROM artists WHERE LOWER(name) = LOWER(?)${notMerged(cat)} ORDER BY COALESCE(fan_count, 0) DESC, COALESCE(album_count, 0) DESC, id LIMIT 12`)
      .all(name) as { mbid: any; fan_count: number | null; picture: string | null }[];
    const first = rows[0];
    if (first) {
      id.mbid = first.mbid ? uuidFromBlob(first.mbid) : '';
      id.image = first.picture || '';
      const second = rows[1];
      id.ambiguous = Boolean(second && (second.fan_count || 0) * 10 >= (first.fan_count || 0));
    }
  }
  if (identities.size > 5000) identities.clear();
  identities.set(key, { at: Date.now(), id });
  return id;
}

/** Is the artist on a show's bill the one this name means here? `mbid`: when the page already knows who it is. */
export function isSameArtist(onBill: { name_key: string; mbid: string }, name: string, mbid = ''): boolean {
  const known = identityOf(name);
  const want = mbid || known.mbid;
  if (onBill.mbid && want) return onBill.mbid === want;
  if (onBill.name_key !== artistKey(name)) return false;
  return !known.ambiguous;
}

export interface LibraryArtist {
  key: string;
  name: string;
  tracks: number;
  albums: number;
  standouts: number;
  plays: number;
  artistRating: number | null;
  avgRating: number | null;
  score: number;
  reason: string;
}

const FEAT = /\s+(?:feat\.?|ft\.?|featuring)\s+/i;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function describe(a: LibraryArtist): string {
  if ((a.artistRating ?? 0) >= 80) return `You rated ${a.name} highly`;
  if (a.standouts >= 2) return `${a.standouts} of your Standouts are by ${a.name}`;
  if (a.albums >= 1) return `You have ${plural(a.albums, 'album')} by ${a.name}`;
  if (a.plays >= 5) return `You’ve been playing ${a.name}`;
  if (a.tracks >= 1) return `You have ${plural(a.tracks, 'track')} by ${a.name}`;
  return a.plays ? `You played ${a.name}` : `${a.name} is in your library`;
}

/** Bigger for artists rated highly, marked as Standouts, played and saved more. Ones rated poorly drop out. */
function scoreOf(a: LibraryArtist): number {
  const rated = (r: number | null, weight: number) => (r === null ? 0 : ((r - 55) / 15) * weight);
  return Math.log2(1 + a.tracks) + Math.min(6, a.albums) * 0.8 + Math.min(8, a.standouts) * 0.7 + Math.log2(1 + a.plays) * 0.8 + rated(a.artistRating, 2) + rated(a.avgRating, 1);
}

const cache = new WeakMap<Database, Map<string, { at: number; list: Map<string, LibraryArtist> }>>();
export const clearLibraryCache = (userId: string, db: Database = defaultDb): void => {
  cache.get(db)?.delete(userId);
};

/** The artists in someone's library by matching key, scored, each with its plain reason. */
export function libraryArtists(userId: string, db: Database = defaultDb): Map<string, LibraryArtist> {
  let users = cache.get(db);
  if (!users) cache.set(db, (users = new Map()));
  const hit = users.get(userId);
  if (hit && Date.now() - hit.at < 60_000) return hit.list;

  const out = new Map<string, LibraryArtist>();
  const get = (raw: string): LibraryArtist | null => {
    const name = raw.split(FEAT)[0]!.trim();
    const key = artistKey(name);
    if (!key || key === 'various artists' || key === 'unknown artist') return null;
    let a = out.get(key);
    if (!a) out.set(key, (a = { key, name, tracks: 0, albums: 0, standouts: 0, plays: 0, artistRating: null, avgRating: null, score: 0, reason: '' }));
    return a;
  };
  const rated = new Map<string, { sum: number; n: number }>();
  const rows = db
    .query(
      `SELECT t.artist, COUNT(*) AS tracks, COUNT(DISTINCT CASE WHEN n.type = 'Album' THEN n.id END) AS albums, SUM(t.is_pick = 1) AS standouts, SUM(t.rating) AS sum, COUNT(t.rating) AS n
         FROM tracks t JOIN nodes n ON n.id = t.node_id AND n.deleted_at IS NULL AND n.system_key IS NULL
        WHERE t.user_id = ? AND t.deleted_at IS NULL GROUP BY t.artist`
    )
    .all(userId) as { artist: string; tracks: number; albums: number; standouts: number; sum: number | null; n: number }[];
  for (const r of rows) {
    const a = get(r.artist);
    if (!a) continue;
    a.tracks += r.tracks;
    a.albums += r.albums;
    a.standouts += r.standouts || 0;
    if (r.n) {
      const s = rated.get(a.key) || { sum: 0, n: 0 };
      rated.set(a.key, { sum: s.sum + (r.sum || 0), n: s.n + r.n });
    }
  }
  for (const r of db.query("SELECT name, rating FROM nodes WHERE user_id = ? AND type = 'Artist' AND deleted_at IS NULL").all(userId) as { name: string; rating: number | null }[]) {
    const a = get(r.name);
    if (a && r.rating !== null) a.artistRating = Math.max(a.artistRating ?? 0, r.rating);
  }
  const since = Math.floor(Date.now() / 1000) - 120 * 86_400;
  for (const r of db
    .query(
      `SELECT t.artist, COUNT(*) AS plays FROM tracks t JOIN nodes n ON n.id = t.node_id AND n.system_key = 'deezer_recently_played'
        WHERE t.user_id = ? AND t.deleted_at IS NULL AND t.played_at >= ? GROUP BY t.artist`
    )
    .all(userId, since) as { artist: string; plays: number }[]) {
    // One play of someone new isn't your taste yet
    if (r.plays < 3 && !out.has(artistKey(r.artist.split(FEAT)[0]!))) continue;
    const a = get(r.artist);
    if (a) a.plays += r.plays;
  }
  for (const a of [...out.values()]) {
    const s = rated.get(a.key);
    a.avgRating = s ? s.sum / s.n : null;
    if ((a.artistRating ?? 100) < 40 || (a.artistRating === null && (a.avgRating ?? 100) < 40)) {
      out.delete(a.key);
      continue;
    }
    a.score = Math.max(0.1, scoreOf(a));
    a.reason = describe(a);
  }
  if (users.size > 200) users.clear();
  users.set(userId, { at: Date.now(), list: out });
  return out;
}

/** Artists the catalogue links to the ones in the library (never guessed): key -> which library artist, and how strongly. */
export function relatedArtists(library: Map<string, LibraryArtist>, limit = 40): Map<string, { name: string; via: string; score: number }> {
  const out = new Map<string, { name: string; via: string; score: number }>();
  const cat = liveCatalog();
  if (!cat) return out;
  const top = [...library.values()].sort((a, b) => b.score - a.score).slice(0, limit);
  if (!top.length) return out;
  const rows = cat
    .query(`SELECT name, related_artists_json AS related, member_of_json AS bands, members_json AS members FROM artists WHERE LOWER(name) IN (${placeholders(top.length)}) AND (related_artists_json IS NOT NULL OR member_of_json IS NOT NULL OR members_json IS NOT NULL)${notMerged(cat)}`)
    .all(...top.map(a => a.name.toLowerCase())) as { name: string; related: string | null; bands: string | null; members: string | null }[];
  for (const r of rows) {
    const source = library.get(artistKey(r.name));
    if (!source) continue;
    for (const raw of [r.related, r.bands, r.members]) {
      let list: unknown = [];
      try {
        list = JSON.parse(raw || '[]');
      } catch {}
      for (const item of Array.isArray(list) ? list : []) {
        const name = typeof item === 'string' ? item : typeof item?.name === 'string' ? item.name : '';
        const key = artistKey(name);
        if (!key || library.has(key)) continue;
        if ((out.get(key)?.score ?? 0) < source.score) out.set(key, { name, via: source.name, score: source.score });
      }
    }
  }
  return out;
}
