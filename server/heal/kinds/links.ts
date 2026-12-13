/**
 * Missing links: an artist or release with no Deezer id, a recording with no ISRC or Deezer id. Local
 * first for recordings (the same song elsewhere in the catalogue with an ISRC, about the same length),
 * then Deezer. Blank fields only: an existing link is never replaced.
 */
import { RECORDING_ROW, recordingsByTitle } from '../../catalogWrite';
import { normalizeTitle } from '../../importers/catalogReconcile';
import type { Change, HealKind } from '../types';
import { catalogAlbum, catalogArtist, deezerAlbumFor, deezerArtistFor, leadArtist, str } from './common';

export interface LinksNeed {
  kind: 'links';
  entity: 'artist' | 'album' | 'recording';
  id: number;
}

const ENTITIES = ['artist', 'album', 'recording'] as const;

function row(cat: any, need: LinksNeed): any {
  if (need.entity === 'artist') return cat.query('SELECT * FROM artists WHERE id = ?').get(need.id);
  if (need.entity === 'album') return cat.query("SELECT al.*, COALESCE(al.credit, ar.name, '') AS artist_name FROM albums al LEFT JOIN artists ar ON ar.id = al.artist WHERE al.id = ?").get(need.id);
  return cat.query(`${RECORDING_ROW} WHERE r.id = ?`).get(need.id);
}

export const links: HealKind<LinksNeed> = {
  id: 'links',
  cooldownDays: { fixed: 60, none: 30 },

  normalize(raw, ctx) {
    if (!ctx.catalog) return null;
    const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const entity = ENTITIES.find(e => e === o.entity);
    if (!entity) return null;
    if (typeof o.rowId === 'number') return { kind: 'links', entity, id: o.rowId };
    const r =
      entity === 'artist'
        ? catalogArtist(ctx.catalog, { id: str(o.id, 80), name: str(o.name, 200) })
        : entity === 'album'
          ? catalogAlbum(ctx.catalog, { id: str(o.id, 80), artist: str(o.artist), title: str(o.name) })
          : str(o.name) && str(o.artist)
            ? recordingsByTitle(ctx.catalog, str(o.name), str(o.artist), 1)[0]
            : null;
    return r?.id ? { kind: 'links', entity, id: Number(r.id) } : null;
  },

  key: need => `${need.entity}:${need.id}`,

  detect(need, ctx) {
    const r = ctx.catalog ? row(ctx.catalog, need) : null;
    if (!r) return false;
    return need.entity === 'recording' ? !r.isrc || !r.deezer_id : !r.deezer_id;
  },

  async resolve(need, ctx) {
    const cat = ctx.catalog!;
    const r = row(cat, need);
    if (!r) return null;
    if (need.entity === 'artist') {
      const dz = await deezerArtistFor(ctx, r);
      return dz ? { source: 'deezer', confidence: dz.confidence, data: { deezer_id: dz.id, name: dz.name, fan_count: dz.fans } } : null;
    }
    if (need.entity === 'album') {
      const dz = await deezerAlbumFor(ctx, { ...r, deezer_id: null });
      return dz ? { source: 'deezer', confidence: dz.confidence, data: { deezer_id: dz.data.id, name: dz.data.title } } : null;
    }
    // Recording: the same song elsewhere in the catalogue first
    const same = recordingsByTitle(cat, r.title, r.artist_name, 20).filter(x => x.id !== r.id && x.isrc && (!r.len || !x.len || Math.abs(x.len - r.len) <= 5));
    if (same[0] && !r.isrc) return { source: 'catalog', confidence: 0.85, data: { isrc: same[0].isrc, deezer_id: r.deezer_id ? null : same[0].deezer_id || null, name: r.title } };
    const q = `artist:"${leadArtist(r.artist_name)}" track:"${r.title}"`;
    const found = await ctx.online.deezer(`/search/track?q=${encodeURIComponent(q)}&limit=10`);
    const hit = ((found?.data || []) as any[]).find(
      t => normalizeTitle(t?.title || '') === normalizeTitle(r.title) && normalizeTitle(t?.artist?.name || '') === normalizeTitle(leadArtist(r.artist_name)) && (!r.len || Math.abs(Number(t.duration || 0) - r.len) <= 5)
    );
    if (!hit) return null;
    const full = r.isrc ? null : await ctx.online.deezer(`/track/${hit.id}`);
    return { source: 'deezer', confidence: r.len ? 0.9 : 0.8, data: { deezer_id: hit.id, isrc: full?.isrc || '', name: hit.title } };
  },

  validate(need, res, ctx) {
    const r = row(ctx.catalog!, need);
    if (!r) return { ok: false, confidence: 0, reason: 'gone' };
    const name = need.entity === 'artist' ? r.name : r.title;
    if (res.data.name && normalizeTitle(res.data.name) !== normalizeTitle(name) && need.entity !== 'album')
      return { ok: false, confidence: 0, reason: 'different name' };
    if (res.data.isrc && !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(String(res.data.isrc))) res.data.isrc = '';
    if (!res.data.deezer_id && !res.data.isrc) return { ok: false, confidence: 0, reason: 'nothing found' };
    return res.confidence >= 0.8 ? { ok: true, confidence: res.confidence } : { ok: false, confidence: res.confidence, reason: 'not sure enough' };
  },

  plan(need, res, ctx) {
    const r = row(ctx.catalog!, need);
    const table = need.entity === 'artist' ? 'artists' : need.entity === 'album' ? 'albums' : 'recordings';
    const changes: Change[] = [];
    if (res.data.deezer_id && !r.deezer_id) changes.push({ op: 'set', db: 'catalog', table, id: r.id, field: 'deezer_id', from: r.deezer_id, to: Number(res.data.deezer_id) });
    if (need.entity === 'recording' && res.data.isrc && !r.isrc) changes.push({ op: 'set', db: 'catalog', table, id: r.id, field: 'isrc', from: r.isrc, to: res.data.isrc });
    if (need.entity === 'artist' && res.data.fan_count && !r.fan_count) changes.push({ op: 'set', db: 'catalog', table, id: r.id, field: 'fan_count', from: r.fan_count, to: res.data.fan_count });
    return changes;
  },
};
