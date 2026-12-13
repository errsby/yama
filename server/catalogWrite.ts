/**
 * Write side of the compact catalog (see catalogCompactSchema.ts).
 *
 * Every write finds the existing row first (MusicBrainz id, then a Deezer id the name agrees with, then the
 * name), so the same artist, release or recording is never stored twice. MusicBrainz is the source of truth:
 * on a row with an MBID, other sources only fill blanks. Rows without an MBID take the newest non-blank value.
 *
 * The full-text tables use external content, so they are kept in step here: an insert adds the row's text,
 * a text change removes the old text first.
 */
import type { Database } from 'bun:sqlite';
import { computeManCode, normalizeCuratorKey } from '../src/services/curatorTypes';
import { ALBUM_FTS_ARTIST, ALBUM_FTS_FROM, RECORD_TYPES, RECORDING_FTS_ARTIST, RECORDING_FTS_FROM } from './catalogCompactSchema';
import { normalizeTitle } from './importers/catalogReconcile';
import { ftsTerms } from './catalogStore';
import { ARTIST_MERGES_SQL, hasArtistMerges, noteArtistMergesTable, resolveArtistId } from './artistMerges';

type Row = Record<string, any>;

// ---------------------------------------------------------------- value encoding

export function mbidBlob(raw: string | null | undefined): Buffer | null {
  const hex = String(raw || '')
    .replace(/^mb:/, '')
    .replace(/-/g, '')
    .toLowerCase();
  return /^[0-9a-f]{32}$/.test(hex) ? Buffer.from(hex, 'hex') : null;
}

/** The number stored for a MAN code ("MAN-A-9F3C81A2" -> 0x9F3C81A2). */
export function manNumber(code: string): number | null {
  const hex = code.match(/^MAN-[ALT]-([0-9A-F]{8})$/i)?.[1];
  return hex ? parseInt(hex, 16) : null;
}

const DEEZER_COVER = /^https:\/\/cdn-images\.dzcdn\.net\/images\/cover\/([0-9a-f]{32})\//;
const CAA_GUESS = /coverartarchive\.org\/release-group\//;

/** A Deezer cover becomes its 16-byte hash; a guessed Cover Art Archive URL on an MB release is NULL (derived). */
export function encodeCover(url: string | null | undefined, hasMbid: boolean): Buffer | string | null {
  const u = String(url || '').trim();
  const hash = u.match(DEEZER_COVER)?.[1];
  if (hash) return Buffer.from(hash, 'hex');
  if (hasMbid && (!u || CAA_GUESS.test(u))) return null;
  return u;
}

/** yyyymmdd with zeros where unknown, from "2011-02-18", "2011" or a year number. */
export function encodeDate(releaseDate?: string | null, year?: number | null): number | null {
  const m = String(releaseDate || '').match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/);
  if (m) return Number(m[1]) * 10000 + Number(m[2] || 0) * 100 + Number(m[3] || 0);
  return year ? Number(year) * 10000 : null;
}

export function recordTypeNumber(type?: string | null): number {
  const i = RECORD_TYPES.indexOf(String(type || '').toLowerCase());
  return i >= 0 ? i : RECORD_TYPES.indexOf('other');
}

const isBlank = (v: unknown) =>
  v === null || v === undefined || v === '' || v === 0 || v === '[]' || v === '—' || (v instanceof Uint8Array && v.length === 0);
const listOrNull = (v: unknown) => (Array.isArray(v) && v.length > 0 ? JSON.stringify(v) : typeof v === 'string' && v && v !== '[]' ? v : null);
const textOrNull = (v: unknown) => {
  const s = typeof v === 'string' ? v.trim() : v == null ? '' : String(v);
  return s && s !== '—' ? s : null;
};
const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v !== 0 ? v : null);

export function termId(db: Database, value: string | null): number | null {
  if (!value) return null;
  const found = db.query('SELECT id FROM terms WHERE value = ?').get(value) as { id: number } | null;
  if (found) return found.id;
  return Number(db.query('INSERT INTO terms (value) VALUES (?)').run(value).lastInsertRowid);
}

export function termValue(db: Database, id: number | null): string {
  return id ? ((db.query('SELECT value FROM terms WHERE id = ?').get(id) as { value: string } | null)?.value ?? '') : '';
}

// ---------------------------------------------------------------- full-text sync

type FtsTable = 'artists' | 'albums' | 'recordings';

/** The text a row is indexed under, exactly as the source views give it (catalogCompactSchema.ts). */
function ftsText(db: Database, table: FtsTable, id: number): string[] | null {
  if (table === 'artists') {
    const r = db.query('SELECT name, COALESCE(aliases_json, \'\') AS aliases FROM artists WHERE id = ?').get(id) as Row | null;
    return r ? [r.name, r.aliases] : null;
  }
  if (table === 'albums') {
    const r = db.query(`SELECT al.title, ${ALBUM_FTS_ARTIST} AS artist FROM ${ALBUM_FTS_FROM} WHERE al.id = ?`).get(id) as Row | null;
    return r ? [r.title, r.artist] : null;
  }
  const r = db.query(`SELECT r.title, ${RECORDING_FTS_ARTIST} AS artist FROM ${RECORDING_FTS_FROM} WHERE r.id = ?`).get(id) as Row | null;
  return r ? [r.title, r.artist] : null;
}

const FTS: Record<FtsTable, { table: string; cols: string }> = {
  artists: { table: 'fts_artists', cols: 'name, aliases' },
  albums: { table: 'fts_albums', cols: 'title, artist' },
  recordings: { table: 'fts_recordings', cols: 'title, artist' },
};

type FtsTarget = { table: FtsTable; id: number };

/** A release's recordings that show it (through the track list, which is indexed by album). */
const recordingsShowing = (db: Database, albumIds: number[]): number[] =>
  albumIds.flatMap(a =>
    (db.query('SELECT DISTINCT r.id FROM album_tracks t JOIN recordings r ON r.id = t.recording WHERE t.album = ? AND r.album = ?').all(a, a) as Row[]).map(
      r => r.id as number
    )
  );

/**
 * Every row whose indexed text is built from this one: an artist's name is part of its albums' and recordings'
 * text, and a release's credit and artist are part of the text of the recordings that show it.
 */
export function ftsDependents(db: Database, table: FtsTable | 'credits', id: number): FtsTarget[] {
  if (table === 'artists') {
    const albums = (db.query('SELECT id FROM albums WHERE artist = ?').all(id) as Row[]).map(r => r.id as number);
    const viaCredits = (db.query('SELECT r.id FROM credits c JOIN recordings r ON r.credit = c.id WHERE c.artist = ?').all(id) as Row[]).map(r => r.id as number);
    const recs = [...new Set([...viaCredits, ...recordingsShowing(db, albums)])];
    return [...albums.map(a => ({ table: 'albums' as const, id: a })), ...recs.map(r => ({ table: 'recordings' as const, id: r }))];
  }
  if (table === 'albums') return recordingsShowing(db, [id]).map(r => ({ table: 'recordings' as const, id: r }));
  if (table === 'credits') return (db.query('SELECT id FROM recordings WHERE credit = ?').all(id) as Row[]).map(r => ({ table: 'recordings' as const, id: r.id as number }));
  return [];
}

/** Runs `change` and moves each target's full-text entry from its old text to its new one. */
function moveFts<T>(db: Database, targets: FtsTarget[], change: () => T, extra?: (result: T) => FtsTarget[]): T {
  const seen = new Set<string>();
  const list = targets.filter(t => !seen.has(`${t.table}:${t.id}`) && seen.add(`${t.table}:${t.id}`));
  const before = list.map(t => ftsText(db, t.table, t.id));
  const result = change();
  const after = [...list, ...(extra ? extra(result).filter(t => !seen.has(`${t.table}:${t.id}`)) : [])];
  after.forEach((t, i) => {
    const old = i < list.length ? before[i] : null;
    const now = ftsText(db, t.table, t.id);
    if (old && now && old[0] === now[0] && old[1] === now[1]) return;
    const { table: fts, cols } = FTS[t.table];
    if (old) db.query(`INSERT INTO ${fts}(${fts}, rowid, ${cols}) VALUES ('delete', ?, ?, ?)`).run(t.id, old[0]!, old[1]!);
    if (now) db.query(`INSERT INTO ${fts}(rowid, ${cols}) VALUES (?, ?, ?)`).run(t.id, now[0]!, now[1]!);
  });
  return result;
}

/** Runs `change` on one row (a new one when id is null), keeping its own and its dependents' search text in step. */
function withFts<T>(db: Database, table: FtsTable, id: number | null, change: () => T): T {
  const targets: FtsTarget[] = id ? [{ table, id }, ...ftsDependents(db, table, id)] : [];
  return moveFts(db, targets, change, result => {
    if (id) return [];
    const rowId = Number((result as any)?.lastInsertRowid ?? (result as any)?.id ?? 0);
    return rowId ? [{ table, id: rowId }] : [];
  });
}

/** Links an album to its artist (the reconciler's fix-up), keeping the search text in step. */
export function setAlbumArtist(db: Database, albumId: number, artistId: number) {
  withFts(db, 'albums', albumId, () => db.query('UPDATE albums SET artist = ? WHERE id = ?').run(artistId, albumId));
}

/** Writes the given columns: all of them on rows without an MBID, only blank ones on MusicBrainz rows. */
function applyColumns(db: Database, table: 'artists' | 'albums' | 'recordings', row: Row, incoming: Row, onlyBlanks: boolean): number {
  const cols = Object.keys(incoming).filter(c => {
    const v = incoming[c];
    if (isBlank(v)) return false;
    if (onlyBlanks) return isBlank(row[c]);
    return !sameValue(row[c], v);
  });
  if (cols.length === 0) return 0;
  const touchesText = cols.some(c => ['name', 'aliases_json', 'title', 'credit', 'artist', 'album'].includes(c));
  const run = () =>
    db.query(`UPDATE ${table} SET ${cols.map(c => `${c} = ?`).join(', ')} WHERE id = ?`).run(...(cols.map(c => incoming[c]) as any[]), row.id);
  if (touchesText) withFts(db, table, row.id, run);
  else run();
  for (const c of cols) row[c] = incoming[c];
  return cols.length;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof Uint8Array && b instanceof Uint8Array) return Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
  return a === b;
}

/** Only fills blanks, whatever the row's source. Used by the harvester, which must never overwrite. */
export function fillBlanks(db: Database, table: 'artists' | 'albums' | 'recordings', row: Row, incoming: Row): boolean {
  return applyColumns(db, table, row, incoming, true) > 0;
}

// ---------------------------------------------------------------- artists

export interface ArtistInput {
  name: string;
  mbid?: string;
  deezerId?: number;
  discogsId?: number;
  wikidataId?: string;
  artistType?: string;
  disambiguation?: string;
  origin?: string;
  country?: string;
  yearsActive?: string;
  formed?: string;
  disbanded?: string;
  bio?: string;
  description?: string;
  picture?: string;
  backdropUrl?: string;
  genres?: string[];
  styles?: string[];
  labels?: string[];
  aliases?: string[];
  instruments?: string[];
  influences?: string[];
  members?: unknown[];
  memberOf?: unknown[];
  relatedArtists?: string[];
  socials?: unknown[];
  albumCount?: number;
  fanCount?: number;
  rymUrl?: string;
  wikipediaUrl?: string;
}

export const artistKey = (name: string) => normalizeCuratorKey('artist', { name });

/** MBID, then a Deezer id whose row has the same name, then the name (MusicBrainz rows and better-known first). */
export function findArtist(db: Database, q: { name?: string; mbid?: string | null; deezerId?: number | null }): Row | null {
  const r = findArtistRow(db, q);
  // A merged artist's data goes to the artist it was merged into
  const to = r ? resolveArtistId(db, r.id) : null;
  return r && to !== r.id ? ((db.query('SELECT * FROM artists WHERE id = ?').get(to) as Row | null) ?? r) : r;
}

function findArtistRow(db: Database, q: { name?: string; mbid?: string | null; deezerId?: number | null }): Row | null {
  const blob = mbidBlob(q.mbid);
  if (blob) {
    const r = db.query('SELECT * FROM artists WHERE mbid = ?').get(blob) as Row | null;
    if (r) return r;
  }
  const name = (q.name || '').trim();
  const norm = name ? normalizeTitle(name) : '';
  if (q.deezerId) {
    const rows = db.query('SELECT * FROM artists WHERE deezer_id = ? ORDER BY mbid IS NULL, id LIMIT 20').all(q.deezerId) as Row[];
    const r = norm ? rows.find(x => normalizeTitle(x.name) === norm) : rows[0];
    if (r) return r;
  }
  if (!name) return null;
  const rows = db
    .query("SELECT * FROM artists WHERE LOWER(name) = LOWER(?) AND LOWER(COALESCE(disambiguation, '')) NOT LIKE '%fake release%' ORDER BY mbid IS NULL, COALESCE(fan_count, 0) DESC, id LIMIT 20")
    .all(name) as Row[];
  // With several MusicBrainz namesakes and nothing else to go on, the best-known one is the usual meaning
  return rows[0] ?? null;
}

function artistColumns(db: Database, a: ArtistInput): Row {
  return {
    artist_type: termId(db, textOrNull(a.artistType)),
    disambiguation: textOrNull(a.disambiguation),
    origin: textOrNull(a.origin),
    country: textOrNull(a.country),
    years_active: textOrNull(a.yearsActive),
    formed: textOrNull(a.formed),
    disbanded: textOrNull(a.disbanded),
    bio: textOrNull(a.bio),
    description: textOrNull(a.description),
    picture: textOrNull(a.picture),
    backdrop_url: textOrNull(a.backdropUrl),
    genres: termId(db, listOrNull(a.genres)),
    styles_json: listOrNull(a.styles),
    labels_json: listOrNull(a.labels),
    aliases_json: listOrNull(a.aliases),
    instruments_json: listOrNull(a.instruments),
    influences_json: listOrNull(a.influences),
    members_json: listOrNull(a.members),
    member_of_json: listOrNull(a.memberOf),
    related_artists_json: listOrNull(a.relatedArtists),
    socials_json: listOrNull(a.socials),
    album_count: numOrNull(a.albumCount),
    fan_count: numOrNull(a.fanCount),
    deezer_id: numOrNull(a.deezerId),
    discogs_id: numOrNull(a.discogsId),
    wikidata_id: textOrNull(a.wikidataId),
    rym_url: textOrNull(a.rymUrl),
    wikipedia_url: textOrNull(a.wikipediaUrl),
  };
}

export function upsertArtist(db: Database, input: ArtistInput): { row: Row; inserted: boolean } {
  const name = input.name.trim();
  if (!name) throw new Error('Artist name is required');
  const existing = findArtist(db, { name, mbid: input.mbid, deezerId: input.deezerId });
  const cols = artistColumns(db, input);
  if (existing) {
    const blob = mbidBlob(input.mbid);
    if (blob && !existing.mbid) cols.mbid = blob;
    applyColumns(db, 'artists', existing, cols, Boolean(existing.mbid));
    return { row: existing, inserted: false };
  }
  const all: Row = { ...cols, mbid: mbidBlob(input.mbid), man: manNumber(computeManCode('artist', artistKey(name))), name };
  const keys = Object.keys(all).filter(k => all[k] !== null && all[k] !== undefined);
  const res = withFts(db, 'artists', null, () =>
    db.query(`INSERT INTO artists (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...(keys.map(k => all[k]) as any[]))
  );
  const row = db.query('SELECT * FROM artists WHERE id = ?').get(Number(res.lastInsertRowid)) as Row;
  return { row, inserted: true };
}

// ---------------------------------------------------------------- albums

export interface AlbumInput {
  title: string;
  artistName?: string;
  artistId?: number | null;
  year?: number;
  release_date?: string;
  record_type?: string;
  format?: string;
  label?: string;
  catalog_no?: string;
  barcode?: string;
  genres?: string[];
  cover_url?: string;
  track_count?: number;
  mbid?: string;
  deezerId?: number;
  discogsId?: number;
  /** Never overwrite, whatever the row's source (the harvester). */
  onlyBlanks?: boolean;
}

export const ALBUM_ROW = `SELECT al.*, COALESCE(al.credit, ar.name, '') AS artist_name FROM albums al LEFT JOIN artists ar ON ar.id = al.artist`;

/** Candidates by title through the search index, then exact normalized title and artist. */
function albumsByTitle(db: Database, title: string, artistName: string): Row[] {
  const terms = ftsTerms(`${title} ${artistName}`);
  if (!terms) return [];
  const t = normalizeTitle(title);
  const a = normalizeTitle(artistName);
  const rows = db
    .query(`${ALBUM_ROW} WHERE al.id IN (SELECT rowid FROM fts_albums WHERE fts_albums MATCH ? ORDER BY rowid LIMIT 400) ORDER BY al.mbid IS NULL, al.id`)
    .all(terms.replace(/\*$/, '')) as Row[];
  return rows.filter(r => normalizeTitle(r.title) === t && (!a || normalizeTitle(r.artist_name) === a));
}

export function findAlbum(db: Database, q: { title?: string; artistName?: string; artistId?: number | null; mbid?: string | null; deezerId?: number | null }): Row | null {
  const blob = mbidBlob(q.mbid);
  if (blob) {
    const r = db.query(`${ALBUM_ROW} WHERE al.mbid = ?`).get(blob) as Row | null;
    if (r) return r;
  }
  const title = (q.title || '').trim();
  const t = title ? normalizeTitle(title) : '';
  if (q.deezerId) {
    const rows = db.query(`${ALBUM_ROW} WHERE al.deezer_id = ? ORDER BY al.mbid IS NULL, al.id LIMIT 20`).all(q.deezerId) as Row[];
    const r = t ? rows.find(x => normalizeTitle(x.title) === t) : rows[0];
    if (r) return r;
  }
  if (!title) return null;
  if (q.artistId) {
    const rows = db.query(`${ALBUM_ROW} WHERE al.artist = ? ORDER BY al.mbid IS NULL, al.id`).all(q.artistId) as Row[];
    const r = rows.find(x => normalizeTitle(x.title) === t);
    if (r) return r;
  }
  return albumsByTitle(db, title, q.artistName || '')[0] ?? null;
}

function albumColumns(db: Database, a: AlbumInput, hasMbid: boolean): Row {
  return {
    date: encodeDate(a.release_date, a.year),
    format: termId(db, textOrNull(a.format)),
    label: termId(db, textOrNull(a.label)),
    genres: termId(db, listOrNull(a.genres)),
    catalog_no: textOrNull(a.catalog_no),
    barcode: textOrNull(a.barcode),
    cover: a.cover_url ? encodeCover(a.cover_url, hasMbid) : null,
    track_count: numOrNull(a.track_count),
    deezer_id: numOrNull(a.deezerId),
    discogs_id: numOrNull(a.discogsId),
  };
}

export function upsertAlbum(db: Database, input: AlbumInput): { row: Row; inserted: boolean } {
  const title = input.title.trim();
  if (!title) throw new Error('Album title is required');
  const artistName = (input.artistName || '').trim();
  const artist = input.artistId ?? (artistName ? findArtist(db, { name: artistName })?.id ?? null : null);
  const existing = findAlbum(db, { title, artistName, artistId: artist, mbid: input.mbid, deezerId: input.deezerId });
  if (existing) {
    const cols = albumColumns(db, input, Boolean(existing.mbid));
    if (input.record_type && (existing.type == null || RECORD_TYPES[existing.type] === 'album')) cols.type = recordTypeNumber(input.record_type);
    const blob = mbidBlob(input.mbid);
    if (blob && !existing.mbid) cols.mbid = blob;
    if (artist && !existing.artist) cols.artist = artist;
    applyColumns(db, 'albums', existing, cols, Boolean(existing.mbid) || Boolean(input.onlyBlanks));
    return { row: existing, inserted: false };
  }
  const blob = mbidBlob(input.mbid);
  const artistRowName = artist ? (db.query('SELECT name FROM artists WHERE id = ?').get(artist) as Row | null)?.name : null;
  const all: Row = {
    ...albumColumns(db, input, Boolean(blob)),
    mbid: blob,
    man: manNumber(computeManCode('album', normalizeCuratorKey('album', { artist: artistName, title }))),
    artist,
    credit: artistName && artistName !== artistRowName ? artistName : null,
    title,
    type: recordTypeNumber(input.record_type || inferRecordType(input.format)),
  };
  if (all.cover === null && !blob) all.cover = '';
  const keys = Object.keys(all).filter(k => all[k] !== null && all[k] !== undefined);
  const res = withFts(db, 'albums', null, () =>
    db.query(`INSERT INTO albums (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...(keys.map(k => all[k]) as any[]))
  );
  const row = db.query(`${ALBUM_ROW} WHERE al.id = ?`).get(Number(res.lastInsertRowid)) as Row;
  return { row, inserted: true };
}

export function inferRecordType(format?: string): string {
  const f = (format || '').toLowerCase();
  if (f.includes('single')) return 'single';
  if (/\bep\b/.test(f)) return 'ep';
  if (f.includes('compil')) return 'compilation';
  if (f.includes('live')) return 'live';
  return 'album';
}

// ---------------------------------------------------------------- recordings and track lists

export function creditId(db: Database, name: string, artistId: number | null): number {
  const clean = name.trim() || 'Unknown Artist';
  const rows = db.query('SELECT id, artist FROM credits WHERE LOWER(name) = LOWER(?) ORDER BY id LIMIT 20').all(clean) as Row[];
  const hit = rows.find(r => r.artist === artistId) || (artistId ? null : rows[0]);
  if (hit) return hit.id;
  return Number(db.query('INSERT INTO credits (name, artist) VALUES (?, ?)').run(clean, artistId).lastInsertRowid);
}

export const RECORDING_ROW = `SELECT r.*, c.name AS artist_name, c.artist AS artist_id FROM recordings r JOIN credits c ON c.id = r.credit`;

/** Recordings by this artist with this title (exact after normalizing), MusicBrainz first. */
export function recordingsByTitle(db: Database, title: string, artistName: string, limit = 50): Row[] {
  const t = normalizeTitle(title);
  const a = normalizeTitle(artistName);
  if (artistName.trim()) {
    // Through the artist's credits (indexed), so a prolific artist's common titles are never cut off
    const variants = [...new Set([title, title.replace(/'/g, '’'), title.replace(/’/g, "'")].map(v => v.toLowerCase()))];
    const credits = db.query('SELECT id FROM credits WHERE LOWER(name) = LOWER(?) LIMIT 50').all(artistName.trim()) as Row[];
    const byCredit = db.query(`${RECORDING_ROW} WHERE r.credit = ? AND LOWER(r.title) IN (${variants.map(() => '?').join(', ')}) LIMIT 200`);
    const hits = credits.flatMap(c => byCredit.all(c.id, ...variants) as Row[]);
    if (hits.length > 0) return hits.sort((x, y) => Number(!x.mbid) - Number(!y.mbid) || x.id - y.id).slice(0, limit);
  }
  const terms = ftsTerms(`${title} ${artistName}`);
  if (!terms) return [];
  const rows = db
    .query(`${RECORDING_ROW} WHERE r.id IN (SELECT rowid FROM fts_recordings WHERE fts_recordings MATCH ? ORDER BY rowid LIMIT 600) ORDER BY r.mbid IS NULL, r.id`)
    .all(terms.replace(/\*$/, '')) as Row[];
  return rows.filter(r => normalizeTitle(r.title) === t && (!a || normalizeTitle(r.artist_name) === a)).slice(0, limit);
}

export interface TrackInput {
  title: string;
  artistName?: string;
  albumName?: string;
  albumId?: number | null;
  track_no?: number;
  year?: number;
  format?: string;
  isrc?: string;
  mbid?: string;
  deezerId?: number;
  len?: number;
  bpm?: number;
  key?: string;
  cover_url?: string;
  /** Never overwrite, whatever the row's source (the harvester). */
  onlyBlanks?: boolean;
}

/**
 * Track list rows of one release, with the recording's values where the release does not differ. deezer_id is the
 * Deezer track of this release (its own where it differs from the recording's); rec_deezer_id is the recording's.
 */
export function albumTracks(db: Database, albumId: number): Row[] {
  return db
    .query(
      `SELECT r.*, p.pos, COALESCE(p.title, r.title) AS title, COALESCE(p.len, r.len) AS len, c.name AS artist_name,
              COALESCE(p.deezer_id, r.deezer_id) AS deezer_id, r.deezer_id AS rec_deezer_id
       FROM album_tracks p JOIN recordings r ON r.id = p.recording JOIN credits c ON c.id = COALESCE(p.credit, r.credit)
       WHERE p.album = ? ORDER BY p.pos`
    )
    .all(albumId) as Row[];
}

/**
 * Keeps a release's own Deezer track id when it differs from its recording's (another edition or upload of the
 * same recording), so every track the player is shown can be played directly. Fills a blank only.
 */
export function setReleaseDeezerId(db: Database, albumId: number, recordingId: number, deezerId?: number | null): boolean {
  if (!deezerId) return false;
  const rec = db.query('SELECT deezer_id FROM recordings WHERE id = ?').get(recordingId) as Row | null;
  if (!rec || rec.deezer_id === deezerId) return false;
  return db.query('UPDATE album_tracks SET deezer_id = ? WHERE album = ? AND recording = ? AND deezer_id IS NULL').run(deezerId, albumId, recordingId).changes > 0;
}

/** Puts a recording on a release at a free position (the requested track number when it is free). */
export function linkTrack(db: Database, albumId: number, recordingId: number, trackNo?: number, deezerId?: number | null): boolean {
  const already = db.query('SELECT 1 FROM album_tracks WHERE album = ? AND recording = ?').get(albumId, recordingId);
  if (!already) {
    const wanted = trackNo && trackNo > 0 ? 10000 + trackNo : 0;
    const taken = wanted ? db.query('SELECT 1 FROM album_tracks WHERE album = ? AND pos = ?').get(albumId, wanted) : true;
    const pos = !taken
      ? wanted
      : Number((db.query('SELECT COALESCE(MAX(pos), 10000) + 1 AS p FROM album_tracks WHERE album = ?').get(albumId) as Row).p);
    db.query('INSERT INTO album_tracks (album, pos, recording) VALUES (?, ?, ?)').run(albumId, pos, recordingId);
  }
  setReleaseDeezerId(db, albumId, recordingId, deezerId);
  return !already;
}

/** Takes a recording off a release (the recording stays). album_tracks is not part of any search entry. */
export function unlinkTrack(db: Database, albumId: number, recordingId: number): boolean {
  return db.query('DELETE FROM album_tracks WHERE album = ? AND recording = ?').run(albumId, recordingId).changes > 0;
}

/**
 * Finds or adds a recording. A recording found by MBID, Deezer id or ISRC is reused; otherwise one by the same
 * artist and title of about the same length (5 s) is the same recording. When a release is known the recording
 * is placed on it.
 */
export function upsertTrack(db: Database, input: TrackInput): { row: Row; inserted: boolean } {
  const title = input.title.trim();
  if (!title) throw new Error('Track title is required');
  const artistName = (input.artistName || '').trim();
  const album =
    input.albumId != null
      ? (db.query(`${ALBUM_ROW} WHERE al.id = ?`).get(input.albumId) as Row | null)
      : input.albumName
        ? findAlbum(db, { title: input.albumName, artistName })
        : null;

  // Recording MBIDs have no index (it would cost about 1 GB), so the same artist and title are looked up first
  // and the MBID is compared among those.
  const blob = mbidBlob(input.mbid);
  const t = normalizeTitle(title);
  const sameMbid = (r: Row) => Boolean(blob && r.mbid && Buffer.compare(Buffer.from(r.mbid), blob) === 0);
  const compatible = (r: Row) => !blob || !r.mbid || sameMbid(r);
  const onAlbum = album ? albumTracks(db, album.id).filter(r => normalizeTitle(r.title) === t) : [];
  const sameSong = recordingsByTitle(db, title, artistName);
  let existing: Row | null = blob ? ([...onAlbum, ...sameSong].find(sameMbid) ?? null) : null;
  if (!existing && input.deezerId) {
    existing = (db.query(`${RECORDING_ROW} WHERE r.deezer_id = ? LIMIT 10`).all(input.deezerId) as Row[]).find(r => normalizeTitle(r.title) === t && compatible(r)) ?? null;
  }
  if (!existing && input.isrc && input.isrc !== '—') {
    existing = (db.query(`${RECORDING_ROW} WHERE r.isrc = ? LIMIT 20`).all(input.isrc) as Row[]).find(r => normalizeTitle(r.title) === t && compatible(r)) ?? null;
  }
  if (!existing) existing = onAlbum.find(compatible) ?? null;
  if (!existing) existing = sameSong.find(r => compatible(r) && (!input.len || !r.len || Math.abs(r.len - input.len) <= 5)) ?? null;

  const cols: Row = {
    len: numOrNull(input.len),
    isrc: textOrNull(input.isrc),
    deezer_id: numOrNull(input.deezerId),
    bpm: numOrNull(input.bpm),
    key: textOrNull(input.key),
  };
  if (existing) {
    if (blob && !existing.mbid) cols.mbid = blob;
    if (!existing.album && album) cols.album = album.id;
    // A recording keeps its Deezer track; another edition's id is kept on that release instead (linkTrack)
    const ownDeezer = 'rec_deezer_id' in existing ? existing.rec_deezer_id : existing.deezer_id;
    if (ownDeezer) delete cols.deezer_id;
    const target = { ...existing, deezer_id: ownDeezer ?? null };
    applyColumns(db, 'recordings', target, cols, Boolean(existing.mbid) || Boolean(input.onlyBlanks));
    if (album) linkTrack(db, album.id, existing.id, input.track_no, numOrNull(input.deezerId));
    return { row: existing, inserted: false };
  }

  const artistId = album?.artist && normalizeTitle(album.artist_name) === normalizeTitle(artistName) ? album.artist : findArtist(db, { name: artistName })?.id ?? null;
  const all: Row = { ...cols, mbid: blob, credit: creditId(db, artistName || album?.artist_name || '', artistId), title, album: album?.id ?? null };
  const keys = Object.keys(all).filter(k => all[k] !== null && all[k] !== undefined);
  const res = withFts(db, 'recordings', null, () =>
    db.query(`INSERT INTO recordings (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...(keys.map(k => all[k]) as any[]))
  );
  const id = Number(res.lastInsertRowid);
  if (album) linkTrack(db, album.id, id, input.track_no, numOrNull(input.deezerId));
  return { row: db.query(`${RECORDING_ROW} WHERE r.id = ?`).get(id) as Row, inserted: true };
}

/** Recomputes an artist's release count from the albums linked to it. */
export function refreshAlbumCount(db: Database, artistId: number) {
  const n = Number((db.query('SELECT COUNT(*) AS c FROM albums WHERE artist = ?').get(artistId) as Row).c);
  db.query('UPDATE artists SET album_count = ? WHERE id = ?').run(n || null, artistId);
}

// ---------------------------------------------------------------- curator database browser

type EditableTable = 'artists' | 'albums' | 'recordings' | 'credits';

/** Writes the values as given (blank clears), keeping the search index in step. */
export function setColumns(db: Database, table: EditableTable, id: number, patch: Row) {
  const cols = Object.keys(patch);
  if (cols.length === 0) return;
  const run = () => db.query(`UPDATE ${table} SET ${cols.map(c => `${c} = ?`).join(', ')} WHERE id = ?`).run(...(cols.map(c => patch[c]) as any[]), id);
  if (table === 'credits') {
    // A credit's name (and its artist's) is the artist text of its recordings
    moveFts(db, ftsDependents(db, 'credits', id), run);
    return;
  }
  withFts(db, table, id, run);
}

/** Deletes a row with its search entry and the links that point at it. */
export function deleteCatalogRow(db: Database, table: EditableTable, id: number) {
  db.transaction(() => {
    if (table === 'credits') {
      const used = db.query('SELECT 1 FROM recordings WHERE credit = ? LIMIT 1').get(id) || db.query('SELECT 1 FROM album_tracks WHERE credit = ? LIMIT 1').get(id);
      if (used) throw new Error('This credit is still used by recordings');
    }
    // The row's own entry goes, and rows whose text it was part of are re-indexed without it
    const targets: FtsTarget[] = [...(table === 'credits' ? [] : [{ table, id }]), ...ftsDependents(db, table, id)];
    moveFts(db, targets, () => {
      if (table === 'albums') {
        db.query('UPDATE recordings SET album = NULL WHERE album = ?').run(id);
        db.query('DELETE FROM album_tracks WHERE album = ?').run(id);
      } else if (table === 'recordings') {
        db.query('DELETE FROM album_tracks WHERE recording = ?').run(id);
      } else if (table === 'artists') {
        // Keep the albums' artist text before unlinking them
        const name = (db.query('SELECT name FROM artists WHERE id = ?').get(id) as Row | null)?.name ?? null;
        db.query('UPDATE albums SET credit = ? WHERE artist = ? AND credit IS NULL').run(name, id);
        db.query('UPDATE albums SET artist = NULL WHERE artist = ?').run(id);
        db.query('UPDATE credits SET artist = NULL WHERE artist = ?').run(id);
      }
      db.query(`DELETE FROM ${table} WHERE id = ?`).run(id);
    });
  })();
}

// ---------------------------------------------------------------- merging duplicate artists

/** Blank columns of the kept artist that the merged one can fill (never the MBID: it is the merged row's own). */
const MERGE_FILL = ['deezer_id', 'discogs_id', 'wikidata_id', 'picture', 'backdrop_url', 'bio', 'description', 'socials_json', 'country', 'origin', 'fan_count', 'rym_url', 'wikipedia_url'];

/** What a merge did, kept in heal_log so it can be taken back exactly. */
export interface ArtistMergeRecord {
  from: number;
  to: number;
  albums: number[];
  credits: number[];
  filled: Record<string, unknown>;
  albumCount: { before: number | null; after: number | null } | null;
}

/**
 * Merges artist `from` into `to`: its releases and credits point at `to` (search text kept in step), blanks on
 * `to` are filled from it, and `from` becomes a redirect in artist_merges. `from` itself stays. Run in a transaction.
 */
export function mergeArtist(db: Database, fromId: number, toId: number, by = ''): ArtistMergeRecord {
  if (fromId === toId) throw new Error('An artist cannot be merged into itself');
  const from = db.query('SELECT * FROM artists WHERE id = ?').get(fromId) as Row | null;
  const to = db.query('SELECT * FROM artists WHERE id = ?').get(toId) as Row | null;
  if (!from || !to) throw new Error('Both artists must exist');
  db.exec(ARTIST_MERGES_SQL);
  noteArtistMergesTable(db);
  if (db.query('SELECT 1 FROM artist_merges WHERE from_id = ?').get(toId)) throw new Error(`Artist ${toId} was itself merged away`);
  if (db.query('SELECT 1 FROM artist_merges WHERE from_id = ?').get(fromId)) throw new Error(`Artist ${fromId} is already merged`);
  const albums = (db.query('SELECT id FROM albums WHERE artist = ? ORDER BY id').all(fromId) as Row[]).map(r => r.id as number);
  const credits = (db.query('SELECT id FROM credits WHERE artist = ? ORDER BY id').all(fromId) as Row[]).map(r => r.id as number);
  for (const a of albums) setAlbumArtist(db, a, toId);
  for (const c of credits) setColumns(db, 'credits', c, { artist: toId });
  const filled: Row = {};
  for (const col of MERGE_FILL) {
    const blank = to[col] === null || to[col] === undefined || to[col] === '';
    const has = from[col] !== null && from[col] !== undefined && from[col] !== '';
    if (blank && has) filled[col] = from[col];
  }
  if (Object.keys(filled).length) setColumns(db, 'artists', toId, filled);
  let albumCount: ArtistMergeRecord['albumCount'] = null;
  if (albums.length) {
    const before = (to.album_count ?? null) as number | null;
    const after = (before || 0) + albums.length;
    db.query('UPDATE artists SET album_count = ? WHERE id = ?').run(after, toId);
    albumCount = { before, after };
  }
  db.query("INSERT INTO artist_merges (from_id, to_id, created_at, by) VALUES (?, ?, datetime('now'), ?)").run(fromId, toId, by);
  return { from: fromId, to: toId, albums, credits, filled, albumCount };
}

/** Takes a merge back: what still points at the kept artist goes back, filled blanks that were not changed since are cleared. */
export function unmergeArtist(db: Database, rec: ArtistMergeRecord): void {
  for (const a of rec.albums) {
    const cur = db.query('SELECT artist FROM albums WHERE id = ?').get(a) as Row | null;
    if (cur?.artist === rec.to) setAlbumArtist(db, a, rec.from);
  }
  for (const c of rec.credits) {
    const cur = db.query('SELECT artist FROM credits WHERE id = ?').get(c) as Row | null;
    if (cur?.artist === rec.to) setColumns(db, 'credits', c, { artist: rec.from });
  }
  const to = db.query('SELECT * FROM artists WHERE id = ?').get(rec.to) as Row | null;
  if (to) {
    const clear: Row = {};
    for (const [col, v] of Object.entries(rec.filled)) if (sameValue(to[col], v)) clear[col] = null;
    if (Object.keys(clear).length) setColumns(db, 'artists', rec.to, clear);
    if (rec.albumCount && to.album_count === rec.albumCount.after) db.query('UPDATE artists SET album_count = ? WHERE id = ?').run(rec.albumCount.before, rec.to);
  }
  if (hasArtistMerges(db)) db.query('DELETE FROM artist_merges WHERE from_id = ? AND to_id = ?').run(rec.from, rec.to);
}
