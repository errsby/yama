/**
 * Tracks shown with no length, year or ISRC. The answer is kept as a healed value (heal_values) and filled
 * into responses where the field is blank (fill.ts); library rows are never written. Local catalogue first.
 */
import { recordingsByTitle } from '../../catalogWrite';
import { normalizeTitle } from '../../importers/catalogReconcile';
import type { HealKind } from '../types';
import { leadArtist, str } from './common';

export const DETAIL_FIELDS = ['len', 'y', 'isrc'] as const;
export type DetailField = (typeof DETAIL_FIELDS)[number];

export interface DetailsNeed {
  kind: 'details';
  artist: string;
  title: string;
  album: string;
}

export const detailsKey = (artist: string, title: string) => {
  const a = normalizeTitle(leadArtist(artist || ''));
  const t = normalizeTitle(title || '');
  return a && t ? `${a}|${t}` : '';
};

const ISRC = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;

export const details: HealKind<DetailsNeed> = {
  id: 'details',
  cooldownDays: { fixed: 90, none: 30 },

  normalize(raw) {
    const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const artist = str(o.artist, 200);
    const title = str(o.title, 300);
    return artist && title ? { kind: 'details', artist, title, album: str(o.album, 300) } : null;
  },

  key: need => detailsKey(need.artist, need.title),

  answer(need, ctx) {
    const row = ctx.app.query('SELECT value FROM heal_values WHERE key = ?').get(`details:${detailsKey(need.artist, need.title)}`) as { value: string } | null;
    return row ? { status: 'fixed', value: JSON.parse(row.value) } : null;
  },

  async resolve(need, ctx) {
    const cat = ctx.catalog;
    if (cat) {
      const recs = recordingsByTitle(cat, need.title, leadArtist(need.artist), 20);
      const album = normalizeTitle(need.album);
      const best = recs.find(r => album && r.album && normalizeTitle(((cat.query('SELECT title FROM albums WHERE id = ?').get(r.album) as any)?.title) || '') === album) || recs[0];
      if (best) {
        const al = best.album ? (cat.query('SELECT date FROM albums WHERE id = ?').get(best.album) as any) : null;
        const y = al?.date ? Math.floor(al.date / 10000) : 0;
        const out = { len: best.len || 0, y, isrc: best.isrc || '' };
        if (out.len || out.y || out.isrc) return { source: 'catalog', confidence: 0.85, data: out };
      }
    }
    const q = `artist:"${leadArtist(need.artist)}" track:"${need.title}"`;
    const found = await ctx.online.deezer(`/search/track?q=${encodeURIComponent(q)}&limit=10`);
    const hit = ((found?.data || []) as any[]).find(
      t => normalizeTitle(t?.title || '') === normalizeTitle(need.title) && normalizeTitle(t?.artist?.name || '') === normalizeTitle(leadArtist(need.artist))
    );
    if (!hit) return null;
    const full = await ctx.online.deezer(`/track/${hit.id}`);
    const y = Number(String(full?.release_date || full?.album?.release_date || '').slice(0, 4)) || 0;
    return { source: 'deezer', confidence: 0.85, data: { len: Number(hit.duration || 0), y, isrc: String(full?.isrc || '') } };
  },

  validate(_need, res) {
    const d = res.data || {};
    if (d.isrc && !ISRC.test(d.isrc)) d.isrc = '';
    if (!(d.len > 0 && d.len < 6 * 3600)) d.len = 0;
    if (!(d.y >= 1900 && d.y <= new Date().getFullYear() + 1)) d.y = 0;
    if (!d.len && !d.y && !d.isrc) return { ok: false, confidence: 0, reason: 'nothing usable' };
    return res.confidence >= 0.8 ? { ok: true, confidence: res.confidence } : { ok: false, confidence: res.confidence, reason: 'not sure enough' };
  },

  plan(need, res) {
    const value: Record<string, unknown> = {};
    for (const f of DETAIL_FIELDS) if (res.data[f]) value[f] = res.data[f];
    return [{ op: 'value', db: 'app', key: `details:${detailsKey(need.artist, need.title)}`, kind: 'details', value, source: res.source, confidence: res.confidence }];
  },

  valueOf: (_need, res) => {
    const value: Record<string, unknown> = {};
    for (const f of DETAIL_FIELDS) if (res.data[f]) value[f] = res.data[f];
    return value;
  },
};
