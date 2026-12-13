/** Lookups the heal kinds share: catalogue rows by public id or name, and Deezer entities verified by name. */
import type { Database } from 'bun:sqlite';
import { findByPublicId } from '../../catalogStore';
import { ALBUM_ROW, findAlbum, findArtist } from '../../catalogWrite';
import { notMerged, resolveArtistId } from '../../artistMerges';
import { matchAlbum, normalizeTitle } from '../../importers/catalogReconcile';
import { RECORD_TYPES } from '../../catalogCompactSchema';
import type { HealContext } from '../types';

export const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : typeof v === 'number' ? String(v) : '');

/** "Can feat. Damo Suzuki" -> "Can": the artist a release is filed under. */
export const leadArtist = (raw: string) => raw.split(/\s+(?:feat\.?|ft\.?|&|with|x)\s+|,\s+/i)[0] || raw;

/** Drops edition tags, so "Album (Deluxe Edition)" finds "Album". */
export const plainTitle = (raw: string) =>
  normalizeTitle(raw.replace(/\s*[([](?:[^)\]]*?)(?:deluxe|remaster|edition|version|expanded|anniversary|bonus|mono|stereo|explicit|reissue)[^)\]]*[)\]]/gi, ''));

/** Deezer's record_type in the catalogue's words. */
export function deezerType(recordType: string | undefined): string {
  const f = String(recordType || '').toLowerCase();
  if (f.startsWith('compil')) return 'compilation';
  return f === 'single' || f === 'ep' ? f : 'album';
}

export const typeName = (n: number | null | undefined) => RECORD_TYPES[n ?? 0] || 'album';

/** A catalogue album row by public id ("123" Deezer id, "mb:…", "cat:…") or by artist + title. */
export function catalogAlbum(cat: Database, q: { id?: string; artist?: string; title?: string }): any | null {
  if (q.id) {
    const rowId = findByPublicId(cat, 'albums', q.id);
    if (rowId) return cat.query(`${ALBUM_ROW} WHERE al.id = ?`).get(rowId);
  }
  if (q.title) return findAlbum(cat, { title: q.title, artistName: q.artist || '' });
  return null;
}

export function catalogArtist(cat: Database, q: { id?: string; name?: string }): any | null {
  if (q.id) {
    const rowId = findByPublicId(cat, 'artists', q.id);
    if (rowId) return cat.query('SELECT * FROM artists WHERE id = ?').get(resolveArtistId(cat, rowId));
  }
  return q.name ? findArtist(cat, { name: q.name }) : null;
}

/**
 * The Deezer artist with exactly this name. With a stored Deezer id that one is used (and checked). With
 * several namesakes and no stored link, the best-known one is taken only when it is clearly the best known
 * (ten times the fans of the next), otherwise null: a wrong artist is worse than none.
 */
export async function deezerArtist(ctx: HealContext, name: string, deezerId?: number | null): Promise<{ id: number; name: string; fans: number; picture: string; confidence: number } | null> {
  const want = normalizeTitle(leadArtist(name));
  if (deezerId) {
    const a = await ctx.online.deezer(`/artist/${deezerId}`);
    if (a && normalizeTitle(a.name || '') === want) return { id: a.id, name: a.name, fans: a.nb_fan || 0, picture: a.picture_xl || a.picture_big || '', confidence: 0.95 };
  }
  const found = await ctx.online.deezer(`/search/artist?q=${encodeURIComponent(leadArtist(name))}&limit=10`);
  const same = ((found?.data || []) as any[]).filter(a => normalizeTitle(a?.name || '') === want).sort((a, b) => (b.nb_fan || 0) - (a.nb_fan || 0));
  const best = same[0];
  if (!best) return null;
  const next = same[1];
  if (next && (best.nb_fan || 0) < 10 * (next.nb_fan || 0)) return null;
  return { id: best.id, name: best.name, fans: best.nb_fan || 0, picture: best.picture_xl || best.picture_big || '', confidence: next ? 0.8 : 0.9 };
}

/** The Deezer release matching a catalogue album (stored id first, then a verified search). */
export async function deezerAlbumFor(ctx: HealContext, album: { title: string; artist_name: string; deezer_id?: number | null; type?: number | null }): Promise<{ data: any; confidence: number } | null> {
  const artistNames = new Set([normalizeTitle(album.artist_name || ''), normalizeTitle(leadArtist(album.artist_name || ''))]);
  const local = [{ ...album, record_type: typeName(album.type) }];
  const same = (d: any) => artistNames.has(normalizeTitle(d?.artist?.name || '')) && (() => {
    const m = matchAlbum(local, { id: d.id, title: d.title || '', format: d.record_type });
    return Boolean(m && m !== 'ambiguous');
  })();
  if (album.deezer_id) {
    const d = await ctx.online.deezer(`/album/${album.deezer_id}`);
    if (d && same(d)) return { data: d, confidence: 0.95 };
  }
  const q = `${leadArtist(album.artist_name || '')} ${album.title}`.replace(/[‘’]/g, "'");
  const found = await ctx.online.deezer(`/search/album?q=${encodeURIComponent(q)}&limit=10`);
  const hit = ((found?.data || []) as any[]).find(same);
  if (!hit) return null;
  const d = await ctx.online.deezer(`/album/${hit.id}`);
  return d && same(d) ? { data: d, confidence: 0.85 } : null;
}

export const rowCount = (cat: Database, sql: string, ...args: any[]) => Number((cat.query(sql).get(...args) as any)?.n || 0);

// ---------------------------------------------------------------- same-name artists

export interface NamesakeLink {
  /** Catalogue artist row id. */
  artistId: number;
  deezerId: number;
  deezerName: string;
  fans: number;
  picture: string;
  /** Release titles the two share. */
  overlap: number;
  confidence: number;
}

/** Catalogue artists with exactly this name (fake-release rows left out), most popular first. */
export function localNamesakes(cat: Database, name: string): any[] {
  const want = normalizeTitle(name);
  return (
    cat
      .query(
        `SELECT a.id, a.name, a.deezer_id, a.fan_count, a.album_count, a.disambiguation,
           (SELECT COUNT(*) FROM albums al WHERE al.artist = a.id) AS releases
         FROM artists a WHERE LOWER(a.name) = LOWER(?) AND LOWER(COALESCE(a.disambiguation, '')) NOT LIKE '%fake release%'${notMerged(cat, 'a.id')} LIMIT 20`
      )
      .all(name.trim()) as any[]
  )
    .filter(a => normalizeTitle(a.name) === want)
    .sort((a, b) => (b.fan_count || 0) - (a.fan_count || 0) || (b.releases || 0) - (a.releases || 0) || a.id - b.id);
}

const MAX_DEEZER_NAMESAKES = 4;

/**
 * Which Deezer artist is which catalogue artist, for everyone sharing a name. Each Deezer namesake (the
 * best-known first) is matched to the catalogue namesake whose releases it shares the most titles with:
 * two shared titles, or one when that is all the catalogue artist has. A name held by one artist on both
 * sides is linked by name alone (the old rule: a clear favourite, ten times the next one's fans). Anyone
 * left without a match stays unlinked: a wrong artist is worse than none.
 */
export async function matchNamesakes(ctx: HealContext, name: string): Promise<NamesakeLink[]> {
  const cat = ctx.catalog!;
  const locals = localNamesakes(cat, name);
  if (!locals.length) return [];
  const want = normalizeTitle(leadArtist(name));
  const found = await ctx.online.deezer(`/search/artist?q=${encodeURIComponent(leadArtist(name))}&limit=10`);
  const remotes = ((found?.data || []) as any[])
    .filter(a => a?.id && normalizeTitle(a.name || '') === want)
    .sort((a, b) => (b.nb_fan || 0) - (a.nb_fan || 0))
    .slice(0, MAX_DEEZER_NAMESAKES);
  if (!remotes.length) return [];
  const link = (l: any, r: any, overlap: number, confidence: number): NamesakeLink => ({
    artistId: l.id,
    deezerId: Number(r.id),
    deezerName: String(r.name),
    fans: r.nb_fan || 0,
    picture: r.picture_xl || r.picture_big || '',
    overlap,
    confidence,
  });

  // One on each side, or one clear favourite on Deezer for a lone catalogue artist
  if (locals.length === 1) {
    const [best, next] = remotes;
    if (best && (!next || (best.nb_fan || 0) >= 10 * (next.nb_fan || 0))) return [link(locals[0], best, 0, next ? 0.8 : 0.9)];
  }

  // Several on a side: by shared release titles
  const localTitles = new Map<number, Set<string>>();
  for (const l of locals) {
    const titles = (cat.query('SELECT title FROM albums WHERE artist = ? LIMIT 500').all(l.id) as any[]).map(r => normalizeTitle(plainTitle(r.title || ''))).filter(Boolean);
    localTitles.set(l.id, new Set(titles));
  }
  const pairs: Array<{ l: any; r: any; overlap: number }> = [];
  for (const r of remotes) {
    const list = await ctx.online.deezer(`/artist/${r.id}/albums?limit=100`);
    const titles = new Set(((list?.data || []) as any[]).map(a => normalizeTitle(plainTitle(a.title || ''))).filter(Boolean));
    for (const l of locals) {
      let overlap = 0;
      for (const t of localTitles.get(l.id) || []) if (titles.has(t)) overlap++;
      const enough = overlap >= 2 || (overlap === 1 && (localTitles.get(l.id)?.size || 0) === 1);
      if (enough) pairs.push({ l, r, overlap });
    }
  }
  pairs.sort((a, b) => b.overlap - a.overlap || (b.r.nb_fan || 0) - (a.r.nb_fan || 0));
  const usedL = new Set<number>();
  const usedR = new Set<number>();
  const out: NamesakeLink[] = [];
  for (const p of pairs) {
    if (usedL.has(p.l.id) || usedR.has(p.r.id)) continue;
    // A pair that ties with another for this catalogue artist is not certain enough
    const rival = pairs.find(q => q !== p && q.l.id === p.l.id && !usedR.has(q.r.id) && q.overlap === p.overlap);
    if (rival) continue;
    usedL.add(p.l.id);
    usedR.add(p.r.id);
    out.push(link(p.l, p.r, p.overlap, p.overlap >= 3 ? 0.9 : 0.82));
  }
  return out;
}

/** The Deezer artist for one catalogue artist: its stored link (checked), else its namesake match. */
export async function deezerArtistFor(ctx: HealContext, artist: { id: number; name: string; deezer_id?: number | null }): Promise<{ id: number; name: string; fans: number; picture: string; confidence: number } | null> {
  if (artist.deezer_id) {
    const a = await ctx.online.deezer(`/artist/${artist.deezer_id}`);
    if (a && normalizeTitle(a.name || '') === normalizeTitle(leadArtist(artist.name))) {
      return { id: a.id, name: a.name, fans: a.nb_fan || 0, picture: a.picture_xl || a.picture_big || '', confidence: 0.95 };
    }
  }
  const mine = (await matchNamesakes(ctx, artist.name)).find(m => m.artistId === artist.id);
  return mine ? { id: mine.deezerId, name: mine.deezerName, fans: mine.fans, picture: mine.picture, confidence: mine.confidence } : null;
}
