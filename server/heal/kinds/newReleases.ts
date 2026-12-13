/**
 * Missing releases, from the other side: what is new and charting on Deezer is taken into the catalogue
 * on a slow schedule (the background scan asks; the cooldown is the schedule: charts daily, new releases
 * every six hours), so a page about it has it before anyone notices it is missing. Releases are added
 * without their tracks; the tracklist kind fills those when a page shows one.
 *
 * A release goes to the catalogue artist it belongs to: the one with its Deezer artist id, else the only
 * catalogue artist by that name. With namesakes and no link, it is credited by name only (no artist row
 * is created or guessed).
 */
import { findAlbum, findArtist } from '../../catalogWrite';
import { normalizeTitle } from '../../importers/catalogReconcile';
import type { Change, HealKind } from '../types';
import { deezerType, localNamesakes } from './common';

export const FEEDS = {
  chart: { path: '/chart/0/albums?limit=100', everyDays: 1 },
  'new-releases': { path: '/editorial/0/releases?limit=100', everyDays: 0.25 },
} as const;
export type Feed = keyof typeof FEEDS;

export interface NewReleasesNeed {
  kind: 'new-releases';
  feed: Feed;
}

const MAX_NEW = 60;

export const newReleases: HealKind<NewReleasesNeed> = {
  id: 'new-releases',
  // The schedule: a feed is read again once its cooldown is over (per feed, in resolve's answer)
  cooldownDays: { fixed: 0.25, none: 0.25 },
  maxTries: 3,

  normalize(raw, ctx) {
    if (!ctx.catalog) return null;
    const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const feed = Object.keys(FEEDS).find(f => f === o.feed) as Feed | undefined;
    return feed ? { kind: 'new-releases', feed } : null;
  },

  key: need => `feed:${need.feed}`,

  async resolve(need, ctx) {
    const list = await ctx.online.deezer(FEEDS[need.feed].path);
    const albums = ((list?.data || []) as any[])
      .filter(a => a?.id && a.title && a.artist?.name)
      .map(a => ({
        deezerId: Number(a.id),
        title: String(a.title),
        artistName: String(a.artist.name),
        deezerArtistId: Number(a.artist.id) || null,
        record_type: deezerType(a.record_type),
        release_date: String(a.release_date || ''),
        cover_url: String(a.cover_xl || a.cover_big || ''),
      }));
    return albums.length ? { source: 'deezer', confidence: 0.9, data: { albums } } : null;
  },

  validate(_need, res) {
    const albums = res.data.albums as any[];
    if (!Array.isArray(albums) || albums.length === 0) return { ok: false, confidence: 0, reason: 'empty feed' };
    if (albums.length > 200) return { ok: false, confidence: 0, reason: 'implausibly long feed' };
    return { ok: true, confidence: res.confidence };
  },

  plan(_need, res, ctx) {
    const cat = ctx.catalog!;
    const changes: Change[] = [];
    for (const a of res.data.albums as any[]) {
      if (changes.length >= MAX_NEW) break;
      const byLink = a.deezerArtistId ? findArtist(cat, { deezerId: a.deezerArtistId, name: a.artistName }) : null;
      const linked = byLink && normalizeTitle(byLink.name) === normalizeTitle(a.artistName) ? byLink : null;
      const named = linked ? [] : localNamesakes(cat, a.artistName);
      const artist = linked || (named.length === 1 ? named[0] : null);
      if (findAlbum(cat, { title: a.title, artistName: a.artistName, artistId: artist?.id ?? null, deezerId: a.deezerId })) continue;
      changes.push({
        op: 'insert-album',
        db: 'catalog',
        input: {
          title: a.title,
          artistName: a.artistName,
          artistId: artist?.id ?? null,
          deezerId: a.deezerId,
          record_type: a.record_type,
          release_date: a.release_date,
          cover_url: a.cover_url,
        },
      });
    }
    return changes;
  },

  cooldownFor: need => ({ fixed: FEEDS[need.feed].everyDays, none: FEEDS[need.feed].everyDays }),

  scan: () => (Object.keys(FEEDS) as Feed[]).map(feed => ({ kind: 'new-releases', feed })),
};
