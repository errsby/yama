import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, type NodeRecord, type TrackRecord } from './db';
import type { ArtistProfileData, ArtistSocialLink } from '../src/services/artistProfileShared';
import {
  computeManCode,
  normalizeCuratorKey,
  normalizeManInput,
  type CuratorAlbumOverrides,
  type CuratorArtistOverrides,
  type CuratorEntityType,
  type CuratorExternalIds,
  type CuratorHistoryEntry,
  type CuratorOverrideRecord,
  type CuratorTrackOverrides,
} from '../src/services/curatorTypes';

export const CURATOR_MEDIA_DIR = path.resolve(process.cwd(), 'data/curator-media');

interface OverrideIndex {
  artists: Map<string, CuratorOverrideRecord>;
  albums: Map<string, CuratorOverrideRecord>;
  tracks: Map<string, CuratorOverrideRecord>;
  all: CuratorOverrideRecord[];
}

let cachedIndex: OverrideIndex | null = null;

export function invalidateCuratorCache() {
  cachedIndex = null;
}

function safeParseJsonObj(raw: unknown): Record<string, any> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, any>;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return {};
}

function safeParseStringList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((x): x is string => typeof x === 'string');
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === 'string');
    } catch {}
  }
  return [];
}

function mapOverrideRow(row: any): CuratorOverrideRecord {
  const entityType = row.entity_type as CuratorEntityType;
  const entityKey = String(row.entity_key || '');
  return {
    id: Number(row.id),
    entity_type: entityType,
    entity_key: entityKey,
    man_code: String(row.man_code || '') || computeManCode(entityType, entityKey),
    display_name: String(row.display_name || ''),
    artist_name: String(row.artist_name || ''),
    album_name: String(row.album_name || ''),
    external_ids: safeParseJsonObj(row.external_ids_json) as CuratorExternalIds,
    overrides: safeParseJsonObj(row.overrides_json),
    priority_fields: safeParseStringList(row.priority_fields_json),
    is_locked: Boolean(row.is_locked),
    curator_note: String(row.curator_note || ''),
    updated_by: String(row.updated_by || 'curator'),
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  };
}

function mapHistoryRow(row: any): CuratorHistoryEntry {
  return {
    id: Number(row.id),
    override_id: row.override_id != null ? Number(row.override_id) : null,
    entity_type: row.entity_type as CuratorEntityType,
    entity_key: String(row.entity_key || ''),
    display_name: String(row.display_name || ''),
    action: row.action as CuratorHistoryEntry['action'],
    previous_overrides: safeParseJsonObj(row.previous_overrides_json),
    new_overrides: safeParseJsonObj(row.new_overrides_json),
    curator_note: String(row.curator_note || ''),
    actor: String(row.actor || 'curator'),
    created_at: String(row.created_at || ''),
  };
}

function loadIndex(): OverrideIndex {
  if (cachedIndex) return cachedIndex;

  const rows = db
    .query('SELECT * FROM curator_overrides ORDER BY updated_at DESC, id DESC')
    .all() as any[];

  const artists = new Map<string, CuratorOverrideRecord>();
  const albums = new Map<string, CuratorOverrideRecord>();
  const tracks = new Map<string, CuratorOverrideRecord>();
  const all: CuratorOverrideRecord[] = [];

  for (const row of rows) {
    const rec = mapOverrideRow(row);
    all.push(rec);
    if (rec.entity_type === 'artist') artists.set(rec.entity_key, rec);
    else if (rec.entity_type === 'album') albums.set(rec.entity_key, rec);
    else if (rec.entity_type === 'track') tracks.set(rec.entity_key, rec);
  }

  cachedIndex = { artists, albums, tracks, all };
  return cachedIndex;
}

export function listCuratorOverrides(filters?: {
  type?: CuratorEntityType | 'all';
  q?: string;
}): CuratorOverrideRecord[] {
  const index = loadIndex();
  let items = index.all;
  if (filters?.type && filters.type !== 'all') {
    items = items.filter(r => r.entity_type === filters.type);
  }
  const q = (filters?.q || '').trim().toLowerCase();
  if (q) {
    const qMan = normalizeManInput(q);
    items = items.filter(
      r =>
        (qMan && r.man_code === qMan) ||
        r.man_code.toLowerCase().includes(q) ||
        r.display_name.toLowerCase().includes(q) ||
        r.artist_name.toLowerCase().includes(q) ||
        r.album_name.toLowerCase().includes(q) ||
        r.entity_key.includes(q)
    );
  }
  return items;
}

export function registerManEntity(params: {
  entityType: CuratorEntityType;
  entityKey?: string;
  displayName: string;
  artistName?: string;
  albumName?: string;
  externalIds?: CuratorExternalIds;
}): {
  man_code: string;
  entity_type: CuratorEntityType;
  entity_key: string;
  display_name: string;
  artist_name: string;
  album_name: string;
} {
  const entityKey = (
    params.entityKey ||
    normalizeCuratorKey(params.entityType, {
      name: params.displayName,
      title: params.displayName,
      artist: params.artistName,
      album: params.albumName,
    })
  )
    .trim()
    .toLowerCase();

  const manCode = computeManCode(params.entityType, entityKey);
  const displayName = (params.displayName || entityKey).trim();
  const artistName = (params.artistName || (params.entityType === 'artist' ? displayName : '')).trim();
  const albumName = (params.albumName || (params.entityType === 'album' ? displayName : '')).trim();

  if (entityKey) {
    db.prepare(`
      INSERT INTO man_registry (
        man_code, entity_type, entity_key, display_name, artist_name, album_name, external_ids_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(man_code) DO UPDATE SET
        display_name = CASE WHEN excluded.display_name != '' THEN excluded.display_name ELSE man_registry.display_name END,
        artist_name = CASE WHEN excluded.artist_name != '' THEN excluded.artist_name ELSE man_registry.artist_name END,
        album_name = CASE WHEN excluded.album_name != '' THEN excluded.album_name ELSE man_registry.album_name END,
        external_ids_json = CASE WHEN excluded.external_ids_json != '{}' THEN excluded.external_ids_json ELSE man_registry.external_ids_json END,
        updated_at = datetime('now')
    `).run(
      manCode,
      params.entityType,
      entityKey,
      displayName,
      artistName,
      albumName,
      JSON.stringify(params.externalIds || {})
    );
  }

  return {
    man_code: manCode,
    entity_type: params.entityType,
    entity_key: entityKey,
    display_name: displayName,
    artist_name: artistName,
    album_name: albumName,
  };
}

export function resolveManCode(rawCode: string): {
  man_code: string;
  entityType: CuratorEntityType;
  entityKey: string;
  displayName: string;
  artistName: string;
  albumName: string;
  externalIds: CuratorExternalIds;
} | null {
  const manCode = normalizeManInput(rawCode);
  if (!manCode) return null;

  // 1. Check active overrides
  const ovRow = db
    .query('SELECT * FROM curator_overrides WHERE man_code = ?')
    .get(manCode) as any;
  if (ovRow) {
    const rec = mapOverrideRow(ovRow);
    return {
      man_code: manCode,
      entityType: rec.entity_type,
      entityKey: rec.entity_key,
      displayName: rec.display_name,
      artistName: rec.artist_name,
      albumName: rec.album_name,
      externalIds: rec.external_ids,
    };
  }

  // 2. Check persisted MAN registry
  const regRow = db
    .query('SELECT * FROM man_registry WHERE man_code = ?')
    .get(manCode) as any;
  if (regRow) {
    return {
      man_code: manCode,
      entityType: regRow.entity_type as CuratorEntityType,
      entityKey: String(regRow.entity_key),
      displayName: String(regRow.display_name),
      artistName: String(regRow.artist_name || ''),
      albumName: String(regRow.album_name || ''),
      externalIds: safeParseJsonObj(regRow.external_ids_json) as CuratorExternalIds,
    };
  }

  // 3. Scan local library nodes & tracks dynamically in case it wasn't registered yet
  const prefix = manCode.charAt(4);
  if (prefix === 'A' || prefix === 'L') {
    const targetType = prefix === 'A' ? 'Artist' : 'Album';
    const nodeRows = db.query('SELECT id, parent_id, type, name FROM nodes WHERE type = ?').all(targetType) as any[];
    const byId = new Map<string, any>();
    if (prefix === 'L') {
      const allNodes = db.query('SELECT id, type, name FROM nodes').all() as any[];
      for (const n of allNodes) byId.set(n.id, n);
    }
    for (const node of nodeRows) {
      if (prefix === 'A') {
        const key = normalizeCuratorKey('artist', { name: node.name });
        if (computeManCode('artist', key) === manCode) {
          return {
            man_code: manCode,
            entityType: 'artist',
            entityKey: key,
            displayName: String(node.name),
            artistName: String(node.name),
            albumName: '',
            externalIds: {},
          };
        }
      } else {
        const parent = node.parent_id ? byId.get(node.parent_id) : null;
        const firstTr = db.query('SELECT artist FROM tracks WHERE node_id = ? LIMIT 1').get(node.id) as any;
        const artistName = String((parent?.type === 'Artist' ? parent.name : '') || firstTr?.artist || '');
        const key = normalizeCuratorKey('album', { artist: artistName, title: node.name });
        if (computeManCode('album', key) === manCode) {
          return {
            man_code: manCode,
            entityType: 'album',
            entityKey: key,
            displayName: String(node.name),
            artistName,
            albumName: String(node.name),
            externalIds: {},
          };
        }
      }
    }
  }

  const trackRows = db.query('SELECT title, artist, album FROM tracks').all() as any[];
  for (const tr of trackRows) {
    if (prefix === 'A' && tr.artist) {
      const key = normalizeCuratorKey('artist', { name: tr.artist });
      if (computeManCode('artist', key) === manCode) {
        return {
          man_code: manCode,
          entityType: 'artist',
          entityKey: key,
          displayName: String(tr.artist),
          artistName: String(tr.artist),
          albumName: '',
          externalIds: {},
        };
      }
    } else if (prefix === 'L' && tr.album) {
      const key = normalizeCuratorKey('album', { artist: tr.artist, title: tr.album });
      if (computeManCode('album', key) === manCode) {
        return {
          man_code: manCode,
          entityType: 'album',
          entityKey: key,
          displayName: String(tr.album),
          artistName: String(tr.artist || ''),
          albumName: String(tr.album),
          externalIds: {},
        };
      }
    } else if (prefix === 'T' && tr.title) {
      const key = normalizeCuratorKey('track', { artist: tr.artist, title: tr.title });
      if (computeManCode('track', key) === manCode) {
        return {
          man_code: manCode,
          entityType: 'track',
          entityKey: key,
          displayName: String(tr.title),
          artistName: String(tr.artist || ''),
          albumName: String(tr.album || ''),
          externalIds: {},
        };
      }
    }
  }

  return null;
}

export function getCuratorOverride(
  entityType: CuratorEntityType,
  entityKey: string
): CuratorOverrideRecord | null {
  const cleanKey = entityKey.trim().toLowerCase();
  if (!cleanKey) return null;
  const index = loadIndex();
  if (entityType === 'artist') return index.artists.get(cleanKey) || null;
  if (entityType === 'album') return index.albums.get(cleanKey) || null;
  return index.tracks.get(cleanKey) || null;
}

export function findArtistOverrideRecord(name?: string): CuratorOverrideRecord | null {
  const key = normalizeCuratorKey('artist', { name });
  if (!key) return null;
  return loadIndex().artists.get(key) || null;
}

export function findArtistOverride(name?: string): CuratorArtistOverrides | null {
  const rec = findArtistOverrideRecord(name);
  return rec ? (rec.overrides as CuratorArtistOverrides) : null;
}

export function findAlbumOverrideRecord(artist?: string, title?: string): CuratorOverrideRecord | null {
  const index = loadIndex();
  const fullKey = normalizeCuratorKey('album', { artist, title });
  if (fullKey && index.albums.has(fullKey)) {
    return index.albums.get(fullKey)!;
  }
  const titleOnly = normalizeCuratorKey('album', { title });
  if (titleOnly && index.albums.has(titleOnly)) {
    return index.albums.get(titleOnly)!;
  }
  return null;
}

export function findAlbumOverride(artist?: string, title?: string): CuratorAlbumOverrides | null {
  const rec = findAlbumOverrideRecord(artist, title);
  return rec ? (rec.overrides as CuratorAlbumOverrides) : null;
}

export function findTrackOverrideRecord(artist?: string, title?: string): CuratorOverrideRecord | null {
  const index = loadIndex();
  const fullKey = normalizeCuratorKey('track', { artist, title });
  if (fullKey && index.tracks.has(fullKey)) {
    return index.tracks.get(fullKey)!;
  }
  const titleOnly = normalizeCuratorKey('track', { title });
  if (titleOnly && index.tracks.has(titleOnly)) {
    return index.tracks.get(titleOnly)!;
  }
  return null;
}

export function findTrackOverride(artist?: string, title?: string): CuratorTrackOverrides | null {
  const rec = findTrackOverrideRecord(artist, title);
  return rec ? (rec.overrides as CuratorTrackOverrides) : null;
}

function sanitizeOverridePatch(patch: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === null) continue;
    if (typeof v === 'string') {
      const trimmed = v.trim();
      if (!trimmed) continue;
      out[k] = trimmed;
    } else if (typeof v === 'number') {
      if (!Number.isFinite(v)) continue;
      out[k] = v;
    } else if (Array.isArray(v)) {
      if (v.length === 0) continue;
      out[k] = v;
    } else if (typeof v === 'object') {
      out[k] = v;
    }
  }
  return out;
}

function recordHistory(params: {
  overrideId: number | null;
  entityType: CuratorEntityType;
  entityKey: string;
  displayName: string;
  action: CuratorHistoryEntry['action'];
  prevOverrides: Record<string, any>;
  nextOverrides: Record<string, any>;
  curatorNote?: string;
  actor?: string;
}) {
  db.prepare(`
    INSERT INTO curator_override_history (
      override_id, entity_type, entity_key, display_name, action,
      previous_overrides_json, new_overrides_json, curator_note, actor
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.overrideId,
    params.entityType,
    params.entityKey,
    params.displayName,
    params.action,
    JSON.stringify(params.prevOverrides),
    JSON.stringify(params.nextOverrides),
    params.curatorNote || '',
    params.actor || 'curator'
  );
}

export function upsertCuratorOverride(params: {
  entityType: CuratorEntityType;
  entityKey: string;
  displayName: string;
  artistName?: string;
  albumName?: string;
  externalIds?: CuratorExternalIds;
  overrides: Record<string, any>;
  priorityFields?: string[];
  replaceAllFields?: boolean;
  isLocked?: boolean;
  curatorNote?: string;
  actor?: string;
}): CuratorOverrideRecord | null {
  const key = params.entityKey.trim().toLowerCase();
  if (!key) throw new Error('Missing entity key');

  const existing = db
    .query('SELECT * FROM curator_overrides WHERE entity_type = ? AND entity_key = ?')
    .get(params.entityType, key) as any;

  const prevOverrides = existing ? safeParseJsonObj(existing.overrides_json) : {};
  const cleanedIncoming = sanitizeOverridePatch(params.overrides);

  let nextOverrides: Record<string, any>;
  if (params.replaceAllFields) {
    nextOverrides = cleanedIncoming;
  } else {
    nextOverrides = { ...prevOverrides };
    for (const [k, v] of Object.entries(params.overrides)) {
      const shouldRemove =
        v === null ||
        v === undefined ||
        (typeof v === 'string' && v.trim() === '') ||
        (Array.isArray(v) && v.length === 0);
      if (shouldRemove) {
        delete nextOverrides[k];
      } else {
        nextOverrides[k] = cleanedIncoming[k] ?? v;
      }
    }
  }

  // If no overridden fields remain, reset the row cleanly while recording history
  if (Object.keys(nextOverrides).length === 0) {
    if (existing) {
      db.prepare('DELETE FROM curator_overrides WHERE id = ?').run(existing.id);
      recordHistory({
        overrideId: Number(existing.id),
        entityType: params.entityType,
        entityKey: key,
        displayName: params.displayName || existing.display_name,
        action: 'reset_all',
        prevOverrides,
        nextOverrides: {},
        curatorNote: params.curatorNote,
        actor: params.actor,
      });
    }
    invalidateCuratorCache();
    return null;
  }

  const mergedExtIds: CuratorExternalIds = {
    ...(existing ? safeParseJsonObj(existing.external_ids_json) : {}),
    ...(params.externalIds || {}),
  };

  const displayName = (params.displayName || existing?.display_name || key).trim();
  const artistName = (params.artistName ?? existing?.artist_name ?? '').trim();
  const albumName = (params.albumName ?? existing?.album_name ?? '').trim();
  const curatorNote = params.curatorNote ?? existing?.curator_note ?? '';
  const isLocked = params.isLocked !== undefined ? (params.isLocked ? 1 : 0) : (existing?.is_locked ?? 0);
  const existingPriorityFields = existing ? safeParseStringList(existing.priority_fields_json) : [];
  const rawPriorityFields = params.priorityFields !== undefined ? params.priorityFields : existingPriorityFields;
  const activeFieldKeys = new Set(Object.keys(nextOverrides));
  const nextPriorityFields = Array.from(
    new Set(rawPriorityFields.filter(f => f === '*' || activeFieldKeys.has(f)))
  );
  const actor = params.actor || 'curator';
  const manCode = computeManCode(params.entityType, key);

  registerManEntity({
    entityType: params.entityType,
    entityKey: key,
    displayName,
    artistName,
    albumName,
    externalIds: mergedExtIds,
  });

  if (existing) {
    db.prepare(`
      UPDATE curator_overrides
      SET man_code = ?,
          display_name = ?,
          artist_name = ?,
          album_name = ?,
          external_ids_json = ?,
          overrides_json = ?,
          priority_fields_json = ?,
          is_locked = ?,
          curator_note = ?,
          updated_by = ?,
          updated_at = datetime('now')
      WHERE id = ?
    `).run(
      manCode,
      displayName,
      artistName,
      albumName,
      JSON.stringify(mergedExtIds),
      JSON.stringify(nextOverrides),
      JSON.stringify(nextPriorityFields),
      isLocked,
      curatorNote,
      actor,
      existing.id
    );

    recordHistory({
      overrideId: Number(existing.id),
      entityType: params.entityType,
      entityKey: key,
      displayName,
      action: 'update',
      prevOverrides,
      nextOverrides,
      curatorNote,
      actor,
    });
  } else {
    const res = db.prepare(`
      INSERT INTO curator_overrides (
        entity_type, entity_key, man_code, display_name, artist_name, album_name,
        external_ids_json, overrides_json, priority_fields_json, is_locked, curator_note, updated_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      params.entityType,
      key,
      manCode,
      displayName,
      artistName,
      albumName,
      JSON.stringify(mergedExtIds),
      JSON.stringify(nextOverrides),
      JSON.stringify(nextPriorityFields),
      isLocked,
      curatorNote,
      actor
    );

    recordHistory({
      overrideId: Number(res.lastInsertRowid),
      entityType: params.entityType,
      entityKey: key,
      displayName,
      action: 'update',
      prevOverrides: {},
      nextOverrides,
      curatorNote,
      actor,
    });
  }

  invalidateCuratorCache();
  return getCuratorOverride(params.entityType, key);
}

export function resetCuratorOverrideFields(params: {
  entityType: CuratorEntityType;
  entityKey: string;
  fields: string[];
  actor?: string;
}): CuratorOverrideRecord | null {
  const key = params.entityKey.trim().toLowerCase();
  const existing = db
    .query('SELECT * FROM curator_overrides WHERE entity_type = ? AND entity_key = ?')
    .get(params.entityType, key) as any;

  if (!existing) return null;

  const prevOverrides = safeParseJsonObj(existing.overrides_json);
  const nextOverrides = { ...prevOverrides };
  for (const field of params.fields) {
    delete nextOverrides[field];
  }

  if (Object.keys(nextOverrides).length === 0) {
    db.prepare('DELETE FROM curator_overrides WHERE id = ?').run(existing.id);
    recordHistory({
      overrideId: Number(existing.id),
      entityType: params.entityType,
      entityKey: key,
      displayName: String(existing.display_name || key),
      action: 'reset_all',
      prevOverrides,
      nextOverrides: {},
      actor: params.actor,
    });
    invalidateCuratorCache();
    return null;
  }

  db.prepare(`
    UPDATE curator_overrides
    SET overrides_json = ?,
        updated_by = ?,
        updated_at = datetime('now')
    WHERE id = ?
  `).run(JSON.stringify(nextOverrides), params.actor || 'curator', existing.id);

  recordHistory({
    overrideId: Number(existing.id),
    entityType: params.entityType,
    entityKey: key,
    displayName: String(existing.display_name || key),
    action: 'reset_field',
    prevOverrides,
    nextOverrides,
    actor: params.actor,
  });

  invalidateCuratorCache();
  return getCuratorOverride(params.entityType, key);
}

export function resetAllCuratorOverridesForEntity(params: {
  entityType: CuratorEntityType;
  entityKey: string;
  actor?: string;
}): boolean {
  const key = params.entityKey.trim().toLowerCase();
  const existing = db
    .query('SELECT * FROM curator_overrides WHERE entity_type = ? AND entity_key = ?')
    .get(params.entityType, key) as any;

  if (!existing) return false;

  const prevOverrides = safeParseJsonObj(existing.overrides_json);
  db.prepare('DELETE FROM curator_overrides WHERE id = ?').run(existing.id);

  recordHistory({
    overrideId: Number(existing.id),
    entityType: params.entityType,
    entityKey: key,
    displayName: String(existing.display_name || key),
    action: 'reset_all',
    prevOverrides,
    nextOverrides: {},
    actor: params.actor,
  });

  invalidateCuratorCache();
  return true;
}

export function revertCuratorOverrideToHistory(
  historyId: number,
  actor = 'curator'
): { restored: CuratorOverrideRecord | null; entityType: CuratorEntityType; entityKey: string } {
  const entry = db
    .query('SELECT * FROM curator_override_history WHERE id = ?')
    .get(historyId) as any;

  if (!entry) {
    throw new Error(`History snapshot #${historyId} not found`);
  }

  const mapped = mapHistoryRow(entry);
  const targetOverrides = mapped.new_overrides;
  const existing = db
    .query('SELECT * FROM curator_overrides WHERE entity_type = ? AND entity_key = ?')
    .get(mapped.entity_type, mapped.entity_key) as any;

  const currentOverrides = existing ? safeParseJsonObj(existing.overrides_json) : {};

  if (Object.keys(targetOverrides).length === 0) {
    if (existing) {
      db.prepare('DELETE FROM curator_overrides WHERE id = ?').run(existing.id);
    }
    recordHistory({
      overrideId: existing ? Number(existing.id) : null,
      entityType: mapped.entity_type,
      entityKey: mapped.entity_key,
      displayName: mapped.display_name,
      action: 'revert',
      prevOverrides: currentOverrides,
      nextOverrides: {},
      actor,
    });
    invalidateCuratorCache();
    return { restored: null, entityType: mapped.entity_type, entityKey: mapped.entity_key };
  }

  const parts = mapped.entity_key.split(':::');
  const guessedArtist = mapped.entity_type === 'artist' ? mapped.display_name : parts.length > 1 ? parts[0] : '';
  const guessedAlbum = mapped.entity_type === 'album' ? (parts.length > 1 ? parts[1] : parts[0]) : '';

  if (existing) {
    db.prepare(`
      UPDATE curator_overrides
      SET overrides_json = ?,
          updated_by = ?,
          updated_at = datetime('now')
      WHERE id = ?
    `).run(JSON.stringify(targetOverrides), actor, existing.id);

    recordHistory({
      overrideId: Number(existing.id),
      entityType: mapped.entity_type,
      entityKey: mapped.entity_key,
      displayName: mapped.display_name,
      action: 'revert',
      prevOverrides: currentOverrides,
      nextOverrides: targetOverrides,
      actor,
    });
  } else {
    const res = db.prepare(`
      INSERT INTO curator_overrides (
        entity_type, entity_key, man_code, display_name, artist_name, album_name,
        overrides_json, curator_note, updated_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      mapped.entity_type,
      mapped.entity_key,
      computeManCode(mapped.entity_type, mapped.entity_key),
      mapped.display_name || mapped.entity_key,
      guessedArtist,
      guessedAlbum,
      JSON.stringify(targetOverrides),
      mapped.curator_note || '',
      actor
    );

    recordHistory({
      overrideId: Number(res.lastInsertRowid),
      entityType: mapped.entity_type,
      entityKey: mapped.entity_key,
      displayName: mapped.display_name,
      action: 'revert',
      prevOverrides: currentOverrides,
      nextOverrides: targetOverrides,
      actor,
    });
  }

  invalidateCuratorCache();
  return {
    restored: getCuratorOverride(mapped.entity_type, mapped.entity_key),
    entityType: mapped.entity_type,
    entityKey: mapped.entity_key,
  };
}

export function listCuratorHistory(filters?: {
  entityType?: CuratorEntityType;
  entityKey?: string;
  limit?: number;
}): CuratorHistoryEntry[] {
  const limit = Math.min(200, Math.max(1, filters?.limit ?? 40));
  if (filters?.entityType && filters?.entityKey) {
    const rows = db
      .query(
        'SELECT * FROM curator_override_history WHERE entity_type = ? AND entity_key = ? ORDER BY id DESC LIMIT ?'
      )
      .all(filters.entityType, filters.entityKey.trim().toLowerCase(), limit) as any[];
    return rows.map(mapHistoryRow);
  }
  const rows = db
    .query('SELECT * FROM curator_override_history ORDER BY id DESC LIMIT ?')
    .all(limit) as any[];
  return rows.map(mapHistoryRow);
}

export function getCuratorStats() {
  const index = loadIndex();
  const histCountRow = db.query('SELECT COUNT(*) as cnt FROM curator_override_history').get() as any;
  return {
    total: index.all.length,
    artists: index.artists.size,
    albums: index.albums.size,
    tracks: index.tracks.size,
    historyCount: Number(histCountRow?.cnt || 0),
  };
}

export async function saveCuratorMediaUpload(file: File): Promise<{ url: string; filename: string }> {
  const allowedExtByMime: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/avif': 'avif',
  };
  if (file.size > 8 * 1024 * 1024) {
    throw new Error('Image exceeds 8MB limit');
  }
  const mime = (file.type || '').toLowerCase();
  const rawExt = path.extname(file.name || '').replace(/^\./, '').toLowerCase();
  const ext = allowedExtByMime[mime] || (/^(jpg|jpeg|png|webp|gif|avif)$/.test(rawExt) ? rawExt : '');
  if (!ext) {
    throw new Error('Unsupported image format (use PNG, JPG, WebP, GIF, or AVIF)');
  }

  fs.mkdirSync(CURATOR_MEDIA_DIR, { recursive: true });
  const filename = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
  const dest = path.join(CURATOR_MEDIA_DIR, filename);
  const buf = await file.arrayBuffer();
  fs.writeFileSync(dest, Buffer.from(buf));

  return {
    filename,
    url: `/api/media/curator/${filename}`,
  };
}

export function serveCuratorMedia(filename: string): Response | null {
  if (!/^[a-zA-Z0-9._-]+$/.test(filename)) return null;
  const fullPath = path.join(CURATOR_MEDIA_DIR, filename);
  if (!fs.existsSync(fullPath)) return null;
  const file = Bun.file(fullPath);
  return new Response(file, {
    headers: {
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

// ============================================================================
// Platform-Wide Override Appliers (Server & Shared Endpoints)
// ============================================================================

export function applyArtistProfileOverride(profile: ArtistProfileData): ArtistProfileData {
  const rec = findArtistOverrideRecord(profile.name);
  if (!rec) return profile;
  const ov = rec.overrides as CuratorArtistOverrides;

  const socials = [...profile.socials];
  const upsertSocial = (platform: ArtistSocialLink['platform'], label: string, url?: string) => {
    if (!url) return;
    const idx = socials.findIndex(s => s.platform === platform);
    if (idx >= 0) socials[idx] = { platform, label, url };
    else socials.unshift({ platform, label, url });
  };

  upsertSocial('rym', 'RateYourMusic', ov.rymUrl);
  upsertSocial('wikipedia', 'Wikipedia', ov.wikipediaUrl);
  upsertSocial('musicbrainz', 'MusicBrainz', ov.musicbrainzUrl);
  upsertSocial('discogs', 'Discogs', ov.discogsUrl);
  upsertSocial('spotify', 'Spotify', ov.spotifyUrl);
  upsertSocial('bandcamp', 'Bandcamp', ov.bandcampUrl);
  upsertSocial('soundcloud', 'SoundCloud', ov.soundcloudUrl);
  upsertSocial('deezer', 'Deezer', ov.deezerUrl);
  upsertSocial('official', 'Official Site', ov.officialUrl);

  return {
    ...profile,
    name: ov.name || profile.name,
    picture: ov.picture || profile.picture,
    backdropUrl: ov.backdropUrl || ov.picture || profile.backdropUrl,
    bio: ov.bio ?? profile.bio,
    description: ov.description ?? profile.description,
    artistType: ov.artistType ?? profile.artistType,
    disambiguation: ov.disambiguation ?? profile.disambiguation,
    origin: ov.origin ?? profile.origin,
    country: ov.country ?? profile.country,
    yearsActive: ov.yearsActive ?? profile.yearsActive,
    formed: ov.formed ?? profile.formed,
    disbanded: ov.disbanded ?? profile.disbanded,
    realName: ov.realName ?? profile.realName,
    aliases: ov.aliases ?? profile.aliases,
    genres: ov.genres ?? profile.genres,
    styles: ov.styles ?? profile.styles,
    instruments: ov.instruments ?? profile.instruments,
    labels: ov.labels ?? profile.labels,
    influences: ov.influences ?? profile.influences,
    members: ov.members ?? profile.members,
    memberOf: ov.memberOf ?? profile.memberOf,
    relatedArtists: ov.relatedArtists ?? profile.relatedArtists,
    rymUrl: ov.rymUrl ?? profile.rymUrl,
    wikipediaUrl: ov.wikipediaUrl ?? profile.wikipediaUrl,
    musicbrainzUrl: ov.musicbrainzUrl ?? profile.musicbrainzUrl,
    discogsUrl: ov.discogsUrl ?? profile.discogsUrl,
    deezerUrl: ov.deezerUrl ?? profile.deezerUrl,
    priorityAll: Boolean(rec.is_locked),
    priorityFields: rec.priority_fields,
    socials,
  };
}

export function applyDiscoverArtistOverride<T extends { name: string; picture?: string; thumb?: string; albums?: any[] }>(
  details: T
): T {
  const ov = findArtistOverride(details.name);
  const next: any = { ...details };
  if (ov) {
    if (ov.name) next.name = ov.name;
    if (ov.picture) {
      next.picture = ov.picture;
      if ('thumb' in next) next.thumb = ov.picture;
    }
  }
  if (Array.isArray(next.albums)) {
    next.albums = next.albums.map((alb: any) => {
      const aOv = findAlbumOverride(next.name || details.name, alb.title);
      if (!aOv) return alb;
      return {
        ...alb,
        title: aOv.title ?? alb.title,
        artist: aOv.artist ?? alb.artist,
        year: aOv.year ?? alb.year,
        release_date: aOv.release_date ?? alb.release_date,
        record_type: aOv.record_type ?? alb.record_type,
        cover_url: aOv.cover_url ?? alb.cover_url,
        thumb: aOv.cover_url ?? alb.thumb,
      };
    });
  }
  return next as T;
}

export function applyDiscoverSearchOverrides(payload: {
  artists: any[];
  albums: any[];
  tracks: any[];
}) {
  // Two catalogue rows can carry one public id (a Deezer id stamped on both): they open the same page, so list it once
  const seenArtists = new Set<string>();
  const artists = payload.artists.filter(a => {
    const id = a?.id === undefined || a?.id === null ? '' : String(a.id);
    if (!id) return true;
    if (seenArtists.has(id)) return false;
    seenArtists.add(id);
    return true;
  });
  return {
    artists: artists.map(a => {
      const ov = findArtistOverride(a.name);
      if (!ov) return a;
      return {
        ...a,
        name: ov.name ?? a.name,
        thumb: ov.picture ?? a.thumb,
      };
    }),
    albums: payload.albums.map(al => {
      const ov = findAlbumOverride(al.artist, al.title);
      if (!ov) return al;
      return {
        ...al,
        title: ov.title ?? al.title,
        artist: ov.artist ?? al.artist,
        year: ov.year ?? al.year,
        thumb: ov.cover_url ?? al.thumb,
      };
    }),
    tracks: payload.tracks.map(tr => {
      const trOv = findTrackOverride(tr.artist, tr.title);
      const albOv = findAlbumOverride(trOv?.artist || tr.artist, trOv?.album || tr.album);
      if (!trOv && !albOv) return tr;
      return {
        ...tr,
        title: trOv?.title ?? tr.title,
        artist: trOv?.artist ?? tr.artist,
        album: trOv?.album ?? albOv?.title ?? tr.album,
        year: trOv?.year ?? albOv?.year ?? tr.year,
        duration: trOv?.len ?? tr.duration,
        isrc: trOv?.isrc ?? tr.isrc,
        cover: trOv?.cover_url ?? albOv?.cover_url ?? tr.cover,
      };
    }),
  };
}

export function applySuggestedProjectsOverrides(artistName: string, projects: any[]): any[] {
  return projects.map(p => {
    const ov = findAlbumOverride(p.artist || artistName, p.title);
    if (!ov) return p;
    return {
      ...p,
      title: ov.title ?? p.title,
      artist: ov.artist ?? p.artist,
      year: ov.year ?? p.year,
      release_date: ov.release_date ?? p.release_date,
      record_type: ov.record_type ?? p.record_type,
      cover_url: ov.cover_url ?? p.cover_url,
      thumb: ov.cover_url ?? p.thumb,
    };
  });
}

export function applyTrackObjectOverride<T extends Record<string, any>>(
  track: T,
  fallbackArtist?: string,
  fallbackAlbum?: string
): T {
  const title = track.title ?? track.t ?? '';
  const artist = track.artist ?? track.a ?? fallbackArtist ?? '';
  const album = track.album ?? track.al ?? fallbackAlbum ?? '';
  const trOv = findTrackOverride(artist, title);
  const albOv = findAlbumOverride(trOv?.artist || artist, trOv?.album || album);
  if (!trOv && !albOv) return track;

  const next: any = { ...track };
  if ('title' in next && trOv?.title) next.title = trOv.title;
  if ('t' in next && trOv?.title) next.t = trOv.title;
  if ('artist' in next && trOv?.artist) next.artist = trOv.artist;
  if ('a' in next && trOv?.artist) next.a = trOv.artist;
  if ('album' in next && (trOv?.album || albOv?.title)) next.album = trOv?.album ?? albOv?.title;
  if ('al' in next && (trOv?.album || albOv?.title)) next.al = trOv?.album ?? albOv?.title;
  if ('year' in next && (trOv?.year !== undefined || albOv?.year !== undefined)) next.year = trOv?.year ?? albOv?.year;
  if ('y' in next && (trOv?.year !== undefined || albOv?.year !== undefined)) next.y = trOv?.year ?? albOv?.year;
  if ('format' in next && (trOv?.format || albOv?.format)) next.format = trOv?.format ?? albOv?.format;
  if ('f' in next && (trOv?.format || albOv?.format)) next.f = trOv?.format ?? albOv?.format;
  if ('catalog_no' in next && (trOv?.catalog_no || albOv?.catalog_no)) next.catalog_no = trOv?.catalog_no ?? albOv?.catalog_no;
  if ('c' in next && (trOv?.catalog_no || albOv?.catalog_no)) next.c = trOv?.catalog_no ?? albOv?.catalog_no;
  if ('barcode' in next && (trOv?.barcode || albOv?.barcode)) next.barcode = trOv?.barcode ?? albOv?.barcode;
  if ('bc' in next && (trOv?.barcode || albOv?.barcode)) next.bc = trOv?.barcode ?? albOv?.barcode;
  if ('isrc' in next && trOv?.isrc) next.isrc = trOv.isrc;
  if ('mbid' in next && trOv?.mbid) next.mbid = trOv.mbid;
  if ('mb' in next && trOv?.mbid) next.mb = trOv.mbid;
  if ('length' in next && trOv?.len !== undefined) next.length = trOv.len;
  if ('len' in next && trOv?.len !== undefined) next.len = trOv.len;
  if ('bpm' in next && trOv?.bpm !== undefined) next.bpm = trOv.bpm;
  if ('key' in next && trOv?.key) next.key = trOv.key;
  if ('cover_url' in next && (trOv?.cover_url || albOv?.cover_url)) next.cover_url = trOv?.cover_url ?? albOv?.cover_url;
  if ('cover' in next && (trOv?.cover_url || albOv?.cover_url)) next.cover = trOv?.cover_url ?? albOv?.cover_url;
  return next as T;
}

export function applyReleaseDetailOverride<T extends Record<string, any>>(release: T): T {
  const albOv = findAlbumOverride(release.artist, release.title);
  const next: any = { ...release };
  if (albOv) {
    if (albOv.title) next.title = albOv.title;
    if (albOv.artist) next.artist = albOv.artist;
    if (albOv.year !== undefined) next.year = albOv.year;
    if (albOv.format) next.format = albOv.format;
    if (albOv.catalog_no) next.catalog_no = albOv.catalog_no;
    if (albOv.barcode) next.barcode = albOv.barcode;
    if (albOv.label) next.label = albOv.label;
    if (albOv.cover_url) {
      next.cover_url = albOv.cover_url;
      if ('thumb' in next) next.thumb = albOv.cover_url;
      if ('cover_image' in next) next.cover_image = albOv.cover_url;
    }
  }
  if (Array.isArray(next.tracks)) {
    next.tracks = next.tracks.map((tr: any) =>
      applyTrackObjectOverride(tr, next.artist, next.title)
    );
  }
  return next as T;
}

export function applySearchReleasesOverrides(releases: any[]): any[] {
  return releases.map(r => {
    const ov = findAlbumOverride(r.artist, r.title);
    if (!ov) return r;
    return {
      ...r,
      title: ov.title ?? r.title,
      artist: ov.artist ?? r.artist,
      year: ov.year ?? r.year,
      format: ov.format ?? r.format,
      catalog_no: ov.catalog_no ?? r.catalog_no,
      barcode: ov.barcode ?? r.barcode,
      label: ov.label ?? r.label,
      cover_url: ov.cover_url ?? r.cover_url,
      thumb: ov.cover_url ?? r.thumb,
      cover_image: ov.cover_url ?? r.cover_image,
    };
  });
}

export function applyHybridSearchOverrides(response: any) {
  if (!response || typeof response !== 'object') return response;
  return {
    ...response,
    artists: Array.isArray(response.artists)
      ? response.artists.map((a: any) => {
          const ov = findArtistOverride(a.name);
          if (!ov) return a;
          return {
            ...a,
            name: ov.name ?? a.name,
            thumb: ov.picture ?? a.thumb,
            cover_image: ov.picture ?? a.cover_image,
          };
        })
      : response.artists,
    albums: Array.isArray(response.albums)
      ? applySearchReleasesOverrides(response.albums)
      : response.albums,
    tracks: Array.isArray(response.tracks)
      ? response.tracks.map((tr: any) => applyTrackObjectOverride(tr))
      : response.tracks,
  };
}

function isPriorityField(rec: CuratorOverrideRecord | null, field: string): boolean {
  if (!rec) return false;
  return rec.is_locked || rec.priority_fields.includes('*') || rec.priority_fields.includes(field);
}

function applyPriorityTrackOverride(
  track: TrackRecord,
  fallbackArtist?: string,
  fallbackAlbum?: string
): TrackRecord {
  const artist = track.a || fallbackArtist || '';
  const album = track.al || fallbackAlbum || '';
  const trRec = findTrackOverrideRecord(artist, track.t);
  const albRec = findAlbumOverrideRecord((trRec?.overrides?.artist as string | undefined) || artist, (trRec?.overrides?.album as string | undefined) || album);
  if (!trRec && !albRec) return track;

  const userEdited = new Set(track.user_edited_fields || []);
  const next: TrackRecord = { ...track };
  const trOv = (trRec?.overrides || {}) as CuratorTrackOverrides;
  const albOv = (albRec?.overrides || {}) as CuratorAlbumOverrides;

  // Priority curator overrides apply on un-user-edited fields OR forced priority metadata (like cover images/title/etc.)
  const canApplyTrack = (ovField: string, userField: string) =>
    isPriorityField(trRec, ovField) && !userEdited.has(userField);
  const canApplyAlbumCoverOrMeta = (albField: string, userField: string) =>
    isPriorityField(albRec, albField) && !userEdited.has(userField);

  if (trOv.title && canApplyTrack('title', 't')) next.t = trOv.title;
  if (trOv.artist && canApplyTrack('artist', 'a')) next.a = trOv.artist;
  if (trOv.album && canApplyTrack('album', 'al')) next.al = trOv.album;
  else if (albOv.title && canApplyAlbumCoverOrMeta('title', 'al')) next.al = albOv.title;
  if (trOv.year !== undefined && canApplyTrack('year', 'y')) next.y = trOv.year;
  else if (albOv.year !== undefined && canApplyAlbumCoverOrMeta('year', 'y')) next.y = albOv.year;
  if (trOv.format && canApplyTrack('format', 'f')) next.f = trOv.format;
  else if (albOv.format && canApplyAlbumCoverOrMeta('format', 'f')) next.f = albOv.format;
  if (trOv.catalog_no && canApplyTrack('catalog_no', 'c')) next.c = trOv.catalog_no;
  else if (albOv.catalog_no && canApplyAlbumCoverOrMeta('catalog_no', 'c')) next.c = albOv.catalog_no;
  if (trOv.barcode && canApplyTrack('barcode', 'bc')) next.bc = trOv.barcode;
  else if (albOv.barcode && canApplyAlbumCoverOrMeta('barcode', 'bc')) next.bc = albOv.barcode;
  if (trOv.isrc && canApplyTrack('isrc', 'isrc')) next.isrc = trOv.isrc;
  if (trOv.mbid && canApplyTrack('mbid', 'mb')) next.mb = trOv.mbid;
  if (trOv.len !== undefined && canApplyTrack('len', 'len')) next.len = trOv.len;
  if (trOv.bpm !== undefined && canApplyTrack('bpm', 'bpm')) next.bpm = trOv.bpm;
  if (trOv.key && canApplyTrack('key', 'key')) next.key = trOv.key;
  if (trOv.cover_url && canApplyTrack('cover_url', 'cover_url')) next.cover_url = trOv.cover_url;
  else if (albOv.cover_url && canApplyAlbumCoverOrMeta('cover_url', 'cover_url')) next.cover_url = albOv.cover_url;

  return next;
}

function applyNodeOverridesRecursive(node: NodeRecord, parentArtistName?: string): NodeRecord {
  const effectiveArtist = node.type === 'Artist' ? node.name : parentArtistName;
  const userEdited = new Set(node.user_edited_fields || []);

  let nextName = node.name;
  let nextCover = node.cover_url;

  // Library items only receive Curator Priority overrides (standard curator edits apply on initial pull/search and yield to user edits)
  if (node.type === 'Artist') {
    const aRec = findArtistOverrideRecord(node.name);
    if (aRec) {
      const aOv = aRec.overrides as CuratorArtistOverrides;
      if (aOv.name && isPriorityField(aRec, 'name') && !userEdited.has('name')) nextName = aOv.name;
      if (aOv.picture && isPriorityField(aRec, 'picture') && !userEdited.has('cover_url')) nextCover = aOv.picture;
    }
  } else if (node.type === 'Album') {
    const inferredArtist =
      parentArtistName ||
      node.tracks?.[0]?.a ||
      undefined;
    const albRec = findAlbumOverrideRecord(inferredArtist, node.name);
    if (albRec) {
      const albOv = albRec.overrides as CuratorAlbumOverrides;
      if (albOv.title && isPriorityField(albRec, 'title') && !userEdited.has('name')) nextName = albOv.title;
      if (albOv.cover_url && isPriorityField(albRec, 'cover_url') && !userEdited.has('cover_url')) nextCover = albOv.cover_url;
    }
  }

  const nextTracks: TrackRecord[] | undefined = node.tracks
    ? node.tracks.map(tr => applyPriorityTrackOverride(tr, effectiveArtist, node.type === 'Album' ? node.name : undefined))
    : undefined;

  const nextChildren: NodeRecord[] | undefined = node.children
    ? node.children.map(child => applyNodeOverridesRecursive(child, effectiveArtist))
    : undefined;

  return {
    ...node,
    name: nextName,
    cover_url: nextCover,
    ...(nextTracks ? { tracks: nextTracks } : {}),
    ...(nextChildren ? { children: nextChildren } : {}),
  };
}

export function applyTreeOverrides(tree: NodeRecord[]): NodeRecord[] {
  const index = loadIndex();
  if (index.all.length === 0) return tree;
  return tree.map(node => applyNodeOverridesRecursive(node));
}
