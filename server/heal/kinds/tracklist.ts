/**
 * Releases shown with no tracks, or fewer than they have. Local first: the same release under another row
 * of the catalogue (another edition with the same artist and title) lends its track list. Then Deezer.
 * Only missing positions are added; nothing is removed or renamed.
 */
import { normalizeTitle } from '../../importers/catalogReconcile';
import { ALBUM_ROW } from '../../catalogWrite';
import type { Change, HealKind } from '../types';
import { catalogAlbum, deezerAlbumFor, rowCount, str } from './common';

export interface TracklistNeed {
  kind: 'tracklist';
  albumId: number;
}

const MAX_TRACKS = 300;

const trackCount = (cat: any, albumId: number) => rowCount(cat, 'SELECT COUNT(*) AS n FROM album_tracks WHERE album = ?', albumId);

export const tracklist: HealKind<TracklistNeed> = {
  id: 'tracklist',
  cooldownDays: { fixed: 30, none: 14 },

  normalize(raw, ctx) {
    if (!ctx.catalog) return null;
    const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const row = typeof o.albumId === 'number' ? { id: o.albumId } : catalogAlbum(ctx.catalog, { id: str(o.album, 80), artist: str(o.artist), title: str(o.title) });
    return row?.id ? { kind: 'tracklist', albumId: Number(row.id) } : null;
  },

  key: need => `album:${need.albumId}`,

  detect(need, ctx) {
    const cat = ctx.catalog;
    if (!cat) return false;
    const al = cat.query('SELECT track_count FROM albums WHERE id = ?').get(need.albumId) as any;
    if (!al) return false;
    const have = trackCount(cat, need.albumId);
    return have === 0 || (Number(al.track_count) > 0 && have < Number(al.track_count));
  },

  async resolve(need, ctx) {
    const cat = ctx.catalog!;
    const album = cat.query(`${ALBUM_ROW} WHERE al.id = ?`).get(need.albumId) as any;
    if (!album) return null;
    // Local: another row of the same release with a fuller track list
    const siblings = (
      album.artist
        ? cat.query(`${ALBUM_ROW} WHERE al.artist = ? AND al.id <> ?`).all(album.artist, album.id)
        : []
    ) as any[];
    const have = trackCount(cat, album.id);
    const twin = siblings
      .filter(s => normalizeTitle(s.title) === normalizeTitle(album.title))
      .map(s => ({ s, n: trackCount(cat, s.id) }))
      .filter(x => x.n > have)
      .sort((a, b) => b.n - a.n)[0];
    if (twin) {
      const rows = cat
        .query(
          `SELECT r.title, c.name AS artist, COALESCE(p.len, r.len) AS len, p.pos, r.isrc, COALESCE(p.deezer_id, r.deezer_id) AS deezer_id, r.mbid
             FROM album_tracks p JOIN recordings r ON r.id = p.recording JOIN credits c ON c.id = COALESCE(p.credit, r.credit)
            WHERE p.album = ? ORDER BY p.pos`
        )
        .all(twin.s.id) as any[];
      return {
        source: 'catalog',
        confidence: 0.85,
        data: { tracks: rows.map(r => ({ title: r.title, artist: r.artist, len: r.len || 0, trackNo: r.pos % 10000, isrc: r.isrc || '', deezerId: r.deezer_id || 0 })) },
      };
    }
    const dz = await deezerAlbumFor(ctx, album);
    if (!dz) return null;
    const list = ((dz.data?.tracks?.data || []) as any[]).map((t, i) => ({
      title: String(t.title || ''),
      artist: String(t.artist?.name || album.artist_name || ''),
      len: Number(t.duration || 0),
      trackNo: Number(t.track_position || i + 1),
      isrc: String(t.isrc || ''),
      deezerId: Number(t.id || 0),
    }));
    return { source: 'deezer', confidence: dz.confidence, data: { tracks: list, deezerAlbumId: dz.data.id, nbTracks: dz.data.nb_tracks || list.length } };
  },

  validate(need, res, ctx) {
    const tracks = (res.data?.tracks || []) as any[];
    if (tracks.length === 0) return { ok: false, confidence: 0, reason: 'no tracks' };
    if (tracks.length > MAX_TRACKS) return { ok: false, confidence: 0, reason: 'implausibly long track list' };
    if (tracks.some(t => !t.title)) return { ok: false, confidence: 0, reason: 'untitled tracks' };
    const have = trackCount(ctx.catalog!, need.albumId);
    if (tracks.length <= have) return { ok: false, confidence: res.confidence, reason: 'not fuller than what is there' };
    return res.confidence >= 0.8 ? { ok: true, confidence: res.confidence } : { ok: false, confidence: res.confidence, reason: 'not sure enough' };
  },

  plan(need, res, ctx) {
    const cat = ctx.catalog!;
    const album = cat.query(`${ALBUM_ROW} WHERE al.id = ?`).get(need.albumId) as any;
    const existing = new Set((cat.query('SELECT pos FROM album_tracks WHERE album = ?').all(need.albumId) as any[]).map(r => r.pos % 10000));
    const changes: Change[] = [];
    for (const t of res.data.tracks as any[]) {
      if (existing.has(t.trackNo)) continue;
      changes.push({
        op: 'add-track',
        db: 'catalog',
        albumId: need.albumId,
        input: { title: t.title, artistName: t.artist, track_no: t.trackNo, len: t.len || undefined, isrc: t.isrc || undefined, deezerId: t.deezerId || undefined },
      });
    }
    if (res.data.deezerAlbumId && !album.deezer_id)
      changes.push({ op: 'set', db: 'catalog', table: 'albums', id: need.albumId, field: 'deezer_id', from: album.deezer_id, to: res.data.deezerAlbumId });
    if (!album.track_count)
      changes.push({ op: 'set', db: 'catalog', table: 'albums', id: need.albumId, field: 'track_count', from: album.track_count, to: res.data.nbTracks || res.data.tracks.length });
    return changes;
  },
};
