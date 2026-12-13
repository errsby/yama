/**
 * Read side of the compact catalog (see catalogCompactSchema.ts). Response shapes match the original
 * wide-table readers, so routes and clients are unaffected by the storage layout.
 *
 * Every query here is bounded: full-text matches arrive in popularity order (row ids are assigned that way),
 * so a small LIMIT is enough and nothing ever sorts or counts a large result set.
 */
import { ftsTokens } from './ftsTokenChars';
import type { Database } from 'bun:sqlite';
import { computeManCode, normalizeCuratorKey, type CuratorEntityType } from '../src/services/curatorTypes';
import type { ArtistProfileData } from '../src/services/artistProfileShared';
import { RECORD_TYPES } from './catalogCompactSchema';
import { normalizeTitle } from './importers/catalogReconcile';
import { notMerged, resolveArtistId } from './artistMerges';

const CANDIDATES = 300;
const ALBUM_COLUMNS = `al.id, al.mbid, al.title, COALESCE(al.credit, ar.name, '') AS artist_name, al.artist, al.date, al.type,
  f.value AS format, l.value AS label, al.catalog_no, al.barcode, al.cover, al.track_count, al.deezer_id`;
const ALBUM_JOINS = `LEFT JOIN artists ar ON ar.id = al.artist LEFT JOIN terms f ON f.id = al.format LEFT JOIN terms l ON l.id = al.label`;
const FAKE = `LOWER(COALESCE(disambiguation, '')) LIKE '%fake release%'`;

type Blob = Uint8Array | null;

export function uuidFromBlob(blob: Blob): string {
  if (!blob) return '';
  const h = Buffer.from(blob).toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Which id clients get. 'deezer' (the app): a numeric Deezer id where there is one, because the app fetches
 * full Deezer details, previews included, for numeric ids. 'mbid' (the catalog search service): MBIDs first,
 * since they are unique and survive rebuilds. Either way a Deezer id lookup prefers the MusicBrainz row.
 */
let idStyle: 'deezer' | 'mbid' = 'deezer';
export function setPublicIdStyle(style: 'deezer' | 'mbid') {
  idStyle = style;
}

export function publicId(row: { id: number; mbid: Blob; deezer_id: number | null }): string | number {
  const mb = row.mbid ? `mb:${uuidFromBlob(row.mbid)}` : '';
  if (idStyle === 'deezer') return row.deezer_id || mb || `cat:${row.id}`;
  return mb || row.deezer_id || `cat:${row.id}`;
}

export function findByPublicId(db: Database, table: 'artists' | 'albums', raw: string): number | null {
  const pick = (where: string, value: any) =>
    (db.query(`SELECT id FROM ${table} WHERE ${where} ORDER BY id LIMIT 1`).get(value) as { id: number } | null)?.id ?? null;
  // A Deezer id can sit on several rows; the MusicBrainz-verified one is the real artist or release
  if (/^\d+$/.test(raw))
    return (
      (db.query(`SELECT id FROM ${table} WHERE deezer_id = ? ORDER BY mbid IS NULL, id LIMIT 1`).get(Number(raw)) as { id: number } | null)?.id ?? null
    );
  const uuid = raw.match(/^mb:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i)?.[1];
  if (uuid) return pick('mbid = ?', Buffer.from(uuid.replace(/-/g, ''), 'hex'));
  const man = raw.match(/^MAN-[AL]-([0-9A-F]{8})$/i)?.[1];
  if (man) return pick('man = ?', parseInt(man, 16));
  const rowId = raw.match(/^cat:(\d+)$/)?.[1];
  return rowId ? pick('id = ?', Number(rowId)) : null;
}

export function coverUrl(cover: Uint8Array | string | null, mbid: Blob, size = 250): string {
  if (typeof cover === 'string') return cover;
  if (cover) return `https://cdn-images.dzcdn.net/images/cover/${Buffer.from(cover).toString('hex')}/${size}x${size}-000000-80-0-0.jpg`;
  return mbid ? `/api/media/cover/${uuidFromBlob(mbid)}` : '';
}

const yearOf = (date: number | null) => Math.floor((date || 0) / 10000);
const jsonList = <T>(raw: string | null): T[] => (raw ? (JSON.parse(raw) as T[]) : []);
const manCode = (type: CuratorEntityType, artist: string, title: string) =>
  computeManCode(type, normalizeCuratorKey(type, type === 'artist' ? { name: artist } : { artist, title }));

/**
 * Splits exactly where the unicode61 tokenizer does (server/ftsTokenChars.ts): the index has no positions,
 * so a quoted term the tokenizer would split into two is a phrase query, and fails. A term of diacritics
 * only (which the tokenizer drops) would be an empty phrase that matches nothing, so it is left out.
 */
export function ftsTerms(query: string): string {
  const tokens = ftsTokens(query.normalize('NFC')).filter(t => t.replace(/\p{M}/gu, '') !== '');
  return tokens.map((t, i) => `"${t}"${i === tokens.length - 1 ? '*' : ''}`).join(' ');
}

/** Lower is better. Popularity (position) decides unless the text is a clearly better match. */
function textScore(position: number, query: string, title: string, artist: string): number {
  const t = normalizeTitle(title);
  const a = normalizeTitle(artist);
  if (t === query || `${a} ${t}` === query || `${t} ${a}` === query) return position - 1000;
  if (a === query) return position - 500;
  if (t.startsWith(query)) return position - 100;
  return position;
}

function rank<T>(rows: T[], query: string, text: (row: T) => [string, string]): T[] {
  return rows
    .map((row, i) => ({ row, score: textScore(i, query, ...text(row)) }))
    .sort((x, y) => x.score - y.score)
    .map(x => x.row);
}

/**
 * What the player needs on a track: `deezer-<id>` plays directly; otherwise the MusicBrainz id, and the player
 * resolves the track on Deezer by title and artist.
 */
const playerMbid = (deezerId: number | null, mbid: Blob) => (deezerId ? `deezer-${deezerId}` : uuidFromBlob(mbid));

const albumResult = (r: any, size?: number) => {
  const cover = coverUrl(r.cover, r.mbid, size);
  return {
    id: publicId(r),
    deezerId: r.deezer_id ?? undefined,
    mbid: uuidFromBlob(r.mbid) || undefined,
    title: r.title as string,
    artist: r.artist_name as string,
    year: yearOf(r.date),
    format: r.format || 'Album',
    record_type: RECORD_TYPES[r.type] || 'other',
    catalog_no: r.catalog_no || '—',
    barcode: r.barcode || '—',
    country: '',
    label: r.label || '',
    thumb: cover,
    cover_url: cover,
    track_count: r.track_count || 0,
    man_code: manCode('album', r.artist_name, r.title),
    source: 'local-catalog',
  };
};

// A recording without its own Deezer track falls back to the one on the release it is shown with
const RECORDING_SELECT = `SELECT r.id, r.mbid, r.title, r.len, r.isrc, c.name AS artist_name,
    COALESCE(r.deezer_id, (SELECT p.deezer_id FROM album_tracks p WHERE p.album = r.album AND p.recording = r.id AND p.deezer_id IS NOT NULL LIMIT 1)) AS deezer_id,
    al.id AS album_id, al.title AS album, al.date, al.cover, al.mbid AS album_mbid, al.deezer_id AS album_deezer_id
  FROM recordings r JOIN credits c ON c.id = r.credit LEFT JOIN albums al ON al.id = r.album`;

const trackResult = (r: any) => ({
  id: publicId(r),
  deezerId: r.deezer_id ?? undefined,
  mbid: playerMbid(r.deezer_id, r.mbid),
  albumId: r.album_id ? publicId({ id: r.album_id, mbid: r.album_mbid, deezer_id: r.album_deezer_id }) : undefined,
  title: r.title as string,
  artist: r.artist_name as string,
  album: r.album || '',
  duration: r.len || 0,
  cover: coverUrl(r.cover, r.album_mbid),
  preview: '',
  isrc: r.isrc || '',
  year: yearOf(r.date),
  man_code: manCode('track', r.artist_name, r.title),
  source: 'local-catalog',
});

/**
 * Words a pasted or typed title often carries that the catalog may not: trailing "(Album Version)", "[March]",
 * " - Radio Edit", "(feat. X)". Markers of a different recording (live, remix, acoustic…) stay.
 */
const SAME_RECORDING_EXTRA = /\b(live|acoustic|remix|instrumental|demo|karaoke|session|unplugged)\b/i;
export function relaxSearchQuery(rawQuery: string): string {
  let q = rawQuery.replace(/\s*[(\[]\s*(?:feat\.?|ft\.?|featuring|with)\s[^()[\]]*[)\]]/gi, ' ').trim();
  for (;;) {
    const suffix = q.match(/\s*(?:\(([^()]*)\)|\[([^[\]]*)\]|\s[-–]\s([^-–]*))$/);
    const text = suffix?.[1] ?? suffix?.[2] ?? suffix?.[3] ?? '';
    if (!suffix?.index || SAME_RECORDING_EXTRA.test(text)) break;
    q = q.slice(0, suffix.index).trim();
  }
  return q.replace(/\s+/g, ' ').trim();
}

export function searchCatalog(db: Database, rawQuery: string, limit = 12) {
  const found = searchCatalogExact(db, rawQuery, limit);
  if (found.artists.length || found.albums.length || found.tracks.length) return found;
  // Nothing at all: every word must match, so one extra word ("Album Version") hides the right result. Try once without them.
  const relaxed = relaxSearchQuery(rawQuery);
  return relaxed && relaxed !== rawQuery.trim() ? searchCatalogExact(db, relaxed, limit) : found;
}

/**
 * Rows that share a public id (a Deezer id stamped on two artists) open the same page: list that id once, as the
 * row the page shows, so the result looks like what it opens.
 */
function onePerPublicId(db: Database, rows: any[]): any[] {
  const groups = new Map<string, any[]>();
  for (const r of rows) {
    const id = String(publicId(r));
    const g = groups.get(id);
    if (g) g.push(r);
    else groups.set(id, [r]);
  }
  return [...groups.entries()].map(([id, g]) => {
    if (g.length === 1) return g[0];
    const opens = findByPublicId(db, 'artists', id);
    const target = opens ? resolveArtistId(db, opens) : null;
    return g.find(r => r.id === target) ?? g[0];
  });
}

function searchCatalogExact(db: Database, rawQuery: string, limit: number) {
  const started = performance.now();
  const terms = ftsTerms(rawQuery);
  // A name made only of punctuation ("!!!", "?") has no words to index: it can still match an artist by
  // exact name below, so only an empty query stops here
  if (!terms && !rawQuery.trim()) return { artists: [], albums: [], tracks: [], elapsedMs: 0 };
  const query = normalizeTitle(rawQuery);

  const artistRows = new Map<number, any>();
  const artistSelect = 'SELECT id, mbid, name, picture, disambiguation, origin, genres, album_count, deezer_id FROM artists';
  for (const r of db.query(`${artistSelect} WHERE LOWER(name) = LOWER(?) AND NOT (${FAKE})${notMerged(db)} ORDER BY COALESCE(fan_count, 0) DESC, COALESCE(album_count, 0) DESC, id LIMIT 8`).all(rawQuery.trim()) as any[]) {
    artistRows.set(r.id, r);
  }
  const artistHits = terms
    ? (db
        .query(`${artistSelect} WHERE id IN (SELECT rowid FROM fts_artists WHERE fts_artists MATCH ? ORDER BY rowid LIMIT ${CANDIDATES})${notMerged(db)} ORDER BY id`)
        .all(terms) as any[])
    : [];
  for (const r of rank(artistHits, query, a => [a.name, ''])) artistRows.set(r.id, r);

  const albumHits = terms
    ? (db
        .query(
          `SELECT ${ALBUM_COLUMNS} FROM albums al ${ALBUM_JOINS}
       WHERE al.id IN (SELECT rowid FROM fts_albums WHERE fts_albums MATCH ? ORDER BY rowid LIMIT ${CANDIDATES}) ORDER BY al.id`
        )
        .all(terms) as any[])
    : [];

  const isrc = rawQuery.replace(/[- ]/g, '').toUpperCase();
  const trackHits = (
    /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrc)
      ? db.query(`${RECORDING_SELECT} WHERE r.isrc = ? ORDER BY r.id LIMIT 50`).all(isrc)
      : terms
        ? db
            .query(
              `${RECORDING_SELECT} WHERE r.id IN (SELECT rowid FROM fts_recordings WHERE fts_recordings MATCH ? ORDER BY rowid LIMIT ${CANDIDATES}) ORDER BY r.id`
            )
            .all(terms)
        : []
  ) as any[];
  // Other recordings of the same song stay in the catalog; a result list shows the best-known one
  const seen = new Set<string>();
  const tracks = rank(trackHits, query, t => [t.title, t.artist_name]).filter(t => {
    const key = `${normalizeTitle(t.artist_name)}|${normalizeTitle(t.title)}`;
    return !seen.has(key) && Boolean(seen.add(key));
  });

  const firstCover = db.query('SELECT cover, mbid FROM albums WHERE artist = ? ORDER BY id LIMIT 1');
  const term = db.query('SELECT value FROM terms WHERE id = ?');
  return {
    artists: onePerPublicId(db, [...artistRows.values()]).slice(0, limit).map(r => {
      const fallback = r.picture ? null : (firstCover.get(r.id) as any);
      const picture = r.picture || (fallback ? coverUrl(fallback.cover, fallback.mbid) : '');
      return {
        id: publicId(r),
        deezerId: r.deezer_id ?? undefined,
        name: r.name,
        thumb: picture,
        picture,
        nb_album: r.album_count || 0,
        disambiguation: r.disambiguation || '',
        origin: r.origin || '',
        genres: r.genres ? jsonList<string>((term.get(r.genres) as any)?.value) : [],
        man_code: manCode('artist', r.name, ''),
        source: 'local-catalog',
      };
    }),
    albums: rank(albumHits, query, a => [a.title, a.artist_name])
      .slice(0, limit)
      .map(r => {
        const al = albumResult(r);
        return {
          ...al,
          originalYear: al.year,
          primaryFormat: al.format,
          sources: ['local-catalog'],
          versions: [{ ...al, badgeLabel: 'Local DB' }],
        };
      }),
    tracks: tracks.slice(0, limit).map(trackResult),
    elapsedMs: Math.round((performance.now() - started) * 10) / 10,
  };
}

function findArtist(db: Database, idOrName: string): any {
  const id = findByPublicId(db, 'artists', idOrName);
  // A merged artist's id still opens: it shows the artist it was merged into
  if (id) return db.query('SELECT * FROM artists WHERE id = ?').get(resolveArtistId(db, id));
  return db.query(`SELECT * FROM artists WHERE LOWER(name) = LOWER(?) AND NOT (${FAKE})${notMerged(db)} ORDER BY COALESCE(fan_count, 0) DESC, COALESCE(album_count, 0) DESC, id LIMIT 1`).get(idOrName);
}

export function readDiscoverArtist(db: Database, idOrName: string) {
  const clean = decodeURIComponent(String(idOrName || '')).trim();
  const artist = clean ? findArtist(db, clean) : null;
  if (!artist) return null;

  const albumRows = db
    .query(
      `SELECT ${ALBUM_COLUMNS} FROM albums al ${ALBUM_JOINS} WHERE al.artist = ?
       ORDER BY al.type IN (5, 6), CASE al.type WHEN 0 THEN 0 WHEN 2 THEN 1 WHEN 4 THEN 2 WHEN 3 THEN 3 ELSE 4 END, al.date DESC, al.title LIMIT 1000`
    )
    .all(artist.id) as any[];
  const standard = albumRows.filter(r => r.type !== 5 && r.type !== 6);
  const albums = (standard.length > 0 ? standard : albumRows).map(r => albumResult(r));

  const byCredit = db.query(`${RECORDING_SELECT} WHERE r.credit = ? ORDER BY r.id LIMIT 60`);
  const credits = db.query('SELECT id FROM credits WHERE artist = ? ORDER BY id LIMIT 20').all(artist.id) as Array<{ id: number }>;
  const seen = new Set<string>();
  const topTracks = credits
    .flatMap(c => byCredit.all(c.id) as any[])
    .sort((a, b) => a.id - b.id)
    .filter(t => !seen.has(normalizeTitle(t.title)) && Boolean(seen.add(normalizeTitle(t.title))))
    .map(trackResult);

  return {
    id: publicId(artist),
    deezerId: artist.deezer_id ?? undefined,
    name: artist.name as string,
    picture: artist.picture || albums.find(a => a.thumb)?.thumb || '',
    nb_album: albums.length || artist.album_count || 0,
    nb_fan: artist.fan_count || 0,
    topTracks,
    albums,
    man_code: manCode('artist', artist.name, ''),
    source: 'local-catalog',
  };
}

export function readAlbum(db: Database, idOrKey: string) {
  const id = findByPublicId(db, 'albums', decodeURIComponent(String(idOrKey || '')).trim());
  if (!id) return null;
  const row = db.query(`SELECT ${ALBUM_COLUMNS} FROM albums al ${ALBUM_JOINS} WHERE al.id = ?`).get(id) as any;
  const album = albumResult(row, 500);
  const trackRows = db
    .query(
      `SELECT r.id, r.mbid, COALESCE(p.deezer_id, r.deezer_id) AS deezer_id, r.isrc, p.pos, COALESCE(p.title, r.title) AS title,
              COALESCE(p.len, r.len) AS len, c.name AS artist_name
       FROM album_tracks p JOIN recordings r ON r.id = p.recording JOIN credits c ON c.id = COALESCE(p.credit, r.credit)
       WHERE p.album = ? ORDER BY p.pos`
    )
    .all(id) as any[];
  const multiDisc = trackRows.some(t => t.pos >= 20000);
  return {
    ...album,
    track_count: trackRows.length || album.track_count,
    tracks: trackRows.map(t => ({
      id: publicId(t),
      deezerId: t.deezer_id ?? undefined,
      mbid: playerMbid(t.deezer_id, t.mbid),
      track_no: multiDisc ? Math.floor(t.pos / 10000) * 100 + (t.pos % 10000) : t.pos % 10000,
      title: t.title,
      artist: t.artist_name,
      album: album.title,
      duration: t.len || 0,
      length: t.len || 0,
      isrc: t.isrc || '',
      year: album.year,
      cover_url: album.cover_url,
      man_code: manCode('track', t.artist_name, t.title),
    })),
  };
}

export function readArtistProfile(db: Database, name: string): ArtistProfileData | null {
  const r = name.trim() ? findArtist(db, name.trim()) : null;
  if (!r) return null;
  const cover = r.picture ? null : (db.query('SELECT cover, mbid FROM albums WHERE artist = ? ORDER BY id LIMIT 1').get(r.id) as any);
  const picture = r.picture || (cover ? coverUrl(cover.cover, cover.mbid, 500) : '') || undefined;
  const albumCount = Number((db.query('SELECT COUNT(*) AS c FROM albums WHERE artist = ?').get(r.id) as any).c);
  const term = (id: number | null) => (id ? ((db.query('SELECT value FROM terms WHERE id = ?').get(id) as any)?.value as string) : '');
  return {
    name: r.name,
    bio: r.bio || undefined,
    description: r.description || undefined,
    picture,
    backdropUrl: r.backdrop_url || picture,
    artistType: term(r.artist_type) || undefined,
    disambiguation: r.disambiguation || undefined,
    origin: r.origin || undefined,
    country: r.country || undefined,
    yearsActive: r.years_active || undefined,
    formed: r.formed || undefined,
    disbanded: r.disbanded || undefined,
    aliases: jsonList(r.aliases_json),
    genres: jsonList(term(r.genres)),
    styles: jsonList(r.styles_json),
    instruments: jsonList(r.instruments_json),
    labels: jsonList(r.labels_json),
    influences: jsonList(r.influences_json),
    members: jsonList(r.members_json),
    memberOf: jsonList(r.member_of_json),
    relatedArtists: jsonList(r.related_artists_json),
    fanCount: r.fan_count || undefined,
    albumCount: albumCount || undefined,
    deezerId: r.deezer_id ?? undefined,
    deezerUrl: r.deezer_id ? `https://www.deezer.com/artist/${r.deezer_id}` : undefined,
    discogsUrl: r.discogs_id ? `https://www.discogs.com/artist/${r.discogs_id}` : undefined,
    wikipediaUrl: r.wikipedia_url || undefined,
    rymUrl: r.rym_url || undefined,
    musicbrainzUrl: r.mbid ? `https://musicbrainz.org/artist/${uuidFromBlob(r.mbid)}` : undefined,
    socials: jsonList(r.socials_json),
  };
}
