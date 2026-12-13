/**
 * Same-name artists: when the catalogue holds several artists by one name (MusicBrainz tells them apart,
 * Deezer has its own namesakes), each gets the Deezer artist whose releases it shares (common.ts
 * matchNamesakes), with Deezer's fan count so pages and search rank namesakes by popularity. Only blanks are
 * filled: a link already stored is never moved (a wrong one is reported, and reverted from heal_log).
 */
import { normalizeTitle } from '../../importers/catalogReconcile';
import type { Change, HealKind } from '../types';
import { catalogArtist, localNamesakes, matchNamesakes, str } from './common';

export interface NamesakesNeed {
  kind: 'namesakes';
  name: string;
}

export const namesakes: HealKind<NamesakesNeed> = {
  id: 'namesakes',
  cooldownDays: { fixed: 30, none: 21 },
  maxTries: 3,

  normalize(raw, ctx) {
    if (!ctx.catalog) return null;
    const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const name = str(o.name, 200) || (str(o.artist, 80) ? catalogArtist(ctx.catalog, { id: str(o.artist, 80) })?.name || '' : '');
    return name ? { kind: 'namesakes', name } : null;
  },

  key: need => `name:${normalizeTitle(need.name)}`,

  // Worth a job when the name is shared and someone sharing it has no Deezer link or no popularity yet
  detect(need, ctx) {
    const locals = localNamesakes(ctx.catalog!, need.name);
    return locals.length >= 2 && locals.some(a => !a.deezer_id || !a.fan_count);
  },

  async resolve(need, ctx) {
    const links = await matchNamesakes(ctx, need.name);
    return links.length ? { source: 'deezer', confidence: Math.min(...links.map(l => l.confidence)), data: { links } } : null;
  },

  validate(need, res, ctx) {
    const links = res.data.links as any[];
    if (!Array.isArray(links) || !links.length) return { ok: false, confidence: 0, reason: 'no matches' };
    const ids = new Set(links.map(l => l.deezerId));
    if (ids.size !== links.length) return { ok: false, confidence: 0, reason: 'one Deezer artist matched twice' };
    const want = normalizeTitle(need.name);
    if (links.some(l => normalizeTitle(l.deezerName) !== want)) return { ok: false, confidence: 0, reason: 'different name' };
    // A Deezer artist already linked to some other catalogue artist is not moved here
    for (const l of links) {
      const other = ctx.catalog!.query('SELECT id FROM artists WHERE deezer_id = ? AND id <> ? LIMIT 1').get(l.deezerId, l.artistId);
      if (other) return { ok: false, confidence: 0, reason: `Deezer artist ${l.deezerId} is already linked elsewhere` };
    }
    return res.confidence >= 0.8 ? { ok: true, confidence: res.confidence } : { ok: false, confidence: res.confidence, reason: 'not sure enough' };
  },

  plan(_need, res, ctx) {
    const changes: Change[] = [];
    for (const l of res.data.links as any[]) {
      const a = ctx.catalog!.query('SELECT id, deezer_id, fan_count FROM artists WHERE id = ?').get(l.artistId) as any;
      if (!a) continue;
      if (!a.deezer_id) changes.push({ op: 'set', db: 'catalog', table: 'artists', id: a.id, field: 'deezer_id', from: a.deezer_id, to: l.deezerId });
      // Popularity comes with the link (only for an artist linked to this very Deezer artist)
      if (!a.fan_count && l.fans > 0 && (!a.deezer_id || a.deezer_id === l.deezerId)) {
        changes.push({ op: 'set', db: 'catalog', table: 'artists', id: a.id, field: 'fan_count', from: a.fan_count, to: l.fans });
      }
    }
    return changes;
  },
};
