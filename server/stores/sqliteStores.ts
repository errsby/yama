/**
 * SQLite + Local Disk Adapters implementing LibraryStore, CatalogStore, CuratorStore, MediaStore.
 * When migrating to PostgreSQL / S3, swap these adapters cleanly without touching HTTP route handlers.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_USER_ID,
  db as libraryDb,
  getAllTracks,
  getFullTree,
  getUserSetting,
  setUserSetting,
} from '../db';
import {
  getCatalogArtistProfile,
  getCatalogProviderMode,
  harvestArtistProfileIntoCatalog,
  ingestCatalogDumpRecords,
  initCatalogDb,
  rebuildCatalogFtsIndex,
  searchCatalogLocal,
  seedCatalogFromLibrary,
  setCatalogProviderMode,
} from '../catalogDb';
import {
  CURATOR_MEDIA_DIR,
  getCuratorOverride,
  listCuratorHistory,
  listCuratorOverrides,
  resetAllCuratorOverridesForEntity,
  resetCuratorOverrideFields,
  resolveManCode,
  revertCuratorOverrideToHistory,
  saveCuratorMediaUpload,
  upsertCuratorOverride,
} from '../curatorOverrides';
import type { SessionQueryRunner } from '../authContext';
import type { CatalogStore, CuratorStore, LibraryStore, MediaStore } from './types';

const SESSION_TOUCH_MS = 5 * 60 * 1000;

export const sqliteSessionStore: SessionQueryRunner = {
  getSessionUser(tokenHash: string) {
    const row = libraryDb
      .query(`
        SELECT s.user_id, s.expires_at, s.last_seen_at, u.email, u.display_name, u.role
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND u.status = 'active'
        LIMIT 1
      `)
      .get(tokenHash) as any;
    if (!row) return null;
    // Coarse on purpose: this runs on every request
    if (!(Date.parse(row.last_seen_at || '') > Date.now() - SESSION_TOUCH_MS)) {
      libraryDb
        .prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?')
        .run(new Date().toISOString(), tokenHash);
    }
    return row;
  },
};

export const sqliteLibraryStore: LibraryStore = {
  getFullTree(userId = DEFAULT_USER_ID) {
    return getFullTree(userId);
  },
  getAllTracks(userId = DEFAULT_USER_ID) {
    return getAllTracks(userId);
  },
  getSetting(key: string, userId = DEFAULT_USER_ID) {
    return getUserSetting(userId, key);
  },
  setSetting(key: string, value: string, userId = DEFAULT_USER_ID) {
    setUserSetting(userId, key, value);
  },
};

export const sqliteCatalogStore: CatalogStore = {
  init: initCatalogDb,
  getProviderMode: getCatalogProviderMode,
  setProviderMode: setCatalogProviderMode,
  searchLocal: searchCatalogLocal,
  getArtistProfile: getCatalogArtistProfile,
  harvestArtistProfile: harvestArtistProfileIntoCatalog,
  seedFromLibrary: seedCatalogFromLibrary,
  ingestDumpRecords: ingestCatalogDumpRecords,
  rebuildSearchIndex: rebuildCatalogFtsIndex,
};

export const sqliteCuratorStore: CuratorStore = {
  getOverride: getCuratorOverride,
  listOverrides: listCuratorOverrides,
  upsertOverride: upsertCuratorOverride,
  resetFields: (entityType, entityKey, fields, actor) =>
    resetCuratorOverrideFields({ entityType, entityKey, fields, actor }),
  resetAll: (entityType, entityKey, actor) =>
    resetAllCuratorOverridesForEntity({ entityType, entityKey, actor }),
  revertToHistory: revertCuratorOverrideToHistory,
  listHistory: listCuratorHistory,
  resolveMan: resolveManCode,
};

const EXT_CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};

export const localDiskMediaStore: MediaStore = {
  saveUpload: saveCuratorMediaUpload,
  readUpload(filename: string) {
    if (!/^[a-zA-Z0-9._-]+$/.test(filename)) return null;
    const fullPath = path.join(CURATOR_MEDIA_DIR, filename);
    if (!fs.existsSync(fullPath)) return null;
    const ext = path.extname(filename).toLowerCase();
    return {
      bytes: new Uint8Array(fs.readFileSync(fullPath)),
      contentType: EXT_CONTENT_TYPES[ext] || 'application/octet-stream',
    };
  },
};
