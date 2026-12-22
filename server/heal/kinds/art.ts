/**
 * Artwork for artists and albums shown without a picture, or with one that failed to load. Found images
 * are kept in art_assets as image URLs (never downloaded) and filled into responses (fill.ts); library rows
 * stay as they are. A catalogue album's cover is also written into the catalogue when catalogue writes are on.
 */
import { realDeezerImage, normalizeTitle } from '../../importers/catalogReconcile';
import { coverUrl } from '../../catalogStore';
import { encodeCover } from '../../catalogWrite';
import type { Change, HealContext, HealKind, Resolution } from '../types';
import { setSpacingForTests } from '../limits';
import { catalogAlbum, catalogArtist, leadArtist, plainTitle, str } from './common';

export interface ArtNeed {
  kind: 'art';
  target: 'artist' | 'album';
  artist: string;
  album: string;
  /** The picture that failed to load in the browser, if any. Never fetched by the server. */
  broken: string;
  /** A catalogue album row this is the cover of (the self-healing cover endpoint). */
  catalogAlbumId?: number;
}

/** art_assets key, the same one the art healer always used, so stored artwork keeps matching. */
export function artKey(req: { target?: string; kind?: string; artist: string; album?: string }): string {
  const target = req.target || req.kind;
  const artist = normalizeTitle(leadArtist(req.artist || ''));
  if (!artist) return '';
  if (target === 'artist') return `artist:${artist}`;
  const album = plainTitle(req.album || '');
  return album ? `album:${artist}|${album}` : '';
}

/**
 * heal_values key for "this picture stopped loading: show that one instead". Keyed by the item and the
 * dead address, so responses can swap a stored cover that broke (fill.ts) for every viewer, not only for
 * the browser that saw it fail.
 */
export const brokenFixKey = (req: { target?: string; kind?: string; artist: string; album?: string }, broken: string): string => {
  const k = artKey(req);
  return k && broken ? `artfix:${k}|${broken}` : '';
};



type Finder = (req: { kind: 'artist' | 'album'; artist: string; album?: string }) => Promise<{ url: string; source: string } | null>;
let testFinder: Finder | null = null;
/** Tests swap the online lookup for their own. */
export function setArtFinderForTests(f: Finder | null): void {
  testFinder = f;
  setSpacingForTests(!f);
}

const isImage = (u: string) => /^https?:\/\//.test(u) && !/\/images\/(?:cover|artist)\/\//.test(u);

/** A broken picture whose swap still has to be recorded (only real image addresses get one). */
const swapMissing = (ctx: HealContext, need: ArtNeed) =>
  Boolean(need.broken) && isImage(need.broken) && !ctx.app.query('SELECT 1 FROM heal_values WHERE key = ?').get(brokenFixKey(need, need.broken));

async function findOnline(need: ArtNeed, ctx: HealContext): Promise<{ url: string; source: string; confidence: number } | null> {
  if (testFinder) {
    const f = await testFinder({ kind: need.target, artist: need.artist, album: need.album });
    return f ? { ...f, confidence: 0.9 } : null;
  }
  const artist = leadArtist(need.artist);
  const want = normalizeTitle(artist);
  if (need.target === 'artist') {
    const found = await ctx.online.deezer(`/search/artist?q=${encodeURIComponent(artist)}&limit=10`);
    for (const hit of (found?.data || []) as any[]) {
      if (normalizeTitle(hit?.name || '') !== want) continue;
      const url = realDeezerImage(hit?.picture_xl || hit?.picture_big);
      if (url) return { url, source: 'deezer', confidence: 0.9 };
    }
    return null;
  }
  const wantAlbum = plainTitle(need.album);
  const found = await ctx.online.deezer(`/search/album?q=${encodeURIComponent(`${artist} ${need.album}`.replace(/[‘’]/g, "'"))}&limit=10`);
  for (const hit of (found?.data || []) as any[]) {
    if (normalizeTitle(hit?.artist?.name || '') !== want) continue;
    const title = plainTitle(hit?.title || '');
    if (!title) continue;
    const exact = title === wantAlbum;
    if (!(exact || title.startsWith(`${wantAlbum} `) || wantAlbum.startsWith(`${title} `))) continue;
    const url = realDeezerImage(hit?.cover_xl || hit?.cover_big);
    if (url) return { url, source: 'deezer', confidence: exact ? 0.9 : 0.8 };
  }
  return null;
}

export const art: HealKind<ArtNeed> = {
  id: 'art',
  cooldownDays: { fixed: 14, none: 30 },
  maxTries: 5,

  normalize(raw) {
    const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    // The art healer's old shape: { kind: 'artist' | 'album', artist, album }
    const target = o.target === 'artist' || o.target === 'album' ? o.target : o.kind === 'artist' || o.kind === 'album' ? o.kind : null;
    const artist = str(o.artist, 200);
    const album = str(o.album, 300);
    if (!target || !artist || (target === 'album' && !album)) return null;
    const out: ArtNeed = { kind: 'art', target, artist, album, broken: str(o.broken, 1000) };
    if (typeof o.catalogAlbumId === 'number') out.catalogAlbumId = o.catalogAlbumId;
    return out;
  },

  key: need => artKey(need),

  answer(need, ctx) {
    const row = ctx.app.query("SELECT url FROM art_assets WHERE key = ? AND status = 'found'").get(artKey(need)) as { url: string } | null;
    // Found, unless the page says that picture stopped loading. A broken picture nobody has replaced yet
    // goes through a job (a quick one: the found art is used), so the swap is recorded for everyone.
    if (row?.url && row.url !== need.broken && !swapMissing(ctx, need)) return { status: 'fixed', value: row.url };
    return null;
  },

  async resolve(need, ctx) {
    // Art already found for this item (a broken picture elsewhere is being replaced)
    const stored = ctx.app.query("SELECT url FROM art_assets WHERE key = ? AND status = 'found'").get(artKey(need)) as { url: string } | null;
    if (stored?.url && isImage(stored.url) && stored.url !== need.broken) return { source: 'stored', confidence: 0.9, data: { url: stored.url } };
    // Local first: the shared catalogue may already hold this picture
    const cat = ctx.catalog;
    if (cat) {
      if (need.target === 'artist') {
        const a = catalogArtist(cat, { name: leadArtist(need.artist) });
        if (a?.picture && isImage(a.picture) && a.picture !== need.broken && normalizeTitle(a.name) === normalizeTitle(leadArtist(need.artist)))
          return { source: 'catalog', confidence: 0.9, data: { url: a.picture } };
      } else {
        const al = need.catalogAlbumId ? cat.query('SELECT al.*, COALESCE(al.credit, ar.name, \'\') AS artist_name FROM albums al LEFT JOIN artists ar ON ar.id = al.artist WHERE al.id = ?').get(need.catalogAlbumId) as any : catalogAlbum(cat, { artist: leadArtist(need.artist), title: need.album });
        const url = al && al.cover !== null && al.cover !== '' ? coverUrl(al.cover, al.mbid, 500) : '';
        if (url && isImage(url) && url !== need.broken) return { source: 'catalog', confidence: 0.85, data: { url } };
      }
    }
    const online = await findOnline(need, ctx);
    return online ? { source: online.source, confidence: online.confidence, data: { url: online.url } } : null;
  },

  validate(need, res) {
    const url = String(res.data?.url || '');
    if (!isImage(url)) return { ok: false, confidence: 0, reason: 'not an image URL' };
    if (url === need.broken) return { ok: false, confidence: 0, reason: 'the picture that failed' };
    return res.confidence >= 0.75 ? { ok: true, confidence: res.confidence } : { ok: false, confidence: res.confidence, reason: 'not sure enough' };
  },

  plan(need, res: Resolution, ctx: HealContext) {
    const url = String(res.data.url);
    const changes: Change[] = [{ op: 'art', db: 'app', key: artKey(need), kind: need.target, artist: need.artist, album: need.album, url, source: res.source }];
    // The picture that failed is swapped for this one in every response that still carries it
    const fixKey = need.broken && isImage(need.broken) ? brokenFixKey(need, need.broken) : '';
    if (fixKey) changes.push({ op: 'value', db: 'app', key: fixKey, kind: 'art', value: url, source: res.source, confidence: res.confidence });
    // A catalogue album with no cover of its own gets this one too (it is a Deezer image hash or a URL)
    if (need.target === 'album' && ctx.catalog && res.source !== 'catalog') {
      const al = need.catalogAlbumId
        ? (ctx.catalog.query('SELECT id, cover, mbid FROM albums WHERE id = ?').get(need.catalogAlbumId) as any)
        : catalogAlbum(ctx.catalog, { artist: leadArtist(need.artist), title: need.album });
      if (al && (al.cover === null || al.cover === '')) {
        const encoded = encodeCover(url, Boolean(al.mbid));
        if (encoded !== null && encoded !== '') changes.push({ op: 'set', db: 'catalog', table: 'albums', id: al.id, field: 'cover', from: al.cover, to: encoded });
      }
    }
    return changes;
  },

  // A broken picture is looked at again when it is the fix itself, or when its swap was never recorded
  isStale: (need, value, ctx) => Boolean(need.broken) && (value === need.broken || (ctx ? swapMissing(ctx, need) : false)),

  valueOf: (_need, res) => String(res.data.url),
};
