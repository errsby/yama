/**
 * Storage & Auth Repository Contracts for FMSort.
 *
 * Isolates database engine details (SQLite + FTS5 today vs PostgreSQL + tsvector / S3 tomorrow)
 * behind narrow, typed interfaces so routes and business logic stay portable across backends.
 */
import type { ArtistProfileData } from '../../src/services/artistProfileShared';
import type { UserRole } from '../../src/services/roles';
import type { CatalogProviderMode } from '../catalogSchema';
import type { NodeRecord, TrackRecord } from '../db';
import type {
  CuratorEntityType,
  CuratorHistoryEntry,
  CuratorOverrideRecord,
} from '../../src/services/curatorTypes';

export type { UserRole };

export interface RequestUserContext {
  userId: string;
  role: UserRole;
  email: string;
  displayName: string;
  authenticated: boolean;
}

export interface LibraryStore {
  getFullTree(userId?: string): NodeRecord[];
  getAllTracks(userId?: string): TrackRecord[];
  getSetting(key: string, userId?: string): string | null;
  setSetting(key: string, value: string, userId?: string): void;
}

export interface CatalogSearchResponse {
  artists: any[];
  albums: any[];
  tracks: any[];
  elapsedMs: number;
}

export interface CatalogStore {
  init(): void;
  getProviderMode(): CatalogProviderMode;
  setProviderMode(mode: CatalogProviderMode): CatalogProviderMode;
  searchLocal(rawQuery: string, limitPerType?: number): CatalogSearchResponse;
  getArtistProfile(artistName: string): ArtistProfileData | null;
  harvestArtistProfile(profile: ArtistProfileData, source?: string): void;
  seedFromLibrary(): { artistsAdded: number; albumsAdded: number; tracksAdded: number; durationMs: number };
  ingestDumpRecords(records: any[], sourceLabel?: string): { added: number; updated: number; durationMs: number };
  rebuildSearchIndex(): { durationMs: number };
}

export interface ResolvedManRecord {
  man_code: string;
  entityType: CuratorEntityType;
  entityKey: string;
  displayName: string;
  artistName: string;
  albumName: string;
}

export interface CuratorStore {
  getOverride(entityType: CuratorEntityType, entityKey: string): CuratorOverrideRecord | null;
  listOverrides(filter?: { type?: CuratorEntityType | 'all'; q?: string }): CuratorOverrideRecord[];
  upsertOverride(params: {
    entityType: CuratorEntityType;
    entityKey: string;
    displayName: string;
    artistName?: string;
    albumName?: string;
    overrides: Record<string, any>;
    priorityFields?: string[];
    replaceAllFields?: boolean;
    curatorNote?: string;
    isLocked?: boolean;
    actor?: string;
  }): CuratorOverrideRecord | null;
  resetFields(entityType: CuratorEntityType, entityKey: string, fields: string[], actor?: string): CuratorOverrideRecord | null;
  resetAll(entityType: CuratorEntityType, entityKey: string, actor?: string): boolean;
  revertToHistory(
    historyId: number,
    actor?: string
  ): { restored: CuratorOverrideRecord | null; entityType: CuratorEntityType; entityKey: string };
  listHistory(filters?: { entityType?: CuratorEntityType; entityKey?: string; limit?: number }): CuratorHistoryEntry[];
  resolveMan(manCode: string): ResolvedManRecord | null;
}

export interface MediaStore {
  saveUpload(file: File): Promise<{ url: string; filename: string }>;
  readUpload(filename: string): { bytes: Uint8Array; contentType: string } | null;
}
