/**
 * Taste match: how closely two people's ratings agree, from the albums, artists and tracks both rated.
 * Pure (no database), so the server and the tests share it. Ratings are the stored 0..100 scale.
 *
 * Items are matched with the same keys as friends' ratings (src/services/matchKeys.ts): ISRC, then MBID
 * or Deezer id, then the loose name + primary artist. Each shared item scores how close the two ratings
 * are (the same score is 1, 50 points apart or more is 0). Artists count for more than one album or
 * track, artists you both rate highly more again, and a track you both marked as a Standout adds weight
 * as full agreement. Under MIN_SHARED shared items there is no score.
 */
import { matchKey, primaryArtistKey, usableId } from './matchKeys';

export const MIN_SHARED = 10;
/** A rating at or above this counts as loving it. */
export const LOVE = 80;
/** A Standout with no rating counts as this. */
const STANDOUT_ONLY = 90;
const LIST_LIMIT = 10;

export type TasteKind = 'album' | 'artist' | 'track';

export interface TasteItem {
  kind: TasteKind;
  /** The node (album, artist) or track id in its owner's library. */
  id: string;
  name: string;
  artist: string;
  album: string;
  cover: string;
  rating: number | null;
  isPick: boolean;
  isrc?: string;
  mbid?: string;
}

/** One item in a Taste list, with both sides' ratings (null where that side has none). */
export interface TasteRow {
  kind: TasteKind;
  name: string;
  artist: string;
  album: string;
  cover: string;
  theirs: number | null;
  yours: number | null;
  theirPick: boolean;
  yourPick: boolean;
}

export interface TasteResult {
  /** 0..100, or null with fewer than MIN_SHARED items in common. */
  score: number | null;
  shared: number;
  favourites: TasteRow[];
  disagreements: TasteRow[];
  /** They love it; you haven't rated it. */
  theyLove: TasteRow[];
  /** You love it; they haven't rated it. */
  youLove: TasteRow[];
}

/** The keys an item can be matched on, strongest first. */
export function tasteKeys(item: Pick<TasteItem, 'kind' | 'name' | 'artist' | 'isrc' | 'mbid'>): string[] {
  const name = matchKey(item.name);
  const artist = primaryArtistKey(item.artist);
  if (item.kind === 'artist') return name ? [`r:${name}`] : [];
  if (item.kind === 'album') return name ? [`a:${name}|${artist}`] : [];
  const keys: string[] = [];
  const isrc = usableId(item.isrc);
  const mbid = usableId(item.mbid);
  if (isrc) keys.push(`isrc:${isrc.toUpperCase()}`);
  if (mbid) keys.push(`id:${mbid.toLowerCase()}`);
  if (name) keys.push(`t:${name}|${artist}`);
  return keys;
}

/** The rating used for scoring: the rating, or a Standout with no rating as a high one. */
const effective = (i: TasteItem): number | null =>
  typeof i.rating === 'number' && !Number.isNaN(i.rating) ? Math.max(0, Math.min(100, i.rating)) : i.isPick ? STANDOUT_ONLY : null;

/** How close two ratings are: 1 for the same, 0 at 50 points or more apart. */
export const closeness = (a: number, b: number) => Math.max(0, 1 - Math.abs(a - b) / 50);

/** Every item once: a later item sharing a key with an earlier one is the same thing (the rated one wins). */
function dedupe(items: TasteItem[]): TasteItem[] {
  const sorted = [...items].sort((a, b) => Number(effective(b) !== null) - Number(effective(a) !== null));
  const seen = new Set<string>();
  const out: TasteItem[] = [];
  for (const it of sorted) {
    if (effective(it) === null) continue;
    const keys = tasteKeys(it);
    if (keys.length === 0 || keys.some(k => seen.has(k))) continue;
    keys.forEach(k => seen.add(k));
    out.push(it);
  }
  return out;
}

const row = (theirs: TasteItem | null, yours: TasteItem | null): TasteRow => {
  const base = (theirs || yours)!;
  return {
    kind: base.kind,
    name: base.name,
    artist: base.artist,
    album: base.album,
    cover: theirs?.cover || yours?.cover || '',
    theirs: theirs?.rating ?? null,
    yours: yours?.rating ?? null,
    theirPick: Boolean(theirs?.isPick),
    yourPick: Boolean(yours?.isPick),
  };
};

/** `mine` are the viewer's rated items, `theirs` the other person's (only those the viewer may see). */
export function tasteMatch(mine: TasteItem[], theirs: TasteItem[]): TasteResult {
  const a = dedupe(mine);
  const b = dedupe(theirs);
  const byKey = new Map<string, number>();
  a.forEach((it, i) => tasteKeys(it).forEach(k => byKey.has(k) || byKey.set(k, i)));

  const usedMine = new Set<number>();
  const pairs: { yours: TasteItem; theirs: TasteItem }[] = [];
  const onlyTheirs: TasteItem[] = [];
  for (const it of b) {
    let hit: number | undefined;
    for (const k of tasteKeys(it)) {
      const i = byKey.get(k);
      if (i !== undefined && !usedMine.has(i) && a[i]!.kind === it.kind) {
        hit = i;
        break;
      }
    }
    if (hit === undefined) {
      onlyTheirs.push(it);
      continue;
    }
    usedMine.add(hit);
    pairs.push({ yours: a[hit]!, theirs: it });
  }
  const onlyMine = a.filter((_, i) => !usedMine.has(i));

  let num = 0;
  let den = 0;
  for (const p of pairs) {
    const x = effective(p.yours)!;
    const y = effective(p.theirs)!;
    const bothLove = x >= LOVE && y >= LOVE;
    let w = p.theirs.kind === 'artist' ? 1.5 : 1;
    if (bothLove) w += p.theirs.kind === 'artist' ? 1.5 : 0.5;
    let agree = closeness(x, y);
    if (p.yours.isPick && p.theirs.isPick) {
      w += 1.5;
      agree = Math.max(agree, 1);
    }
    num += w * agree;
    den += w;
  }
  const shared = pairs.length;
  const score = shared >= MIN_SHARED && den > 0 ? Math.round((100 * num) / den) : null;

  const avg = (p: { yours: TasteItem; theirs: TasteItem }) => (effective(p.yours)! + effective(p.theirs)!) / 2;
  const gap = (p: { yours: TasteItem; theirs: TasteItem }) => Math.abs(effective(p.yours)! - effective(p.theirs)!);
  const loved = (i: TasteItem) => i.isPick || (effective(i) ?? 0) >= LOVE;
  const byLove = (x: TasteItem, y: TasteItem) => (effective(y) ?? 0) - (effective(x) ?? 0) || Number(y.isPick) - Number(x.isPick);

  return {
    score,
    shared,
    favourites: pairs
      .filter(p => loved(p.yours) && loved(p.theirs))
      .sort((x, y) => avg(y) - avg(x))
      .slice(0, LIST_LIMIT)
      .map(p => row(p.theirs, p.yours)),
    disagreements: pairs
      .filter(p => gap(p) >= 30)
      .sort((x, y) => gap(y) - gap(x))
      .slice(0, LIST_LIMIT)
      .map(p => row(p.theirs, p.yours)),
    theyLove: onlyTheirs.filter(loved).sort(byLove).slice(0, LIST_LIMIT).map(i => row(i, null)),
    youLove: onlyMine.filter(loved).sort(byLove).slice(0, LIST_LIMIT).map(i => row(null, i)),
  };
}
