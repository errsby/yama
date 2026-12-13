/**
 * Duplicates: the same artist (or release) twice in the catalogue. Found and decided from local data only.
 *
 * Artists are weighed on evidence, never on the name alone (namesakes are common):
 *   merge     same name, and two or more shared release titles, or a shared ISRC, or the same Deezer id where
 *             one side has no MusicBrainz id (MusicBrainz does not call them two people)
 *   different no shared releases or ISRCs, and something tells them apart: two different Deezer ids, or two
 *             different MusicBrainz disambiguations
 *   review    anything else (the curator panel's Smart healing review list: Merge / Not the same)
 * A merge moves releases and credits onto the better-known row and leaves the other as a redirect
 * (catalogWrite.mergeArtist, artist_merges); `bun run heal revert <id>` takes it back. A pair someone marked
 * "Not the same" is never raised again.
 *
 * Releases are only flagged for review: editions and reissues legitimately repeat a title.
 */
import type { Database } from 'bun:sqlite';
import { hasArtistMerges, isMergedArtist, notMerged } from '../../artistMerges';
import { normalizeTitle } from '../../importers/catalogReconcile';
import type { Change, HealKind } from '../types';
import { catalogAlbum, catalogArtist, str, typeName } from './common';

export interface DuplicateNeed {
  kind: 'duplicate';
  entity: 'artist' | 'album';
  id: number;
}

export const pairKey = (entity: string, a: number, b: number) => `duplicate:${entity}:${Math.min(a, b)},${Math.max(a, b)}`;

export interface ArtistEvidence {
  sharedTitles: number;
  sharedIsrcs: number;
  sameDeezer: boolean;
  deezerConflict: boolean;
  bothMbid: boolean;
  disambiguationConflict: boolean;
}

export type PairVerdict = { pair: [number, number]; verdict: 'merge' | 'different' | 'review'; keep: number; drop: number; evidence: ArtistEvidence };

const titlesOf = (cat: Database, id: number) =>
  new Set((cat.query('SELECT title FROM albums WHERE artist = ? LIMIT 2000').all(id) as { title: string }[]).map(r => normalizeTitle(r.title)).filter(Boolean));
const isrcsOf = (cat: Database, id: number) =>
  new Set(
    (cat.query('SELECT r.isrc FROM credits c JOIN recordings r ON r.credit = c.id WHERE c.artist = ? AND r.isrc IS NOT NULL LIMIT 5000').all(id) as { isrc: string }[]).map(
      r => r.isrc
    )
  );
const overlap = (a: Set<string>, b: Set<string>) => [...a].filter(x => b.has(x)).length;

/** The row to keep: the one Deezer links to by its releases, then more releases, more fans, the older row. */
function rank(cat: Database, id: number): number[] {
  const a = cat.query('SELECT deezer_id, fan_count FROM artists WHERE id = ?').get(id) as any;
  const r = cat.query('SELECT COUNT(*) AS n, SUM(deezer_id IS NOT NULL) AS dz FROM albums WHERE artist = ?').get(id) as any;
  return [a?.deezer_id ? 1 : 0, r?.dz || 0, r?.n || 0, a?.fan_count || 0, -id];
}
const better = (cat: Database, a: number, b: number) => {
  const ra = rank(cat, a);
  const rb = rank(cat, b);
  for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i]! > rb[i]! ? a : b;
  return a;
};

/** Weighs two catalogue artists. Exported for the review list and tests. */
export function weighArtists(cat: Database, aId: number, bId: number): PairVerdict | null {
  const a = cat.query('SELECT id, name, mbid, deezer_id, disambiguation FROM artists WHERE id = ?').get(aId) as any;
  const b = cat.query('SELECT id, name, mbid, deezer_id, disambiguation FROM artists WHERE id = ?').get(bId) as any;
  if (!a || !b || a.id === b.id) return null;
  const sameName = normalizeTitle(a.name) === normalizeTitle(b.name);
  const evidence: ArtistEvidence = {
    sharedTitles: overlap(titlesOf(cat, a.id), titlesOf(cat, b.id)),
    sharedIsrcs: overlap(isrcsOf(cat, a.id), isrcsOf(cat, b.id)),
    sameDeezer: Boolean(a.deezer_id && a.deezer_id === b.deezer_id),
    deezerConflict: Boolean(a.deezer_id && b.deezer_id && a.deezer_id !== b.deezer_id),
    bothMbid: Boolean(a.mbid && b.mbid),
    disambiguationConflict: Boolean(a.disambiguation && b.disambiguation && normalizeTitle(a.disambiguation) !== normalizeTitle(b.disambiguation)),
  };
  const shared = evidence.sharedTitles >= 2 || evidence.sharedIsrcs >= 1;
  let verdict: PairVerdict['verdict'] = 'review';
  if (sameName && !evidence.deezerConflict && (shared || (evidence.sameDeezer && !evidence.bothMbid))) verdict = 'merge';
  else if (!shared && evidence.sharedTitles === 0 && (evidence.deezerConflict || evidence.disambiguationConflict)) verdict = 'different';
  const keep = better(cat, a.id, b.id);
  return { pair: [a.id, b.id], verdict, keep, drop: keep === a.id ? b.id : a.id, evidence };
}

/** Pairs someone already decided on (merged, or "Not the same"). */
const decided = (app: Database, key: string) => {
  const r = app.query('SELECT status FROM heal_flags WHERE key = ?').get(key) as { status: string } | null;
  return r ? r.status === 'dismissed' || r.status === 'merged' : false;
};

/** Same-name artists and rows that carry the same Deezer id under the same name, not yet merged. */
function artistTwins(cat: Database, id: number): number[] {
  const a = cat.query('SELECT id, name, deezer_id FROM artists WHERE id = ?').get(id) as any;
  if (!a) return [];
  const want = normalizeTitle(a.name);
  const rows = cat.query(`SELECT id, name FROM artists WHERE LOWER(name) = LOWER(?) AND id <> ?${notMerged(cat)} LIMIT 20`).all(a.name, a.id) as any[];
  if (a.deezer_id) rows.push(...(cat.query(`SELECT id, name FROM artists WHERE deezer_id = ? AND id <> ?${notMerged(cat)} LIMIT 20`).all(a.deezer_id, a.id) as any[]));
  return [...new Set(rows.filter(r => normalizeTitle(r.name) === want).map(r => r.id as number))];
}

function albumTwins(cat: Database, id: number): number[] {
  const al = cat.query('SELECT id, title, artist, type, track_count FROM albums WHERE id = ?').get(id) as any;
  if (!al?.artist) return [];
  return (cat.query('SELECT id, title, type, track_count FROM albums WHERE artist = ? AND id <> ?').all(al.artist, al.id) as any[])
    .filter(x => normalizeTitle(x.title) === normalizeTitle(al.title) && typeName(x.type) === typeName(al.type) && (!x.track_count || !al.track_count || x.track_count === al.track_count))
    .map(x => x.id);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const duplicates: HealKind<DuplicateNeed> = {
  id: 'duplicate',
  cooldownDays: { fixed: 180, none: 60 },

  normalize(raw, ctx) {
    if (!ctx.catalog) return null;
    const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const entity = o.entity === 'artist' || o.entity === 'album' ? o.entity : null;
    if (!entity) return null;
    if (typeof o.rowId === 'number') return { kind: 'duplicate', entity, id: o.rowId };
    const r = entity === 'artist' ? catalogArtist(ctx.catalog, { id: str(o.id, 80), name: str(o.name, 200) }) : catalogAlbum(ctx.catalog, { id: str(o.id, 80), artist: str(o.artist), title: str(o.name) });
    return r?.id ? { kind: 'duplicate', entity, id: Number(r.id) } : null;
  },

  key: need => `${need.entity}:${need.id}`,

  async resolve(need, ctx) {
    const cat = ctx.catalog!;
    if (need.entity === 'album') {
      const ids = albumTwins(cat, need.id).filter(t => !decided(ctx.app, pairKey('album', need.id, t)));
      return { source: 'catalog', confidence: 1, data: { entity: 'album', pairs: ids.map(t => ({ pair: [need.id, t], verdict: 'review', keep: need.id, drop: t })) } };
    }
    if (hasArtistMerges(cat) && isMergedArtist(cat, need.id)) return { source: 'catalog', confidence: 1, data: { entity: 'artist', pairs: [], already: true } };
    const pairs = artistTwins(cat, need.id)
      .filter(t => !decided(ctx.app, pairKey('artist', need.id, t)))
      .map(t => weighArtists(cat, need.id, t))
      .filter((p): p is PairVerdict => Boolean(p));
    return { source: 'catalog', confidence: 1, data: { entity: 'artist', pairs } };
  },

  validate(_need, res) {
    const pairs = (res.data.pairs || []) as PairVerdict[];
    if (res.data.already) return { ok: false, confidence: 0, reason: 'already merged', said: 'This profile was already merged into another one.' };
    if (!pairs.length) return { ok: false, confidence: 0, reason: 'no duplicates', said: 'Looked into it: no other profile for this was found.' };
    if (pairs.every(p => p.verdict === 'different'))
      return { ok: false, confidence: 0, reason: 'different artists', said: 'Looked into it: these are different artists who share a name.' };
    return { ok: true, confidence: pairs.some(p => p.verdict === 'merge') ? 0.9 : 0.5 };
  },

  plan(need, res, ctx) {
    const changes: Change[] = [];
    const merged = new Set<number>();
    for (const p of res.data.pairs as PairVerdict[]) {
      const key = pairKey(need.entity, p.pair[0], p.pair[1]);
      const detail = JSON.stringify({ entity: need.entity, ids: [...p.pair].sort((a, b) => a - b), keep: p.keep, evidence: (p as any).evidence || null, verdict: p.verdict });
      if (p.verdict === 'merge') {
        // Several twins: each merges into the same kept row (the best-ranked of all of them)
        if (merged.has(p.drop)) continue;
        merged.add(p.drop);
        changes.push({ op: 'merge-artist', db: 'catalog', from: p.drop, to: p.keep, flagKey: key, evidence: JSON.stringify(p.evidence) });
      } else if (p.verdict === 'review') {
        changes.push({ op: 'flag', db: 'app', key, kind: 'duplicate', target: `${need.entity}:${need.id}`, detail });
      }
    }
    // Chains (a->b, b->c) would leave a redirect to a redirect: merge everything into the single best row
    const merges = changes.filter((c): c is Extract<Change, { op: 'merge-artist' }> => c.op === 'merge-artist');
    if (merges.length > 1 && ctx.catalog) {
      const ids = [...new Set(merges.flatMap(m => [m.from, m.to]))];
      const best = ids.reduce((x, y) => better(ctx.catalog!, x, y));
      for (const m of merges) {
        const other = m.from === best ? m.to : m.from;
        m.from = other;
        m.to = best;
      }
      const seen = new Set<number>();
      return changes.filter(c => c.op !== 'merge-artist' || (c.from !== c.to && !seen.has(c.from) && Boolean(seen.add(c.from))));
    }
    return changes;
  },

  said(_need, res, status) {
    const pairs = (res.data.pairs || []) as PairVerdict[];
    const merges = pairs.filter(p => p.verdict === 'merge').length;
    const reviews = pairs.filter(p => p.verdict === 'review').length;
    if (status === 'held') return 'Found the duplicate; the merge waits for catalogue changes to be switched on.';
    if (status === 'review') return `Sent for review: ${reviews === 1 ? 'a possible duplicate needs' : `${reviews} possible duplicates need`} a person to decide.`;
    return `Merged ${plural(merges, 'duplicate profile')} into one${reviews ? `; ${plural(reviews, 'other')} sent for review` : ''}.`;
  },
};
