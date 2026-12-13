/**
 * Release types (album / single / EP / compilation) that disagree with the release's Deezer entry. Only
 * between those four: Deezer has no "live" or "broadcast", so those are never changed.
 */
import { recordTypeNumber } from '../../catalogWrite';
import { normalizeTitle } from '../../importers/catalogReconcile';
import type { HealKind } from '../types';
import { catalogAlbum, deezerType, str, typeName } from './common';

export interface ReleaseTypeNeed {
  kind: 'release-type';
  albumId: number;
}

const COMPARABLE = new Set(['album', 'single', 'ep', 'compilation']);

export const releaseType: HealKind<ReleaseTypeNeed> = {
  id: 'release-type',
  cooldownDays: { fixed: 90, none: 60 },

  normalize(raw, ctx) {
    if (!ctx.catalog) return null;
    const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const r = typeof o.albumId === 'number' ? { id: o.albumId } : catalogAlbum(ctx.catalog, { id: str(o.album, 80), artist: str(o.artist), title: str(o.title) });
    return r?.id ? { kind: 'release-type', albumId: Number(r.id) } : null;
  },

  key: need => `album:${need.albumId}`,

  detect(need, ctx) {
    const al = ctx.catalog?.query('SELECT type, deezer_id FROM albums WHERE id = ?').get(need.albumId) as any;
    // Only releases with a Deezer link can be compared; a missing link is the links kind's job
    return Boolean(al?.deezer_id) && COMPARABLE.has(typeName(al.type));
  },

  async resolve(need, ctx) {
    const al = ctx.catalog!.query('SELECT title, deezer_id FROM albums WHERE id = ?').get(need.albumId) as any;
    if (!al?.deezer_id) return null;
    const d = await ctx.online.deezer(`/album/${al.deezer_id}`);
    if (!d) return null;
    return { source: 'deezer', confidence: 0.9, data: { type: deezerType(d.record_type), title: String(d.title || '') } };
  },

  validate(need, res, ctx) {
    const al = ctx.catalog!.query('SELECT title, type FROM albums WHERE id = ?').get(need.albumId) as any;
    if (!al) return { ok: false, confidence: 0, reason: 'gone' };
    const a = normalizeTitle(al.title);
    const b = normalizeTitle(res.data.title);
    if (!(a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `))) return { ok: false, confidence: 0, reason: 'linked release has another title' };
    if (!COMPARABLE.has(typeName(al.type))) return { ok: false, confidence: 0, reason: 'live or broadcast: Deezer has no such type' };
    if (typeName(al.type) === res.data.type) return { ok: false, confidence: res.confidence, reason: 'already agrees' };
    return { ok: true, confidence: res.confidence };
  },

  plan(need, res, ctx) {
    const al = ctx.catalog!.query('SELECT id, type FROM albums WHERE id = ?').get(need.albumId) as any;
    return [{ op: 'set', db: 'catalog', table: 'albums', id: al.id, field: 'type', from: al.type, to: recordTypeNumber(res.data.type) }];
  },
};
