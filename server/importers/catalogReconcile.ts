/**
 * Reconciles one World Sync (MusicBrainz) artist against Deezer/Wikipedia.
 *
 * MusicBrainz is the source of truth: a non-blank MB value is never overwritten. Deezer only fills blanks
 * on the existing mb:* rows and adds releases/tracks MusicBrainz does not have, linked to the MB artist.
 * Nearly 1 in 5 notable artists shares a name with another, so a Deezer artist is only trusted once its
 * discography agrees with the MB one. Artwork is the exception to MB-first: World Sync cover URLs are
 * unverified guesses (about a third do not exist), so a real Deezer cover replaces them.
 */
import type { Database } from 'bun:sqlite';
import { RECORD_TYPES } from '../catalogCompactSchema';
import { uuidFromBlob } from '../catalogStore';
import {
  ALBUM_ROW,
  albumTracks,
  encodeCover,
  encodeDate,
  fillBlanks,
  recordingsByTitle,
  setAlbumArtist,
  setReleaseDeezerId,
  termId,
  termValue,
  upsertAlbum,
  upsertTrack,
} from '../catalogWrite';
import type { ArtistProfileData } from '../../src/services/artistProfileShared';

export interface DeezerAlbumLike {
  id: number;
  title: string;
  year?: number;
  format?: string;
  thumb?: string;
  track_count?: number;
}

export interface DeezerTrackLike {
  id?: number;
  title: string;
  artist?: string;
  artistId?: number;
  album?: string;
  albumId?: number;
  track_no?: number;
  duration?: number;
  length?: number;
  isrc?: string;
  cover?: string;
  cover_url?: string;
}

export interface DeezerArtistLike {
  id: number;
  name: string;
  picture?: string;
  nb_fan?: number;
  albums: DeezerAlbumLike[];
  topTracks: DeezerTrackLike[];
}

export interface DeezerAlbumDetailsLike {
  release_date?: string;
  label?: string;
  barcode?: string;
  genres?: string[];
  cover_url?: string;
  track_count?: number;
  tracks?: DeezerTrackLike[];
}

/** Fetchers must throw on transient failures (rate limits) so the artist is retried, not marked done. */
export interface ReconcileSources {
  searchDeezerArtists(name: string): Promise<Array<{ id: number; name: string }>>;
  fetchDeezerArtist(id: number): Promise<DeezerArtistLike>;
  fetchDeezerAlbum(id: number): Promise<DeezerAlbumDetailsLike | null>;
  /** Wikipedia/Wikidata profile only; Deezer identity is resolved here instead. */
  fetchProfile(artist: ReconcileArtist): Promise<ArtistProfileData | null>;
}

export interface ReconcileResult {
  deezerMatched: boolean;
  rowsFilled: number;
  albumsAdded: number;
  tracksAdded: number;
}

const VARIOUS_ARTISTS_MBID = '89ad4ac3-39f7-470e-963a-56509c546377';
const NOT_SAME_RECORDING = /\b(live|acoustic|remix|instrumental|demo|karaoke|session|unplugged)\b/i;
const EDITION = /\b(deluxe|edition|remaster|remastered|anniversary|expanded|bonus|reissue|explicit)\b/i;

export function normalizeTitle(raw: string): string {
  const lower = raw.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const cleaned = lower
    .replace(/&/g, ' and ')
    .replace(/['’‘`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return cleaned || lower.trim(); // titles such as "( )" or "+" are all punctuation
}

/** Drops edition suffixes ("(Deluxe Edition)", " - Remastered 2011") but keeps live/acoustic/remix markers. */
export function baseTitle(raw: string): string {
  let title = raw.trim();
  for (;;) {
    const suffix = title.match(/\s*(?:\(([^()]*)\)|\[([^[\]]*)\]|\s[-–]\s([^-–]*))$/);
    const text = suffix?.[1] ?? suffix?.[2] ?? suffix?.[3] ?? '';
    if (!suffix?.index || !EDITION.test(text) || NOT_SAME_RECORDING.test(text)) break;
    title = title.slice(0, suffix.index).trim();
  }
  return normalizeTitle(title.replace(/(\S)\s+(?:-\s+)?(?:EP|Single)$/i, '$1'));
}

const TYPE_MATCHES: Record<string, string[]> = {
  single: ['single', 'ep'],
  ep: ['ep', 'single', 'album'],
  album: ['album', 'compilation', 'live', 'ep', 'other'],
  compilation: ['compilation', 'album', 'live', 'other'],
};

function deezerRecordType(format?: string): string {
  const f = (format || '').toLowerCase();
  if (f.startsWith('compil')) return 'compilation';
  return f === 'single' || f === 'ep' ? f : 'album';
}

export interface AlbumMatch {
  row: any;
  exactTitle: boolean;
}

/** Returns the MB release group for a Deezer album, 'ambiguous' if several fit equally, or null if MB lacks it. */
export function matchAlbum(mbAlbums: any[], dz: DeezerAlbumLike): AlbumMatch | 'ambiguous' | null {
  const type = deezerRecordType(dz.format);
  const allowed = TYPE_MATCHES[type] || [];
  const compatible = mbAlbums.filter(a => allowed.includes(a.record_type || 'album'));
  const norm = normalizeTitle(dz.title);
  let hits = compatible.filter(a => normalizeTitle(a.title) === norm);
  const exactTitle = hits.length > 0;
  if (!exactTitle) {
    const base = baseTitle(dz.title);
    hits = compatible.filter(a => baseTitle(a.title) === base);
  }
  if (hits.length === 0) return null;
  const sameType = hits.filter(a => a.record_type === type);
  if (sameType.length > 0) hits = sameType;
  if (hits.length > 1) {
    const close = hits.filter(a => dz.year && a.year && Math.abs(a.year - dz.year) <= 1);
    if (close.length !== 1) return 'ambiguous';
    hits = close;
  }
  return { row: hits[0], exactTitle };
}

/** Is this Deezer artist really the MB artist, rather than a namesake? */
export function isSameArtist(mbAlbums: any[], homonyms: number, dz: DeezerArtistLike): boolean {
  if (mbAlbums.length === 0) return homonyms === 1;
  const mbTitles = new Set(mbAlbums.map(a => baseTitle(a.title)));
  const shared = new Set(dz.albums.map(a => baseTitle(a.title)).filter(t => mbTitles.has(t))).size;
  if (homonyms === 1) return shared >= 1;
  // With namesakes around, one shared title ("Home", "Live") can be a coincidence
  return shared >= Math.min(2, mbTitles.size);
}

/** Deezer serves a grey placeholder (empty image hash) when it has no artwork. */
export function realDeezerImage(url: string | undefined): string {
  return url && !/\/images\/(?:cover|artist)\/\//.test(url) ? url : '';
}

const jsonOrBlank = (list?: unknown[]) => (list?.length ? JSON.stringify(list) : '');
const trackLength = (t: DeezerTrackLike) => Number(t.duration ?? t.length ?? 0);

/** The artist as the profile fetcher and Deezer resolver expect it (text ids, JSON lists). */
export interface ReconcileArtist {
  id: number;
  name: string;
  mbid: string;
  deezer_id: number | null;
  discogs_id: number | null;
  wikipedia_url: string;
  wikidata_id: string;
  bio: string;
  genres_json: string;
}

async function resolveDeezerArtist(
  artist: ReconcileArtist,
  mbAlbums: any[],
  homonyms: number,
  legacyDeezerId: number | null,
  sources: ReconcileSources
): Promise<DeezerArtistLike | null> {
  if (artist.deezer_id) return sources.fetchDeezerArtist(Number(artist.deezer_id));
  const name = normalizeTitle(artist.name);
  const tried = new Set<number>();
  const tryId = async (id: number) => {
    if (tried.has(id)) return null;
    tried.add(id);
    const dz = await sources.fetchDeezerArtist(id);
    return normalizeTitle(dz.name) === name && isSameArtist(mbAlbums, homonyms, dz) ? dz : null;
  };
  if (legacyDeezerId) {
    const dz = await tryId(legacyDeezerId);
    if (dz) return dz;
  }
  const exact = (await sources.searchDeezerArtists(artist.name)).filter(a => normalizeTitle(a.name) === name);
  for (const candidate of exact.slice(0, 2)) {
    const dz = await tryId(candidate.id);
    if (dz) return dz;
  }
  return null;
}

/** artists.enriched: 1 = reconciled with a Deezer match, 2 = reconciled without one. */
export const ENRICHED_MATCHED = 1;
export const ENRICHED_UNMATCHED = 2;

export async function reconcileArtist(
  db: Database,
  artistId: number,
  sources: ReconcileSources,
  options: { albumDetailsLimit: number; shouldStop?: () => boolean }
): Promise<ReconcileResult> {
  const result: ReconcileResult = { deezerMatched: false, rowsFilled: 0, albumsAdded: 0, tracksAdded: 0 };
  const row = db.query('SELECT * FROM artists WHERE id = ?').get(artistId) as any;
  if (!row) return result;
  const artist: ReconcileArtist = {
    id: row.id,
    name: row.name,
    mbid: uuidFromBlob(row.mbid),
    deezer_id: row.deezer_id ?? null,
    discogs_id: row.discogs_id ?? null,
    wikipedia_url: row.wikipedia_url || '',
    wikidata_id: row.wikidata_id || '',
    bio: row.bio || '',
    genres_json: termValue(db, row.genres) || '[]',
  };

  const markDone = () =>
    db.query('UPDATE artists SET enriched = ? WHERE id = ?').run(result.deezerMatched ? ENRICHED_MATCHED : ENRICHED_UNMATCHED, artistId);

  if (artist.mbid === VARIOUS_ARTISTS_MBID || /^\[.*\]$/.test(artist.name)) {
    markDone();
    return result;
  }

  const albumShape = (a: any) => ({
    ...a,
    year: Math.floor((a.date || 0) / 10000),
    record_type: RECORD_TYPES[a.type] || 'other',
    label_text: termValue(db, a.label),
  });
  const mbAlbums = (db.query(`${ALBUM_ROW} WHERE al.artist = ? AND al.mbid IS NOT NULL`).all(artistId) as any[]).map(albumShape);
  const namesakes = db.query('SELECT id, mbid, deezer_id FROM artists WHERE LOWER(name) = LOWER(?)').all(artist.name) as any[];
  const homonyms = namesakes.filter(n => n.mbid).length;
  const legacyDeezerId = namesakes.find(n => !n.mbid && n.deezer_id)?.deezer_id ?? null;

  const [dz, profile] = await Promise.all([
    resolveDeezerArtist(artist, mbAlbums, homonyms, legacyDeezerId, sources),
    sources.fetchProfile(artist),
  ]);
  result.deezerMatched = Boolean(dz);

  // Exact titles first, so a plain edition claims the MB row before its deluxe/remastered variants
  const matches = (dz?.albums || [])
    .filter(al => al.title)
    .map(al => ({ ...al, thumb: realDeezerImage(al.thumb) }))
    .map(al => ({ al, match: matchAlbum(mbAlbums, al) }))
    .sort((a, b) => Number(isExact(b.match)) - Number(isExact(a.match)));

  // Deezer album id -> the catalog row that holds it
  const rowByDeezerId = new Map<number, { row: any; fromMb: boolean }>();
  const artistAlbumIds = new Set<number>(mbAlbums.map(a => a.id));

  /** A real Deezer cover replaces a missing or guessed one; never another real cover. */
  const useCover = (album: any, cover?: string) => {
    if (!cover) return;
    const current = album.cover;
    const guessed = current === null || current === '' || (typeof current === 'string' && current.includes('coverartarchive.org'));
    if (!guessed) return;
    const encoded = encodeCover(cover, Boolean(album.mbid));
    if (!encoded) return;
    db.query('UPDATE albums SET cover = ? WHERE id = ?').run(encoded, album.id);
    album.cover = encoded;
    result.rowsFilled++;
  };

  const saveGapAlbum = (al: DeezerAlbumLike): any => {
    const norm = normalizeTitle(al.title);
    const mine = (db.query(`${ALBUM_ROW} WHERE al.artist = ?`).all(artistId) as any[]).filter(
      a => a.deezer_id === al.id || (!a.mbid && normalizeTitle(a.title) === norm)
    );
    const values = {
      date: encodeDate(undefined, al.year),
      format: termId(db, al.format || null),
      cover: al.thumb ? encodeCover(al.thumb, false) : null,
      track_count: al.track_count || null,
      deezer_id: al.id,
    };
    const existing = mine[0];
    if (existing) {
      if (fillBlanks(db, 'albums', existing, values)) result.rowsFilled++;
      return albumShape(existing);
    }
    const res = upsertAlbum(db, {
      title: al.title,
      artistName: artist.name,
      artistId,
      year: al.year,
      format: al.format,
      record_type: deezerRecordType(al.format),
      cover_url: al.thumb,
      track_count: al.track_count,
      deezerId: al.id,
      onlyBlanks: true,
    });
    if (res.inserted) result.albumsAdded++;
    else if (res.row.artist !== artistId && !res.row.artist) {
      setAlbumArtist(db, res.row.id, artistId);
      res.row.artist = artistId;
    }
    return albumShape(res.row);
  };

  /**
   * Fills a recording. A different length means a different edit, so its Deezer id and ISRC are not copied.
   */
  const fillTrack = (rec: any, t: DeezerTrackLike, albumId?: number) => {
    const len = trackLength(t);
    const values: Record<string, unknown> = {
      deezer_id: t.id ?? null,
      len,
      isrc: t.isrc && t.isrc !== '—' ? t.isrc : null,
    };
    if (rec.len && len && Math.abs(rec.len - len) > 5) {
      delete values.deezer_id;
      delete values.isrc;
    }
    const own = 'rec_deezer_id' in rec ? rec.rec_deezer_id : rec.deezer_id;
    if (fillBlanks(db, 'recordings', { ...rec, deezer_id: own ?? null }, values)) result.rowsFilled++;
    // This release's own Deezer track, when it is not the recording's (another edit or upload)
    if (albumId && t.id && setReleaseDeezerId(db, albumId, rec.id, t.id)) result.rowsFilled++;
  };

  const closestLength = (rows: any[], t: DeezerTrackLike) =>
    [...rows].sort((a, b) => Math.abs((a.len || 0) - trackLength(t)) - Math.abs((b.len || 0) - trackLength(t)))[0];

  const findInAlbum = (rows: any[], t: DeezerTrackLike) => {
    const norm = normalizeTitle(t.title);
    const exact = rows.filter(r => normalizeTitle(r.title) === norm);
    if (exact.length > 0) return closestLength(exact, t);
    const base = baseTitle(t.title);
    return closestLength(rows.filter(r => baseTitle(r.title) === base), t);
  };

  const findAnywhere = (t: DeezerTrackLike) => {
    const rows = recordingsByTitle(db, t.title, artist.name, 200);
    const mine = rows.filter(r => r.artist_id === artistId || artistAlbumIds.has(r.album));
    return closestLength(mine.length > 0 ? mine : homonyms === 1 ? rows : [], t);
  };

  /** Adds the track to the release; an existing recording of the same length is linked rather than copied. */
  const addTrack = (t: DeezerTrackLike, album: any, trackNo: number) => {
    const res = upsertTrack(db, {
      title: t.title,
      artistName: t.artist || artist.name,
      albumId: album?.id ?? null,
      track_no: trackNo,
      isrc: t.isrc,
      deezerId: t.id,
      len: trackLength(t),
      onlyBlanks: true,
    });
    if (res.inserted) result.tracksAdded++;
  };

  const tracksOf = (albumId: number) => albumTracks(db, albumId);

  db.transaction(() => {
    const albumGenres = profile?.genres;
    const hasWikiIdentity = Boolean(artist.wikipedia_url || artist.wikidata_id);
    const wiki = hasWikiIdentity ? profile : null; // never attach a biography found by name alone
    const picture = realDeezerImage(dz?.picture) || wiki?.picture || '';
    if (
      fillBlanks(db, 'artists', row, {
        bio: wiki?.bio,
        description: wiki?.description,
        picture,
        backdrop_url: wiki?.backdropUrl || picture,
        genres: termId(db, jsonOrBlank(albumGenres) || null),
        labels_json: jsonOrBlank(wiki?.labels),
        influences_json: jsonOrBlank(wiki?.influences),
        instruments_json: jsonOrBlank(wiki?.instruments),
        socials_json: jsonOrBlank(wiki?.socials),
        wikipedia_url: wiki?.wikipediaUrl,
        fan_count: dz?.nb_fan,
        deezer_id: dz?.id,
      })
    ) {
      result.rowsFilled++;
    }

    for (const { al, match } of matches) {
      if (match === 'ambiguous') continue;
      // A deluxe/remastered edition has its own tracklist, so it stays a release of its own
      if (!match || !match.exactTitle) {
        const gap = saveGapAlbum(al);
        artistAlbumIds.add(gap.id);
        rowByDeezerId.set(al.id, { row: gap, fromMb: false });
        if (match) useCover(match.row, al.thumb);
        continue;
      }
      const { row: mbRow } = match;
      useCover(mbRow, al.thumb);
      if (fillBlanks(db, 'albums', mbRow, { deezer_id: al.id, date: encodeDate(undefined, al.year), track_count: al.track_count })) {
        result.rowsFilled++;
      }
      rowByDeezerId.set(al.id, { row: mbRow, fromMb: true });
    }

    for (const t of dz?.topTracks || []) {
      if (!t.title || (t.artistId && t.artistId !== dz?.id)) continue; // a guest spot belongs to the lead artist
      const album = t.albumId ? rowByDeezerId.get(t.albumId)?.row : undefined;
      const inAlbum = album ? findInAlbum(tracksOf(album.id), t) : undefined;
      const found = inAlbum || findAnywhere(t);
      if (found) fillTrack(found, t, inAlbum ? album.id : undefined);
      else addTrack(t, album, 0);
    }
  }).immediate();

  // Album details cost one request each: missing tracklists first, then missing labels
  const wanted = [...rowByDeezerId.entries()]
    .filter(([id, v]) => Number(v.row.deezer_id) === id)
    .map(([id, v]) => ({ id, ...v, missingTracks: tracksOf(v.row.id).length < (v.fromMb ? 1 : v.row.track_count || 1) }))
    .filter(v => v.missingTracks || !v.row.label)
    .sort((a, b) => Number(b.missingTracks) - Number(a.missingTracks))
    .slice(0, options.albumDetailsLimit);

  for (let i = 0; i < wanted.length; i += 4) {
    if (options.shouldStop?.()) return result; // not marked done: resumes on the next run
    const chunk = wanted.slice(i, i + 4);
    const details = await Promise.all(chunk.map(w => sources.fetchDeezerAlbum(w.id)));
    db.transaction(() => {
      chunk.forEach((w, j) => {
        const d = details[j];
        if (!d) return;
        const albumRow = db.query('SELECT * FROM albums WHERE id = ?').get(w.row.id) as any;
        if (!albumRow) return;
        if (
          fillBlanks(db, 'albums', albumRow, {
            label: termId(db, d.label || null),
            date: encodeDate(d.release_date, undefined),
            barcode: d.barcode,
            genres: termId(db, jsonOrBlank(d.genres) || null),
            track_count: d.track_count,
          })
        ) {
          result.rowsFilled++;
        }
        useCover(albumRow, realDeezerImage(d.cover_url));
        const existing = tracksOf(w.row.id);
        const mbHasTracklist = w.fromMb && existing.length > 0;
        (d.tracks || []).forEach((t, idx) => {
          if (!t.title) return;
          const found = findInAlbum(existing, t);
          if (found) fillTrack(found, t, w.row.id);
          else if (!mbHasTracklist) addTrack(t, w.row, t.track_no || idx + 1);
        });
      });
    }).immediate();
  }

  db.transaction(() => {
    const count = Number((db.query('SELECT COUNT(*) AS c FROM albums WHERE artist = ?').get(artistId) as any)?.c || 0);
    fillBlanks(db, 'artists', row, { album_count: count });
    markDone();
  }).immediate();
  return result;
}

function isExact(match: AlbumMatch | 'ambiguous' | null): boolean {
  return Boolean(match && match !== 'ambiguous' && match.exactTitle);
}
