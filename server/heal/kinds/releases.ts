/**
 * Artists missing releases (a recent album the catalogue never got). The artist's Deezer discography is
 * compared with the catalogue; releases it does not have are added, linked to the artist, with their
 * Deezer id, type, date and cover. Nothing existing is changed.
 */
import { findAlbum } from '../../catalogWrite';
import { normalizeTitle } from '../../importers/catalogReconcile';
import type { Change, HealKind } from '../types';
import { catalogArtist, deezerArtistFor, deezerType, str } from './common';

export interface ReleasesNeed {
  kind: 'releases';
  artistId: number;
}

const MAX_NEW = 50;

export const releases: HealKind<ReleasesNeed> = {
  id: 'releases',
  // An artist's discography is checked again after a couple of weeks (new releases come out)
  cooldownDays: { fixed: 14, none: 14 },

  normalize(raw, ctx) {
    if (!ctx.catalog) return null;
    const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const row = typeof o.artistId === 'number' ? { id: o.artistId } : catalogArtist(ctx.catalog, { id: str(o.artist, 80), name: str(o.name, 200) });
    return row?.id ? { kind: 'releases', artistId: Number(row.id) } : null;
  },

  key: need => `artist:${need.artistId}`,

  async resolve(need, ctx) {
    const cat = ctx.catalog!;
    const artist = cat.query('SELECT * FROM artists WHERE id = ?').get(need.artistId) as any;
    if (!artist) return null;
    const dz = await deezerArtistFor(ctx, artist);
    if (!dz) return null;
    const list = await ctx.online.deezer(`/artist/${dz.id}/albums?limit=100`);
    const albums = ((list?.data || []) as any[]).map(a => ({
      deezerId: Number(a.id),
      title: String(a.title || ''),
      record_type: deezerType(a.record_type),
      release_date: String(a.release_date || ''),
      cover_url: String(a.cover_xl || a.cover_big || ''),
    }));
    return { source: 'deezer', confidence: dz.confidence, data: { deezerArtistId: dz.id, deezerName: dz.name, albums } };
  },

  validate(need, res, ctx) {
    const artist = ctx.catalog!.query('SELECT name FROM artists WHERE id = ?').get(need.artistId) as any;
    if (!artist || normalizeTitle(res.data.deezerName) !== normalizeTitle(artist.name)) return { ok: false, confidence: 0, reason: 'different artist' };
    if (!Array.isArray(res.data.albums)) return { ok: false, confidence: 0, reason: 'no discography' };
    return res.confidence >= 0.8 ? { ok: true, confidence: res.confidence } : { ok: false, confidence: res.confidence, reason: 'not sure enough' };
  },

  plan(need, res, ctx) {
    const cat = ctx.catalog!;
    const artist = cat.query('SELECT * FROM artists WHERE id = ?').get(need.artistId) as any;
    const changes: Change[] = [];
    for (const a of res.data.albums as any[]) {
      if (changes.length >= MAX_NEW) break;
      if (!a.title) continue;
      if (findAlbum(cat, { title: a.title, artistId: artist.id, artistName: artist.name, deezerId: a.deezerId })) continue;
      changes.push({
        op: 'insert-album',
        db: 'catalog',
        input: { title: a.title, artistId: artist.id, artistName: artist.name, deezerId: a.deezerId, record_type: a.record_type, release_date: a.release_date, cover_url: a.cover_url },
      });
    }
    if (!artist.deezer_id) changes.push({ op: 'set', db: 'catalog', table: 'artists', id: artist.id, field: 'deezer_id', from: artist.deezer_id, to: res.data.deezerArtistId });
    return changes;
  },
};
