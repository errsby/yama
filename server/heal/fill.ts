/**
 * Healed values in responses: a library tree is sent with its blanks filled from what smart healing found
 * (artwork from art_assets, track length / year / ISRC from heal_values), and stored covers that stopped
 * loading swapped for the picture found in their place. The stored rows stay as they are.
 */
import type { Database } from 'bun:sqlite';
import { db as defaultDb } from '../db';
import { artKey, brokenFixKey } from './kinds/art';
import { detailsKey } from './kinds/details';
import { requestHeal } from './pipeline';

const blankIsrc = (v: unknown) => !v || v === '—';

/** Fills empty covers (albums and artists from the art, tracks from their album) and blank track details, in place. */
export function fillTreeHealed<T extends { type?: string; name?: string; cover_url?: string | null; tracks?: any[]; children?: T[] }>(
  tree: T[],
  db: Database = defaultDb
): T[] {
  const readArt = db.query("SELECT url FROM art_assets WHERE key = ? AND status = 'found'");
  const readValue = db.query('SELECT value FROM heal_values WHERE key = ?');
  const artMemo = new Map<string, string>();
  const art = (req: { target: 'artist' | 'album'; artist: string; album?: string }) => {
    const key = artKey(req);
    if (!key) return '';
    if (!artMemo.has(key)) artMemo.set(key, ((readArt.get(key) as { url: string } | null)?.url) || '');
    return artMemo.get(key) || '';
  };
  // A stored cover that stopped loading somewhere, and was replaced: the replacement, for everyone.
  // A replacement can break too, so the swaps are followed a few steps.
  const fixMemo = new Map<string, string>();
  const swapped = (req: { target: 'artist' | 'album'; artist: string; album?: string }, url: string): string => {
    const memoKey = `${artKey(req)}|${url}`;
    const hit = fixMemo.get(memoKey);
    if (hit !== undefined) return hit;
    let cur = url;
    for (let hops = 0; hops < 4; hops++) {
      const k = brokenFixKey(req, cur);
      const row = k ? (readValue.get(k) as { value: string } | null) : null;
      if (!row) break;
      let next = '';
      try {
        next = String(JSON.parse(row.value) || '');
      } catch {}
      if (!next || next === cur) break;
      cur = next;
    }
    fixMemo.set(memoKey, cur);
    return cur;
  };
  const detail = (t: any): Record<string, any> | null => {
    const k = detailsKey(t.a || '', t.t || '');
    if (!k) return null;
    const row = readValue.get(`details:${k}`) as { value: string } | null;
    return row ? JSON.parse(row.value) : null;
  };
  const walk = (nodes: T[], albumCover: string, artistName: string) => {
    for (const n of nodes) {
      const name = n.name || '';
      const artist = n.type === 'Artist' ? name : artistName;
      const nodeReq =
        n.type === 'Artist'
          ? ({ target: 'artist', artist: name } as const)
          : n.type === 'Album'
            ? ({ target: 'album', artist: artist || n.tracks?.find((t: any) => t?.a)?.a || '', album: name } as const)
            : null;
      if (nodeReq && nodeReq.artist) {
        if (!n.cover_url) n.cover_url = art(nodeReq) || n.cover_url;
        else n.cover_url = swapped(nodeReq, n.cover_url);
      }
      const here = n.type === 'Album' ? n.cover_url || albumCover : albumCover;
      for (const t of n.tracks || []) {
        if (!t) continue;
        if (!t.cover_url) t.cover_url = here || (t.a && t.al ? art({ target: 'album', artist: t.a, album: t.al }) : '') || t.cover_url;
        else if (t.a && t.al) t.cover_url = swapped({ target: 'album', artist: t.a, album: t.al }, t.cover_url);
        if (!t.len || !t.y || blankIsrc(t.isrc)) {
          const d = detail(t);
          if (d) {
            if (!t.len && d.len) t.len = d.len;
            if (!t.y && d.y) t.y = d.y;
            if (blankIsrc(t.isrc) && d.isrc) t.isrc = d.isrc;
          }
        }
      }
      if (n.children?.length) walk(n.children, here, artist);
    }
  };
  walk(tree, '', '');
  return tree;
}

const SCAN_BATCH = 40;

/**
 * The background scan: what libraries are missing (artwork, track details), queued a little at a time at
 * the lowest priority, and only items with no job yet. Returns how many were queued.
 */
export function scanLibraries(db: Database = defaultDb, limit = SCAN_BATCH, kinds: Array<'art' | 'details'> = ['art', 'details']): number {
  const has = db.query('SELECT 1 FROM heal_jobs WHERE key = ?');
  const found = db.query("SELECT 1 FROM art_assets WHERE key = ? AND status = 'found'");
  const needs: any[] = [];
  const push = (n: any, key: string) => {
    if (!key || has.get(key) || needs.some(x => x.__key === key)) return;
    if (n.kind === 'art' && found.get(key.slice(4))) return; // artwork the art healer already found
    needs.push({ ...n, __key: key });
  };
  for (const r of db
    .query(
      `SELECT DISTINCT name AS artist FROM nodes WHERE type = 'Artist' AND deleted_at IS NULL AND COALESCE(cover_url, '') = ''
       UNION
       SELECT DISTINCT t.artist FROM tracks t WHERE t.deleted_at IS NULL AND COALESCE(t.artist, '') <> ''
         AND NOT EXISTS (SELECT 1 FROM nodes a WHERE a.type = 'Artist' AND a.deleted_at IS NULL AND LOWER(a.name) = LOWER(t.artist) AND COALESCE(a.cover_url, '') <> '')
       LIMIT 2000`
    )
    .all() as { artist: string }[]) {
    if (!kinds.includes('art')) break;
    if (needs.length >= limit) break;
    push({ kind: 'art', target: 'artist', artist: r.artist }, `art:${artKey({ target: 'artist', artist: r.artist })}`);
  }
  for (const r of db
    .query(
      `SELECT n.name AS album, COALESCE(p.name, (SELECT t.artist FROM tracks t WHERE t.node_id = n.id AND t.deleted_at IS NULL LIMIT 1), '') AS artist
         FROM nodes n LEFT JOIN nodes p ON p.id = n.parent_id AND p.type = 'Artist'
        WHERE n.type = 'Album' AND n.deleted_at IS NULL AND COALESCE(n.cover_url, '') = ''
       UNION
       SELECT DISTINCT t.album, t.artist FROM tracks t LEFT JOIN nodes n ON n.id = t.node_id
        WHERE t.deleted_at IS NULL AND COALESCE(t.cover_url, '') = '' AND COALESCE(n.cover_url, '') = ''
          AND COALESCE(t.album, '') <> '' AND COALESCE(t.artist, '') <> '' AND COALESCE(n.system_key, '') = ''
       LIMIT 2000`
    )
    .all() as { album: string; artist: string }[]) {
    if (!kinds.includes('art')) break;
    if (needs.length >= limit) break;
    if (r.artist && r.album) push({ kind: 'art', target: 'album', artist: r.artist, album: r.album }, `art:${artKey({ target: 'album', artist: r.artist, album: r.album })}`);
  }
  for (const r of db
    .query(
      `SELECT DISTINCT t.artist, t.title, t.album FROM tracks t
        WHERE t.deleted_at IS NULL AND COALESCE(t.artist, '') <> '' AND COALESCE(t.title, '') <> ''
          AND (COALESCE(t.length, 0) = 0 OR COALESCE(t.year, 0) = 0 OR COALESCE(t.isrc, '') IN ('', '—'))
        LIMIT 2000`
    )
    .all() as { artist: string; title: string; album: string }[]) {
    if (!kinds.includes('details')) break;
    if (needs.length >= limit) break;
    push({ kind: 'details', artist: r.artist, title: r.title, album: r.album }, `details:${detailsKey(r.artist, r.title)}`);
  }
  if (!needs.length) return 0;
  requestHeal(
    needs.map(({ __key, ...n }) => n),
    'scan',
    db
  );
  return needs.length;
}
