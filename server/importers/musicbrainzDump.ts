/**
 * MusicBrainz Streaming Open JSON Dump Importer -> data/catalog.db
 *
 * Supports local `.jsonl` / `.ndjson` / `.gz` / `.xz` / `.tar.xz` dumps as well as
 * fetching official CC0 dumps from data.metabrainz.org/pub/musicbrainz/data/json-dumps/LATEST.
 *
 * Uses bulk-mode ingestion (drops FTS5 triggers during batched WAL transactions,
 * then restores triggers and runs a single FTS5 'rebuild' at completion).
 */
import fs, { mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import {
  CATALOG_FTS_TRIGGERS_SQL,
  DROP_CATALOG_FTS_TRIGGERS_SQL,
} from '../catalogSchema.ts';
import { computeManCode, normalizeCuratorKey } from '../../src/services/curatorTypes.ts';

export type MbEntityDataset = 'artist' | 'release-group' | 'release' | 'recording';

export interface MbBulkDbAdapter {
  exec(sql: string): void;
  runBatch(sql: string, rows: any[][]): void;
}

export interface MbImportProgress {
  running: boolean;
  dataset: MbEntityDataset | null;
  source: string;
  phase: 'idle' | 'resolving' | 'downloading' | 'ingesting' | 'rebuilding_fts' | 'completed' | 'error';
  rowsProcessed: number;
  rowsInsertedOrUpdated: number;
  rowsSkipped: number;
  rowsPerSec: number;
  bytesProcessed: number;
  totalBytes: number;
  percent: number;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
}

export interface MbImportResult {
  dataset: MbEntityDataset;
  rowsProcessed: number;
  rowsWritten: number;
  rowsSkipped: number;
  durationMs: number;
  ftsRebuildMs: number;
}

export interface MappedMbArtist {
  id: string;
  man_code: string;
  name: string;
  sort_name: string;
  artist_type: string;
  disambiguation: string;
  origin: string;
  country: string;
  years_active: string;
  formed: string;
  disbanded: string;
  genres_json: string;
  aliases_json: string;
  members_json: string;
  member_of_json: string;
  socials_json: string;
  mbid: string;
  discogs_id: number | null;
  wikidata_id: string;
  rym_url: string;
  wikipedia_url: string;
  source: string;
}

export interface MappedMbReleaseGroup {
  id: string;
  man_code: string;
  artist_id: string;
  artist_name: string;
  title: string;
  year: number;
  release_date: string;
  record_type: string;
  genres_json: string;
  cover_url: string;
  mbid: string;
  source: string;
}

export interface MappedMbRecording {
  id: string;
  man_code: string;
  album_id: string;
  artist_name: string;
  album_name: string;
  title: string;
  year: number;
  isrc: string;
  mbid: string;
  len: number;
  source: string;
}

export interface MappedMbReleaseTrack {
  id: string;
  man_code: string;
  album_id: string;
  artist_name: string;
  album_name: string;
  title: string;
  track_no: number;
  year: number;
  format: string;
  catalog_no: string;
  barcode: string;
  isrc: string;
  mbid: string;
  len: number;
  source: string;
}

export interface MappedMbReleaseBundle {
  rgMbid: string;
  isOfficial: boolean;
  album: {
    id: string;
    man_code: string;
    artist_id: string;
    artist_name: string;
    title: string;
    year: number;
    release_date: string;
    record_type: string;
    format: string;
    label: string;
    catalog_no: string;
    barcode: string;
    genres_json: string;
    cover_url: string;
    track_count: number;
    mbid: string;
    source: string;
  };
  tracks: MappedMbReleaseTrack[];
}

const MB_JSON_DUMPS_BASES = [
  'https://data.metabrainz.org/pub/musicbrainz/data/json-dumps',
  'https://ftp.musicbrainz.org/pub/musicbrainz/data/json-dumps',
];

const liveProgress: MbImportProgress = {
  running: false,
  dataset: null,
  source: '',
  phase: 'idle',
  rowsProcessed: 0,
  rowsInsertedOrUpdated: 0,
  rowsSkipped: 0,
  rowsPerSec: 0,
  bytesProcessed: 0,
  totalBytes: 0,
  percent: 0,
  startedAt: null,
  finishedAt: null,
  error: null,
};

export function getMbImportProgress(): MbImportProgress {
  return { ...liveProgress };
}

let progressListener: ((progress: MbImportProgress) => void) | null = null;

export function onMbImportProgress(listener: (progress: MbImportProgress) => void) {
  progressListener = listener;
}

function updateProgress(patch: Partial<MbImportProgress>) {
  Object.assign(liveProgress, patch);
  if (liveProgress.startedAt && liveProgress.rowsProcessed > 0) {
    const secs = Math.max(0.001, (Date.now() - liveProgress.startedAt) / 1000);
    liveProgress.rowsPerSec = Math.round(liveProgress.rowsProcessed / secs);
  }
  progressListener?.(getMbImportProgress());
}

function formatArtistCredit(credits: unknown): { artistName: string; primaryMbid: string } {
  if (!Array.isArray(credits) || credits.length === 0) {
    return { artistName: '', primaryMbid: '' };
  }
  let artistName = '';
  let primaryMbid = '';
  for (const c of credits) {
    if (!c || typeof c !== 'object') continue;
    const partName = String((c as any).name || (c as any).artist?.name || '');
    const join = String((c as any).joinphrase || '');
    if (!primaryMbid && (c as any).artist?.id) {
      primaryMbid = String((c as any).artist.id);
    }
    artistName += partName + join;
  }
  return { artistName: artistName.trim(), primaryMbid };
}

function extractTags(raw: any): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const collect = (arr: unknown) => {
    if (!Array.isArray(arr)) return;
    const sorted = [...arr].sort((a, b) => Number(b?.count || 0) - Number(a?.count || 0));
    for (const item of sorted) {
      const name = String(item?.name || '').trim();
      if (!name) continue;
      const k = name.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        out.push(name);
      }
      if (out.length >= 12) break;
    }
  };
  collect(raw?.genres);
  if (out.length < 12) collect(raw?.tags);
  return out;
}

export function mapMbArtistRecord(raw: any): MappedMbArtist | null {
  if (!raw || typeof raw !== 'object') return null;
  const mbid = String(raw.id || '').trim();
  const name = String(raw.name || '').trim();
  if (!mbid || !name) return null;

  const canonicalKey = normalizeCuratorKey('artist', { name }) || name.toLowerCase();
  const manCode = computeManCode('artist', canonicalKey);

  const originParts = [raw['begin-area']?.name, raw.area?.name].filter(
    (v, i, arr): v is string => typeof v === 'string' && v.trim().length > 0 && arr.indexOf(v) === i
  );
  const formed = String(raw['life-span']?.begin || '').trim();
  const disbanded = String(raw['life-span']?.end || '').trim();
  const ended = Boolean(raw['life-span']?.ended);
  const yearsActive = formed
    ? `${formed.slice(0, 4)}–${ended && disbanded ? disbanded.slice(0, 4) : 'present'}`
    : '';

  const genres = extractTags(raw);
  const aliases = Array.isArray(raw.aliases)
    ? Array.from(new Set(raw.aliases.map((a: any) => String(a?.name || '').trim()).filter(Boolean))).slice(0, 12)
    : [];

  let discogsId: number | null = null;
  let wikidataId = '';
  let rymUrl = '';
  let wikipediaUrl = '';
  const socials: Array<{ label: string; url: string }> = [];
  const members: Array<{ name: string; role?: string }> = [];
  const memberOf: Array<{ name: string; role?: string }> = [];

  if (Array.isArray(raw.relations)) {
    for (const rel of raw.relations) {
      const type = String(rel?.type || '').toLowerCase();
      const resource = String(rel?.url?.resource || '');
      if (resource) {
        if (resource.includes('discogs.com/artist/')) {
          const m = resource.match(/\/artist\/(\d+)/);
          if (m?.[1]) discogsId = Number(m[1]);
        } else if (resource.includes('wikidata.org/wiki/')) {
          const m = resource.match(/\/wiki\/(Q\d+)/i);
          if (m?.[1]) wikidataId = m[1].toUpperCase();
        } else if (resource.includes('rateyourmusic.com')) {
          rymUrl = resource;
        } else if (resource.includes('wikipedia.org')) {
          wikipediaUrl = resource;
        }
        if (socials.length < 10 && ['official homepage', 'bandcamp', 'soundcloud', 'discogs', 'wikidata', 'wikipedia', 'social network'].includes(type)) {
          socials.push({ label: rel.type || 'link', url: resource });
        }
      }
      if (type === 'member of band' && rel?.artist?.name) {
        const attr = Array.isArray(rel.attributes) ? rel.attributes.join(', ') : '';
        if (rel.direction === 'backward') {
          if (members.length < 25) members.push({ name: String(rel.artist.name), ...(attr ? { role: attr } : {}) });
        } else if (memberOf.length < 15) {
          memberOf.push({ name: String(rel.artist.name), ...(attr ? { role: attr } : {}) });
        }
      }
    }
  }

  return {
    id: `mb:${mbid}`,
    man_code: manCode,
    name,
    sort_name: String(raw['sort-name'] || name).trim().toLowerCase(),
    artist_type: String(raw.type || '').trim(),
    disambiguation: String(raw.disambiguation || '').trim(),
    origin: originParts.join(', '),
    country: String(raw.country || '').trim(),
    years_active: yearsActive,
    formed,
    disbanded,
    genres_json: JSON.stringify(genres),
    aliases_json: JSON.stringify(aliases),
    members_json: JSON.stringify(members),
    member_of_json: JSON.stringify(memberOf),
    socials_json: JSON.stringify(socials),
    mbid,
    discogs_id: discogsId,
    wikidata_id: wikidataId,
    rym_url: rymUrl,
    wikipedia_url: wikipediaUrl,
    source: 'musicbrainz-dump',
  };
}

export function mapMbReleaseGroupRecord(raw: any): MappedMbReleaseGroup | null {
  if (!raw || typeof raw !== 'object') return null;
  const mbid = String(raw.id || '').trim();
  const title = String(raw.title || '').trim();
  if (!mbid || !title) return null;

  const { artistName, primaryMbid } = formatArtistCredit(raw['artist-credit']);
  const releaseDate = String(raw['first-release-date'] || '').trim();
  const yearMatch = releaseDate.match(/^(\d{4})/);
  const year = yearMatch?.[1] ? Number(yearMatch[1]) : 0;

  const primaryType = String(raw['primary-type'] || 'album').toLowerCase();
  const secondary = Array.isArray(raw['secondary-types']) ? raw['secondary-types'].map((s: any) => String(s).toLowerCase()) : [];
  const recordType = secondary.includes('compilation')
    ? 'compilation'
    : secondary.includes('live')
    ? 'live'
    : primaryType;

  const genres = extractTags(raw);
  const albumKey = normalizeCuratorKey('album', { artist: artistName, title }) || title.toLowerCase();

  return {
    id: `mb:${mbid}`,
    man_code: computeManCode('album', albumKey),
    artist_id: primaryMbid ? `mb:${primaryMbid}` : normalizeCuratorKey('artist', { name: artistName }),
    artist_name: artistName,
    title,
    year,
    release_date: releaseDate,
    record_type: recordType || 'album',
    genres_json: JSON.stringify(genres),
    cover_url: `https://coverartarchive.org/release-group/${mbid}/front-250`,
    mbid,
    source: 'musicbrainz-dump',
  };
}

export function mapMbRecordingRecord(raw: any): MappedMbRecording | null {
  if (!raw || typeof raw !== 'object') return null;
  const mbid = String(raw.id || '').trim();
  const title = String(raw.title || '').trim();
  if (!mbid || !title) return null;

  const { artistName } = formatArtistCredit(raw['artist-credit']);
  const firstRelease = Array.isArray(raw.releases) ? raw.releases[0] : null;
  const rgId = String(firstRelease?.['release-group']?.id || '').trim();
  const albumName = String(firstRelease?.title || '').trim();
  const releaseDate = String(raw['first-release-date'] || firstRelease?.date || '').trim();
  const yearMatch = releaseDate.match(/^(\d{4})/);
  const year = yearMatch?.[1] ? Number(yearMatch[1]) : 0;
  const isrc = Array.isArray(raw.isrcs) && raw.isrcs[0] ? String(raw.isrcs[0]).trim() : '';
  const lengthMs = Number(raw.length || 0);
  const lenSeconds = lengthMs > 0 ? Math.round(lengthMs / 1000) : 0;
  const trackKey = normalizeCuratorKey('track', { artist: artistName, title }) || title.toLowerCase();

  return {
    id: `mb:${mbid}`,
    man_code: computeManCode('track', trackKey),
    album_id: rgId ? `mb:${rgId}` : firstRelease?.id ? `mb:${String(firstRelease.id)}` : '',
    artist_name: artistName,
    album_name: albumName,
    title,
    year,
    isrc,
    mbid,
    len: lenSeconds,
    source: 'musicbrainz-dump',
  };
}

function hasFakeReleaseArtistCredit(credits: unknown): boolean {
  if (!Array.isArray(credits)) return false;
  for (const c of credits) {
    const disambig = String((c as any)?.artist?.disambiguation || '').toLowerCase();
    if (disambig.includes('fake release') || disambig.includes('mistagged')) {
      return true;
    }
  }
  return false;
}

export function mapMbReleaseBundle(raw: any): MappedMbReleaseBundle | null {
  if (!raw || typeof raw !== 'object') return null;
  const status = String(raw.status || '').trim().toLowerCase();
  if (status === 'bootleg' || status === 'pseudo-release') return null;

  const rg = raw['release-group'];
  const rgMbid = String(rg?.id || '').trim();
  const albumTitle = String(rg?.title || raw.title || '').trim();
  if (!rgMbid || !albumTitle) return null;

  const rgCredits = rg?.['artist-credit'];
  const relCredits = raw['artist-credit'];
  if (hasFakeReleaseArtistCredit(rgCredits) || hasFakeReleaseArtistCredit(relCredits)) {
    return null;
  }

  const rgArtist = formatArtistCredit(rgCredits);
  const relArtist = formatArtistCredit(relCredits);
  const artistName = rgArtist.artistName || relArtist.artistName;
  const primaryMbid = rgArtist.primaryMbid || relArtist.primaryMbid;
  if (!artistName) return null;

  const media = Array.isArray(raw.media) ? raw.media : [];
  if (media.length === 0) return null;

  const releaseDate = String(rg?.['first-release-date'] || raw.date || '').trim();
  const yearMatch = releaseDate.match(/^(\d{4})/);
  const year = yearMatch?.[1] ? Number(yearMatch[1]) : 0;

  const primaryType = String(rg?.['primary-type'] || 'album').toLowerCase();
  const secondary = Array.isArray(rg?.['secondary-types'])
    ? rg['secondary-types'].map((s: any) => String(s).toLowerCase())
    : [];
  const recordType = secondary.includes('compilation')
    ? 'compilation'
    : secondary.includes('live')
    ? 'live'
    : primaryType || 'album';

  const firstLabel = Array.isArray(raw['label-info']) ? raw['label-info'][0] : null;
  const label = String(firstLabel?.label?.name || '').trim();
  const catalogNo = String(firstLabel?.['catalog-number'] || '').trim();
  const barcode = String(raw.barcode || '').trim();
  const format = String(media[0]?.format || '').trim();
  const hasFrontArt = Boolean(raw['cover-art-archive']?.front || raw['cover-art-archive']?.artwork);
  const genres = extractTags(rg?.genres || rg?.tags ? rg : raw);

  const albumId = `mb:${rgMbid}`;
  const albumKey = normalizeCuratorKey('album', { artist: artistName, title: albumTitle }) || albumTitle.toLowerCase();
  const albumManCode = computeManCode('album', albumKey);

  const tracks: MappedMbReleaseTrack[] = [];
  let seq = 0;
  for (let mIdx = 0; mIdx < media.length; mIdx++) {
    const m = media[mIdx];
    const discNo = Number(m?.position || mIdx + 1);
    const mediumFormat = String(m?.format || format || '').trim();
    const rawTracks = Array.isArray(m?.tracks) ? m.tracks : [];
    for (let tIdx = 0; tIdx < rawTracks.length; tIdx++) {
      const tr = rawTracks[tIdx];
      seq++;
      const trTitle = String(tr?.title || tr?.recording?.title || '').trim();
      if (!trTitle) continue;
      const trackPos = Number(tr?.position || tIdx + 1);
      const trackNo = media.length > 1 ? discNo * 100 + trackPos : trackPos;
      const trArtistCredit = tr?.['artist-credit'] || tr?.recording?.['artist-credit'];
      const trArtist = formatArtistCredit(trArtistCredit).artistName || artistName;
      const recMbid = String(tr?.recording?.id || tr?.id || '').trim();
      const isrc =
        Array.isArray(tr?.recording?.isrcs) && tr.recording.isrcs[0]
          ? String(tr.recording.isrcs[0]).trim()
          : '';
      const lenMs = Number(tr?.length || tr?.recording?.length || 0);
      const lenSec = lenMs > 0 ? Math.round(lenMs / 1000) : 0;
      const trackKey = normalizeCuratorKey('track', { artist: trArtist, title: trTitle }) || trTitle.toLowerCase();

      tracks.push({
        id: `mb:rg:${rgMbid}:d${discNo}:t${trackPos}`,
        man_code: computeManCode('track', trackKey),
        album_id: albumId,
        artist_name: trArtist,
        album_name: albumTitle,
        title: trTitle,
        track_no: trackNo,
        year,
        format: mediumFormat || 'Digital/Physical',
        catalog_no: catalogNo,
        barcode,
        isrc,
        mbid: recMbid,
        len: lenSec,
        source: 'musicbrainz-release',
      });
    }
  }

  if (tracks.length === 0) return null;

  return {
    rgMbid,
    isOfficial: status === 'official' || status === '',
    album: {
      id: albumId,
      man_code: albumManCode,
      artist_id: primaryMbid ? `mb:${primaryMbid}` : normalizeCuratorKey('artist', { name: artistName }),
      artist_name: artistName,
      title: albumTitle,
      year,
      release_date: releaseDate,
      record_type: recordType,
      format: format || 'Digital/Physical',
      label,
      catalog_no: catalogNo,
      barcode,
      genres_json: JSON.stringify(genres),
      cover_url: hasFrontArt ? `https://coverartarchive.org/release-group/${rgMbid}/front-250` : '',
      track_count: tracks.length,
      mbid: rgMbid,
      source: 'musicbrainz-release',
    },
    tracks,
  };
}

const SQL_UPSERT_ARTIST = `
  INSERT INTO catalog_artists (
    id, man_code, name, sort_name, artist_type, disambiguation, origin, country,
    years_active, formed, disbanded, genres_json, aliases_json, members_json,
    member_of_json, socials_json, mbid, discogs_id, wikidata_id, rym_url, wikipedia_url, source
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    man_code = excluded.man_code,
    name = excluded.name,
    sort_name = excluded.sort_name,
    artist_type = COALESCE(NULLIF(excluded.artist_type, ''), catalog_artists.artist_type),
    disambiguation = COALESCE(NULLIF(excluded.disambiguation, ''), catalog_artists.disambiguation),
    origin = COALESCE(NULLIF(excluded.origin, ''), catalog_artists.origin),
    country = COALESCE(NULLIF(excluded.country, ''), catalog_artists.country),
    years_active = COALESCE(NULLIF(excluded.years_active, ''), catalog_artists.years_active),
    formed = COALESCE(NULLIF(excluded.formed, ''), catalog_artists.formed),
    disbanded = COALESCE(NULLIF(excluded.disbanded, ''), catalog_artists.disbanded),
    genres_json = CASE WHEN excluded.genres_json != '[]' THEN excluded.genres_json ELSE catalog_artists.genres_json END,
    aliases_json = CASE WHEN excluded.aliases_json != '[]' THEN excluded.aliases_json ELSE catalog_artists.aliases_json END,
    members_json = CASE WHEN excluded.members_json != '[]' THEN excluded.members_json ELSE catalog_artists.members_json END,
    member_of_json = CASE WHEN excluded.member_of_json != '[]' THEN excluded.member_of_json ELSE catalog_artists.member_of_json END,
    socials_json = CASE WHEN excluded.socials_json != '[]' THEN excluded.socials_json ELSE catalog_artists.socials_json END,
    mbid = excluded.mbid,
    discogs_id = COALESCE(excluded.discogs_id, catalog_artists.discogs_id),
    wikidata_id = COALESCE(NULLIF(excluded.wikidata_id, ''), catalog_artists.wikidata_id),
    rym_url = COALESCE(NULLIF(excluded.rym_url, ''), catalog_artists.rym_url),
    wikipedia_url = COALESCE(NULLIF(excluded.wikipedia_url, ''), catalog_artists.wikipedia_url),
    synced_at = datetime('now')
`;

const SQL_UPSERT_ALBUM = `
  INSERT INTO catalog_albums (
    id, man_code, artist_id, artist_name, title, year, release_date,
    record_type, genres_json, cover_url, mbid, source
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    artist_name = COALESCE(NULLIF(excluded.artist_name, ''), catalog_albums.artist_name),
    title = excluded.title,
    year = CASE WHEN excluded.year > 0 THEN excluded.year ELSE catalog_albums.year END,
    release_date = COALESCE(NULLIF(excluded.release_date, ''), catalog_albums.release_date),
    record_type = COALESCE(NULLIF(excluded.record_type, ''), catalog_albums.record_type),
    genres_json = CASE WHEN excluded.genres_json != '[]' THEN excluded.genres_json ELSE catalog_albums.genres_json END,
    cover_url = COALESCE(NULLIF(catalog_albums.cover_url, ''), excluded.cover_url),
    mbid = excluded.mbid,
    synced_at = datetime('now')
`;

const SQL_UPSERT_TRACK = `
  INSERT INTO catalog_tracks (
    id, man_code, album_id, artist_name, album_name, title, year, isrc, mbid, len, source
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    artist_name = COALESCE(NULLIF(excluded.artist_name, ''), catalog_tracks.artist_name),
    album_name = COALESCE(NULLIF(excluded.album_name, ''), catalog_tracks.album_name),
    title = excluded.title,
    year = CASE WHEN excluded.year > 0 THEN excluded.year ELSE catalog_tracks.year END,
    isrc = COALESCE(NULLIF(excluded.isrc, ''), catalog_tracks.isrc),
    mbid = excluded.mbid,
    len = CASE WHEN excluded.len > 0 THEN excluded.len ELSE catalog_tracks.len END,
    synced_at = datetime('now')
`;

const SQL_UPSERT_RELEASE_ALBUM = `
  INSERT INTO catalog_albums (
    id, man_code, artist_id, artist_name, title, year, release_date, record_type,
    format, label, catalog_no, barcode, genres_json, cover_url, track_count, mbid, source
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    artist_name = COALESCE(NULLIF(excluded.artist_name, ''), catalog_albums.artist_name),
    title = COALESCE(NULLIF(catalog_albums.title, ''), excluded.title),
    year = CASE WHEN excluded.year > 0 AND catalog_albums.year = 0 THEN excluded.year ELSE catalog_albums.year END,
    release_date = COALESCE(NULLIF(catalog_albums.release_date, ''), excluded.release_date),
    format = COALESCE(NULLIF(catalog_albums.format, ''), excluded.format),
    label = COALESCE(NULLIF(catalog_albums.label, ''), excluded.label),
    catalog_no = COALESCE(NULLIF(catalog_albums.catalog_no, ''), excluded.catalog_no),
    barcode = COALESCE(NULLIF(catalog_albums.barcode, ''), excluded.barcode),
    genres_json = CASE WHEN catalog_albums.genres_json = '[]' AND excluded.genres_json != '[]' THEN excluded.genres_json ELSE catalog_albums.genres_json END,
    cover_url = COALESCE(NULLIF(catalog_albums.cover_url, ''), excluded.cover_url),
    track_count = CASE WHEN excluded.track_count > catalog_albums.track_count THEN excluded.track_count ELSE catalog_albums.track_count END,
    synced_at = datetime('now')
`;

const SQL_UPSERT_RELEASE_TRACK = `
  INSERT INTO catalog_tracks (
    id, man_code, album_id, artist_name, album_name, title, track_no, year,
    format, catalog_no, barcode, isrc, mbid, len, source
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    album_id = excluded.album_id,
    artist_name = COALESCE(NULLIF(excluded.artist_name, ''), catalog_tracks.artist_name),
    album_name = COALESCE(NULLIF(excluded.album_name, ''), catalog_tracks.album_name),
    title = excluded.title,
    track_no = CASE WHEN excluded.track_no > 0 THEN excluded.track_no ELSE catalog_tracks.track_no END,
    year = CASE WHEN excluded.year > 0 THEN excluded.year ELSE catalog_tracks.year END,
    format = COALESCE(NULLIF(catalog_tracks.format, ''), excluded.format),
    catalog_no = COALESCE(NULLIF(catalog_tracks.catalog_no, ''), excluded.catalog_no),
    barcode = COALESCE(NULLIF(catalog_tracks.barcode, ''), excluded.barcode),
    isrc = COALESCE(NULLIF(excluded.isrc, ''), catalog_tracks.isrc),
    mbid = COALESCE(NULLIF(catalog_tracks.mbid, ''), excluded.mbid),
    len = CASE WHEN excluded.len > 0 THEN excluded.len ELSE catalog_tracks.len END,
    synced_at = datetime('now')
`;

function toArtistParams(r: MappedMbArtist): any[] {
  return [
    r.id,
    r.man_code,
    r.name,
    r.sort_name,
    r.artist_type,
    r.disambiguation,
    r.origin,
    r.country,
    r.years_active,
    r.formed,
    r.disbanded,
    r.genres_json,
    r.aliases_json,
    r.members_json,
    r.member_of_json,
    r.socials_json,
    r.mbid,
    r.discogs_id,
    r.wikidata_id,
    r.rym_url,
    r.wikipedia_url,
    r.source,
  ];
}

function toAlbumParams(r: MappedMbReleaseGroup): any[] {
  return [
    r.id,
    r.man_code,
    r.artist_id,
    r.artist_name,
    r.title,
    r.year,
    r.release_date,
    r.record_type,
    r.genres_json,
    r.cover_url,
    r.mbid,
    r.source,
  ];
}

function toTrackParams(r: MappedMbRecording): any[] {
  return [
    r.id,
    r.man_code,
    r.album_id,
    r.artist_name,
    r.album_name,
    r.title,
    r.year,
    r.isrc,
    r.mbid,
    r.len,
    r.source,
  ];
}

function toReleaseAlbumParams(a: MappedMbReleaseBundle['album']): any[] {
  return [
    a.id,
    a.man_code,
    a.artist_id,
    a.artist_name,
    a.title,
    a.year,
    a.release_date,
    a.record_type,
    a.format,
    a.label,
    a.catalog_no,
    a.barcode,
    a.genres_json,
    a.cover_url,
    a.track_count,
    a.mbid,
    a.source,
  ];
}

function toReleaseTrackParams(t: MappedMbReleaseTrack): any[] {
  return [
    t.id,
    t.man_code,
    t.album_id,
    t.artist_name,
    t.album_name,
    t.title,
    t.track_no,
    t.year,
    t.format,
    t.catalog_no,
    t.barcode,
    t.isrc,
    t.mbid,
    t.len,
    t.source,
  ];
}

export function openTarArchiveStream(
  rawStream: Readable,
  dataset: MbEntityDataset,
  compressedXz = true,
  onBytes?: (bytesRead: number) => void
): {
  stream: Readable;
  cleanup: () => void;
} {
  let bytesRead = 0;
  if (onBytes) {
    rawStream.on('data', (chunk: Buffer | string) => {
      bytesRead += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length;
      onBytes(bytesRead);
    });
  }
  const tarFlags = compressedXz ? '-xJOf' : '-xOf';
  const child = spawn('tar', [tarFlags, '-', `mbdump/${dataset}`], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  let aborted = false;
  child.stdin.on('error', () => {});
  rawStream.on('error', err => {
    if (!aborted) child.stdout.destroy(err);
  });
  rawStream.pipe(child.stdin);
  child.stderr.on('data', chunk => {
    stderr += chunk.toString();
  });
  child.on('close', (code, signal) => {
    if (aborted || signal === 'SIGTERM' || signal === 'SIGPIPE') return;
    if (code !== 0 && code !== null) {
      child.stdout.destroy(
        stderr.includes('Not found in archive')
          ? undefined
          : new Error(`tar exit ${code}: ${stderr.trim()}`)
      );
    }
  });
  return {
    stream: child.stdout,
    cleanup: () => {
      aborted = true;
      try {
        rawStream.destroy();
        child.kill('SIGTERM');
      } catch {}
    },
  };
}

function openJsonLineStream(
  filePath: string,
  dataset: MbEntityDataset,
  onBytes?: (bytesRead: number) => void
): {
  stream: Readable;
  cleanup: () => void;
} {
  const lower = filePath.toLowerCase();
  const rawStream = fs.createReadStream(filePath);

  if (lower.endsWith('.tar.xz') || lower.endsWith('.txz') || lower.endsWith('.tar')) {
    return openTarArchiveStream(rawStream, dataset, !lower.endsWith('.tar'), onBytes);
  }

  if (onBytes) {
    let bytesRead = 0;
    rawStream.on('data', (chunk: Buffer | string) => {
      bytesRead += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length;
      onBytes(bytesRead);
    });
  }

  if (lower.endsWith('.xz')) {
    const child = spawn('xz', ['-dc'], { stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdin.on('error', () => {});
    rawStream.pipe(child.stdin);
    return {
      stream: child.stdout,
      cleanup: () => {
        try {
          rawStream.destroy();
          child.kill('SIGTERM');
        } catch {}
      },
    };
  }

  if (lower.endsWith('.gz')) {
    const gz = zlib.createGunzip();
    return {
      stream: rawStream.pipe(gz),
      cleanup: () => {
        rawStream.destroy();
        gz.destroy();
      },
    };
  }

  return {
    stream: rawStream,
    cleanup: () => rawStream.destroy(),
  };
}

export async function ingestMbJsonLineStream(params: {
  dataset: MbEntityDataset;
  stream: Readable;
  db: MbBulkDbAdapter;
  batchSize?: number;
  limit?: number;
  sourceLabel?: string;
  trackProgress?: boolean;
}): Promise<MbImportResult> {
  const { dataset, stream, db } = params;
  const batchSize = Math.max(100, params.batchSize ?? 5000);
  const maxRows = params.limit && params.limit > 0 ? params.limit : Infinity;
  const startedAt = Date.now();

  const insertSql =
    dataset === 'artist'
      ? SQL_UPSERT_ARTIST
      : dataset === 'release-group'
      ? SQL_UPSERT_ALBUM
      : SQL_UPSERT_TRACK;

  if (params.trackProgress) {
    updateProgress({
      running: true,
      dataset,
      source: params.sourceLabel || 'musicbrainz-stream',
      phase: 'ingesting',
      rowsProcessed: 0,
      rowsInsertedOrUpdated: 0,
      rowsSkipped: 0,
      rowsPerSec: 0,
      startedAt,
      finishedAt: null,
      error: null,
    });
  }

  // Drop triggers during bulk load so SQLite writes straight to base tables at max speed
  db.exec(DROP_CATALOG_FTS_TRIGGERS_SQL);

  let rowsProcessed = 0;
  let rowsWritten = 0;
  let rowsSkipped = 0;
  let batch: any[][] = [];
  let releaseAlbumBatch: any[][] = [];
  let releaseTrackBatch: any[][] = [];
  // O(1) per-session release-group deduplication so regional reissues of the same album skip without slow DB dupe checks
  const importedOfficialRgIds = new Set<string>();
  const importedFallbackRgIds = new Set<string>();

  const flushBatch = () => {
    if (dataset === 'release') {
      if (releaseAlbumBatch.length === 0 && releaseTrackBatch.length === 0) return;
      if (releaseAlbumBatch.length > 0) {
        db.runBatch(SQL_UPSERT_RELEASE_ALBUM, releaseAlbumBatch);
        releaseAlbumBatch = [];
      }
      if (releaseTrackBatch.length > 0) {
        db.runBatch(SQL_UPSERT_RELEASE_TRACK, releaseTrackBatch);
        rowsWritten += releaseTrackBatch.length;
        releaseTrackBatch = [];
      }
    } else {
      if (batch.length === 0) return;
      db.runBatch(insertSql, batch);
      rowsWritten += batch.length;
      batch = [];
    }
    if (params.trackProgress) {
      updateProgress({
        rowsProcessed,
        rowsInsertedOrUpdated: rowsWritten,
        rowsSkipped,
      });
    }
  };

  try {
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
    for await (const line of rl) {
      if (rowsProcessed >= maxRows) {
        rl.close();
        break;
      }
      const trimmed = line.trim();
      if (!trimmed || trimmed[0] !== '{') {
        rowsSkipped++;
        continue;
      }
      rowsProcessed++;
      let parsed: any;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        rowsSkipped++;
        continue;
      }

      if (dataset === 'artist') {
        const mapped = mapMbArtistRecord(parsed);
        if (mapped) batch.push(toArtistParams(mapped));
        else rowsSkipped++;
      } else if (dataset === 'release-group') {
        const mapped = mapMbReleaseGroupRecord(parsed);
        if (mapped) batch.push(toAlbumParams(mapped));
        else rowsSkipped++;
      } else if (dataset === 'release') {
        const rgIdPeek = String(parsed?.['release-group']?.id || '').trim();
        if (rgIdPeek && importedOfficialRgIds.has(rgIdPeek)) {
          rowsSkipped++;
          continue;
        }
        const bundle = mapMbReleaseBundle(parsed);
        if (!bundle) {
          rowsSkipped++;
          continue;
        }
        if (bundle.isOfficial) {
          importedOfficialRgIds.add(bundle.rgMbid);
        } else if (importedFallbackRgIds.has(bundle.rgMbid)) {
          rowsSkipped++;
          continue;
        } else {
          importedFallbackRgIds.add(bundle.rgMbid);
        }
        releaseAlbumBatch.push(toReleaseAlbumParams(bundle.album));
        for (const tr of bundle.tracks) {
          releaseTrackBatch.push(toReleaseTrackParams(tr));
        }
        if (releaseTrackBatch.length >= batchSize || releaseAlbumBatch.length >= Math.max(250, Math.floor(batchSize / 4))) {
          flushBatch();
        }
        continue;
      } else {
        const mapped = mapMbRecordingRecord(parsed);
        if (mapped) batch.push(toTrackParams(mapped));
        else rowsSkipped++;
      }

      if (batch.length >= batchSize) {
        flushBatch();
      }
    }

    flushBatch();

    // Remove redundant sparse library-seed stubs in catalog.db that now have rich MB equivalents
    if (dataset === 'artist') {
      db.exec(`
        DELETE FROM catalog_artists
        WHERE source = 'library-seed'
          AND EXISTS (
            SELECT 1 FROM catalog_artists m
            WHERE m.id LIKE 'mb:%' AND LOWER(m.name) = LOWER(catalog_artists.name)
          );
      `);
    } else if (dataset === 'release-group') {
      db.exec(`
        DELETE FROM catalog_albums
        WHERE source = 'library-seed'
          AND EXISTS (
            SELECT 1 FROM catalog_albums m
            WHERE m.id LIKE 'mb:%'
              AND LOWER(m.title) = LOWER(catalog_albums.title)
              AND LOWER(m.artist_name) = LOWER(catalog_albums.artist_name)
          );
      `);
    } else {
      db.exec(`
        DELETE FROM catalog_tracks
        WHERE source = 'library-seed'
          AND EXISTS (
            SELECT 1 FROM catalog_tracks m
            WHERE m.id LIKE 'mb:%'
              AND LOWER(m.title) = LOWER(catalog_tracks.title)
              AND LOWER(m.artist_name) = LOWER(catalog_tracks.artist_name)
          );
      `);
    }
  } finally {
    db.exec(CATALOG_FTS_TRIGGERS_SQL);
  }

  if (params.trackProgress) {
    updateProgress({ phase: 'rebuilding_fts', percent: 98 });
  }

  const ftsStart = Date.now();
  if (dataset === 'release') {
    db.exec(`INSERT INTO catalog_fts_albums(catalog_fts_albums) VALUES ('rebuild');`);
    db.exec(`INSERT INTO catalog_fts_tracks(catalog_fts_tracks) VALUES ('rebuild');`);
  } else {
    const ftsTable =
      dataset === 'artist'
        ? 'catalog_fts_artists'
        : dataset === 'release-group'
        ? 'catalog_fts_albums'
        : 'catalog_fts_tracks';
    db.exec(`INSERT INTO ${ftsTable}(${ftsTable}) VALUES ('rebuild');`);
  }
  const ftsRebuildMs = Date.now() - ftsStart;
  const durationMs = Date.now() - startedAt;

  if (params.trackProgress) {
    updateProgress({
      running: false,
      phase: 'completed',
      rowsProcessed,
      rowsInsertedOrUpdated: rowsWritten,
      rowsSkipped,
      percent: 100,
      finishedAt: Date.now(),
    });
  }

  return {
    dataset,
    rowsProcessed,
    rowsWritten,
    rowsSkipped,
    durationMs,
    ftsRebuildMs,
  };
}

export function expandHomePath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === '~') return os.homedir();
  if (trimmed.startsWith('~/')) return path.join(os.homedir(), trimmed.slice(2));
  return trimmed;
}

export interface LocalMbDumpEntry {
  fileName: string;
  filePath: string;
  sizeBytes: number;
  inferredDataset: MbEntityDataset;
}

export function inferMbDatasetFromPath(filePath: string): MbEntityDataset {
  const lower = path.basename(filePath).toLowerCase();
  if (lower.includes('release-group')) return 'release-group';
  if (lower.includes('release')) return 'release';
  if (lower.includes('recording')) return 'recording';
  return 'artist';
}

export function listLocalMbDumpFiles(dumpsDir = 'data/dumps'): LocalMbDumpEntry[] {
  mkdirSync(dumpsDir, { recursive: true });
  const out: LocalMbDumpEntry[] = [];
  for (const name of fs.readdirSync(dumpsDir)) {
    const lower = name.toLowerCase();
    if (
      !lower.endsWith('.tar.xz') &&
      !lower.endsWith('.txz') &&
      !lower.endsWith('.xz') &&
      !lower.endsWith('.gz') &&
      !lower.endsWith('.jsonl') &&
      !lower.endsWith('.ndjson')
    ) {
      continue;
    }
    const fullPath = path.join(dumpsDir, name);
    try {
      const st = fs.statSync(fullPath);
      if (!st.isFile() || st.size === 0) continue;
      out.push({
        fileName: name,
        filePath: fullPath,
        sizeBytes: st.size,
        inferredDataset: inferMbDatasetFromPath(name),
      });
    } catch {}
  }
  return out.sort((a, b) => a.fileName.localeCompare(b.fileName));
}

export async function ingestMbArchiveFile(params: {
  filePath: string;
  dataset: MbEntityDataset;
  db: MbBulkDbAdapter;
  batchSize?: number;
  limit?: number;
  trackProgress?: boolean;
}): Promise<MbImportResult> {
  const resolvedPath = expandHomePath(params.filePath);
  if (!fs.existsSync(resolvedPath)) {
    throw new Error(`Dump archive not found: ${resolvedPath}`);
  }
  const totalBytes = fs.statSync(resolvedPath).size || 0;
  if (params.trackProgress) {
    updateProgress({ bytesProcessed: 0, totalBytes, percent: 0 });
  }
  const { stream, cleanup } = openJsonLineStream(
    resolvedPath,
    params.dataset,
    params.trackProgress
      ? bytesRead => {
          const pct = totalBytes > 0 ? Math.min(97, Math.round((bytesRead / totalBytes) * 97)) : 0;
          updateProgress({ bytesProcessed: bytesRead, totalBytes, percent: pct });
        }
      : undefined
  );
  try {
    return await ingestMbJsonLineStream({
      dataset: params.dataset,
      stream,
      db: params.db,
      batchSize: params.batchSize,
      limit: params.limit,
      sourceLabel: path.basename(resolvedPath),
      trackProgress: params.trackProgress,
    });
  } catch (err: any) {
    if (params.trackProgress) {
      updateProgress({
        running: false,
        phase: 'error',
        error: err?.message || 'Import failed',
        finishedAt: Date.now(),
      });
    }
    throw err;
  } finally {
    cleanup();
  }
}

export function extractLatestMbVersion(body: string): string | null {
  if (!body) return null;
  const pointerMatch = body.match(/latest-is-([0-9]{8}-[0-9]{6})/i);
  if (pointerMatch?.[1]) return pointerMatch[1];

  const trimmed = body.trim();
  if (/^[0-9]{8}-[0-9]{6}$/.test(trimmed)) return trimmed;

  const allVersions = Array.from(
    new Set(Array.from(body.matchAll(/\b([0-9]{8}-[0-9]{6})\b/g), m => m[1]).filter(Boolean) as string[])
  ).sort((a, b) => b.localeCompare(a));

  return allVersions[0] || null;
}

export async function resolveLatestMbDumpUrl(dataset: MbEntityDataset): Promise<{
  version: string;
  url: string;
  fileName: string;
}> {
  const headers = { 'User-Agent': 'FMSort/1.0.0 (MusicBrainz Open Catalog Sync)' };
  const candidateFiles = [`${dataset}.tar.xz`, `mbdump-${dataset}.tar.xz`];
  const attempts: string[] = [];

  for (const base of MB_JSON_DUMPS_BASES) {
    let version: string | null = null;
    for (const probeUrl of [`${base}/LATEST`, `${base}/`]) {
      try {
        const res = await fetch(probeUrl, { headers });
        attempts.push(`${probeUrl} -> ${res.status}`);
        if (res.ok) {
          version = extractLatestMbVersion(await res.text());
          if (version) break;
        }
      } catch (err: any) {
        attempts.push(`${probeUrl} -> ${err?.message || 'fetch error'}`);
      }
    }

    if (!version) continue;

    for (const fileName of candidateFiles) {
      const candidateUrl = `${base}/${version}/${fileName}`;
      try {
        const headRes = await fetch(candidateUrl, { method: 'HEAD', headers });
        attempts.push(`HEAD ${candidateUrl} -> ${headRes.status}`);
        if (headRes.ok) {
          return { version, fileName, url: candidateUrl };
        }
      } catch (err: any) {
        attempts.push(`HEAD ${candidateUrl} -> ${err?.message || 'error'}`);
      }
    }
  }

  throw new Error(
    `Could not locate MusicBrainz "${dataset}" dump archive. Probes: ${attempts.join('; ')}`
  );
}

export async function downloadAndIngestMbLatest(params: {
  dataset: MbEntityDataset;
  db: MbBulkDbAdapter;
  dumpsDir?: string;
  limit?: number;
  batchSize?: number;
}): Promise<MbImportResult & { archivePath: string; version: string }> {
  if (liveProgress.running) {
    throw new Error('A MusicBrainz import job is already running');
  }
  const startedAt = Date.now();
  const dumpsDir = params.dumpsDir || 'data/dumps';
  mkdirSync(dumpsDir, { recursive: true });

  updateProgress({
    running: true,
    dataset: params.dataset,
    source: 'data.metabrainz.org',
    phase: 'resolving',
    rowsProcessed: 0,
    rowsInsertedOrUpdated: 0,
    rowsSkipped: 0,
    rowsPerSec: 0,
    bytesProcessed: 0,
    totalBytes: 0,
    percent: 0,
    startedAt,
    finishedAt: null,
    error: null,
  });

  try {
    const resolved = await resolveLatestMbDumpUrl(params.dataset);
    const archivePath = path.join(dumpsDir, `${resolved.version}-${resolved.fileName}`);

    // For multi-gigabyte release dumps, stream HTTPS -> tar -xJOf straight into SQLite in 1 pass (zero 23GB temp disk waste)
    if (params.dataset === 'release' && !fs.existsSync(archivePath) && resolved.fileName.endsWith('.tar.xz')) {
      updateProgress({ phase: 'downloading', source: resolved.url, bytesProcessed: 0, totalBytes: 0, percent: 0 });
      const res = await fetch(resolved.url, {
        headers: { 'User-Agent': 'FMSort/1.0.0 (MusicBrainz Open Catalog Sync)' },
      });
      if (!res.ok || !res.body) {
        throw new Error(`Failed to stream ${resolved.url} (${res.status})`);
      }
      const dlTotal = Number(res.headers.get('content-length') || 0);
      updateProgress({ phase: 'ingesting', bytesProcessed: 0, totalBytes: dlTotal, percent: 0 });
      const nodeStream = Readable.fromWeb(res.body as any);
      const { stream, cleanup } = openTarArchiveStream(
        nodeStream,
        params.dataset,
        true,
        bytesRead => {
          const pct = dlTotal > 0 ? Math.min(97, Math.round((bytesRead / dlTotal) * 97)) : 0;
          updateProgress({ bytesProcessed: bytesRead, totalBytes: dlTotal, percent: pct });
        }
      );
      try {
        const result = await ingestMbJsonLineStream({
          dataset: params.dataset,
          stream,
          db: params.db,
          batchSize: params.batchSize,
          limit: params.limit,
          sourceLabel: resolved.fileName,
          trackProgress: true,
        });
        return {
          ...result,
          archivePath: resolved.url,
          version: resolved.version,
        };
      } finally {
        cleanup();
      }
    }

    if (!fs.existsSync(archivePath) || fs.statSync(archivePath).size === 0) {
      updateProgress({ phase: 'downloading', source: resolved.url, bytesProcessed: 0, totalBytes: 0, percent: 0 });
      const res = await fetch(resolved.url, {
        headers: { 'User-Agent': 'FMSort/1.0.0 (MusicBrainz Open Catalog Sync)' },
      });
      if (!res.ok || !res.body) {
        throw new Error(`Failed to download ${resolved.url} (${res.status})`);
      }
      const dlTotal = Number(res.headers.get('content-length') || 0);
      let dlBytes = 0;
      const tmpPath = `${archivePath}.part`;
      const out = fs.createWriteStream(tmpPath);
      const nodeStream = Readable.fromWeb(res.body as any);
      nodeStream.on('data', (chunk: Buffer | string) => {
        dlBytes += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length;
        const pct = dlTotal > 0 ? Math.min(99, Math.round((dlBytes / dlTotal) * 100)) : 0;
        updateProgress({ bytesProcessed: dlBytes, totalBytes: dlTotal, percent: pct });
      });
      await new Promise<void>((resolve, reject) => {
        nodeStream.pipe(out);
        nodeStream.on('error', reject);
        out.on('error', reject);
        out.on('finish', resolve);
      });
      fs.renameSync(tmpPath, archivePath);
    }

    const result = await ingestMbArchiveFile({
      filePath: archivePath,
      dataset: params.dataset,
      db: params.db,
      batchSize: params.batchSize,
      limit: params.limit,
      trackProgress: true,
    });

    return {
      ...result,
      archivePath,
      version: resolved.version,
    };
  } catch (err: any) {
    updateProgress({
      running: false,
      phase: 'error',
      error: err?.message || 'MusicBrainz sync failed',
      finishedAt: Date.now(),
    });
    throw err;
  }
}
