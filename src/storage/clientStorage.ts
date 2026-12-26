import type { DidYouKnowStats, LibraryNode, RateScale, Track } from '../types';
import {
  SYSTEM_FOLDER_ID,
  SYSTEM_FOLDER_NAME,
  SYSTEM_RECENTLY_PLAYED_ID,
  SYSTEM_RECENTLY_PLAYED_NAME,
  isSystemNode,
} from '../types';
import { DEFAULT_SEED_DATA } from './defaultSeed';
import { isRootDestination, TRACK_NEEDS_CRATE } from '../services/destinations';

const DB_NAME = 'fmsort_library_db';
const DB_VERSION = 1;

interface StoredNode {
  id: string;
  parent_id: string | null;
  type: string;
  name: string;
  sort_order: number;
  cover_url?: string;
  category?: string;
  rating?: number | null;
  review_notes?: string;
  review_tags?: string[];
  review_criteria?: Record<string, number>;
  rated_at?: string | null;
  created_at?: string;
}

interface StoredTrack {
  id: number;
  node_id: string;
  title: string;
  artist: string;
  album: string;
  year?: number;
  format?: string;
  catalog_no?: string;
  barcode?: string;
  mbid?: string;
  isrc?: string;
  length?: number;
  bpm?: number;
  key?: string;
  sort_order?: number;
  cover_url?: string;
  rating?: number | null;
  review_notes?: string;
  review_tags?: string[];
  is_pick?: boolean;
  rated_at?: string | null;
  played_at?: number | null;
  created_at?: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function getDb(): Promise<IDBDatabase> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('IndexedDB not supported in non-browser environment'));
  }

  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (e) => {
        const db = (e.target as IDBOpenDBRequest).result;
        if (!db.objectStoreNames.contains('nodes')) {
          const nodeStore = db.createObjectStore('nodes', { keyPath: 'id' });
          nodeStore.createIndex('parent_id', 'parent_id', { unique: false });
        }
        if (!db.objectStoreNames.contains('tracks')) {
          const trackStore = db.createObjectStore('tracks', { keyPath: 'id' });
          trackStore.createIndex('node_id', 'node_id', { unique: false });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  return dbPromise;
}

interface StorageTxStores {
  nodes: IDBObjectStore;
  tracks: IDBObjectStore;
  settings: IDBObjectStore;
  [key: string]: IDBObjectStore;
}

async function runTx<T>(
  storeNames: string | string[],
  mode: IDBTransactionMode,
  callback: (stores: StorageTxStores) => Promise<T> | T
): Promise<T> {
  const db = await getDb();
  const tx = db.transaction(storeNames, mode);
  const names = Array.isArray(storeNames) ? storeNames : [storeNames];
  const stores = {} as StorageTxStores;
  for (const name of names) {
    stores[name] = tx.objectStore(name);
  }

  return new Promise<T>((resolve, reject) => {
    let result: T;
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);

    Promise.resolve(callback(stores))
      .then((res) => {
        result = res;
      })
      .catch((err) => {
        tx.abort();
        reject(err);
      });
  });
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// Convert StoredTrack to App Track model
function mapStoredTrack(st: StoredTrack): Track {
  return {
    id: st.id,
    node_id: st.node_id,
    t: st.title,
    a: st.artist,
    al: st.album,
    y: st.year || 0,
    f: st.format || 'Digital',
    c: st.catalog_no || '—',
    bc: st.barcode || '—',
    mb: st.mbid || '',
    isrc: st.isrc || '',
    len: st.length || 0,
    bpm: st.bpm || 0,
    key: st.key || '',
    sort_order: st.sort_order || 0,
    cover_url: st.cover_url || '',
    rating: st.rating !== undefined && st.rating !== null ? Number(st.rating) : null,
    review_notes: st.review_notes || '',
    review_tags: Array.isArray(st.review_tags) ? st.review_tags : [],
    is_pick: Boolean(st.is_pick),
    rated_at: st.rated_at || null,
    created_at: st.created_at,
    played_at: st.played_at ?? null,
  };
}

// Seed Initial Library if Empty
async function ensureSeedData() {
  const [allNodes, seedSetting] = await runTx(['nodes', 'settings'], 'readonly', async (stores) => {
    const nodes = (await reqToPromise(stores.nodes.getAll())) as StoredNode[];
    const seeded = (await reqToPromise(stores.settings.get('seed_initialized'))) as { value: string } | undefined;
    return [nodes, seeded];
  });

  const hasNonSystemNodes = allNodes.some(n => !isSystemNode(n.id));
  if (seedSetting?.value === 'true' || hasNonSystemNodes) {
    return;
  }

  await runTx(['nodes', 'tracks', 'settings'], 'readwrite', async (stores) => {
    for (const n of DEFAULT_SEED_DATA.nodes) {
      stores.nodes.put(n);
    }
    for (const t of DEFAULT_SEED_DATA.tracks) {
      stores.tracks.put({
        id: t.id,
        node_id: t.node_id,
        title: t.t,
        artist: t.a,
        album: t.al,
        year: t.y,
        format: t.f,
        catalog_no: t.c,
        barcode: t.bc,
        mbid: t.mb,
        isrc: t.isrc,
        length: t.len,
        bpm: t.bpm,
        key: t.key,
        sort_order: t.sort_order,
        cover_url: t.cover_url,
      });
    }
    stores.settings.put({ key: 'seed_initialized', value: 'true' });
    const existingStatus = await reqToPromise(stores.settings.get('status_enabled'));
    if (!existingStatus) stores.settings.put({ key: 'status_enabled', value: 'false' });
    const existingFolders = await reqToPromise(stores.settings.get('completion_folder_ids'));
    if (!existingFolders) stores.settings.put({ key: 'completion_folder_ids', value: '[]' });
    const existingCompleted = await reqToPromise(stores.settings.get('completed_album_keys'));
    if (!existingCompleted) stores.settings.put({ key: 'completed_album_keys', value: '[]' });
  });
}

// Public Storage Adapter Operations

export async function clientFetchTree(): Promise<LibraryNode[]> {
  await ensureSeedData();

  const [rawNodes, rawTracks] = await runTx(['nodes', 'tracks'], 'readonly', async (stores) => {
    const nodes = await reqToPromise(stores.nodes.getAll());
    const tracks = await reqToPromise(stores.tracks.getAll());
    return [nodes as StoredNode[], tracks as StoredTrack[]];
  });

  const tracksByNode = new Map<string, Track[]>();
  for (const st of rawTracks) {
    if (!tracksByNode.has(st.node_id)) {
      tracksByNode.set(st.node_id, []);
    }
    tracksByNode.get(st.node_id)!.push(mapStoredTrack(st));
  }

  for (const list of tracksByNode.values()) {
    list.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  }

  const nodeMap = new Map<string, LibraryNode>();
  for (const n of rawNodes) {
    nodeMap.set(n.id, {
      id: n.id,
      parent_id: n.parent_id,
      type: n.type,
      name: n.name,
      sort_order: n.sort_order,
      cover_url: n.cover_url,
      category: n.category,
      rating: n.rating !== undefined && n.rating !== null ? Number(n.rating) : null,
      review_notes: n.review_notes || '',
      review_tags: Array.isArray(n.review_tags) ? n.review_tags : [],
      review_criteria: n.review_criteria && typeof n.review_criteria === 'object' ? n.review_criteria : {},
      rated_at: n.rated_at || null,
      created_at: n.created_at,
      children: [],
      tracks: tracksByNode.get(n.id) || [],
    });
  }

  const rootNodes: LibraryNode[] = [];
  for (const n of rawNodes) {
    const nodeObj = nodeMap.get(n.id)!;
    if (n.parent_id && nodeMap.has(n.parent_id)) {
      nodeMap.get(n.parent_id)!.children.push(nodeObj);
    } else {
      rootNodes.push(nodeObj);
    }
  }

  const sortRecursive = (list: LibraryNode[]) => {
    list.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.name.localeCompare(b.name));
    for (const item of list) {
      if (item.children && item.children.length > 0) {
        sortRecursive(item.children);
      }
    }
  };

  sortRecursive(rootNodes);
  return rootNodes;
}

export async function clientCreateNode(data: {
  parent_id: string | null;
  type: string;
  name: string;
  sort_order?: number;
  cover_url?: string;
  category?: string;
  rating?: number | null;
  review_notes?: string;
  review_tags?: string[];
  review_criteria?: Record<string, number>;
  rated_at?: string | null;
}): Promise<LibraryNode> {
  const id = 'n_' + Math.random().toString(36).substring(2, 9);
  const newNode: StoredNode = {
    id,
    parent_id: data.parent_id,
    type: data.type,
    name: data.name,
    sort_order: data.sort_order ?? 0,
    cover_url: data.cover_url || '',
    category: data.category,
    rating: data.rating !== undefined ? data.rating : null,
    review_notes: data.review_notes || '',
    review_tags: data.review_tags || [],
    review_criteria: data.review_criteria || {},
    rated_at: data.rated_at || null,
    created_at: new Date().toISOString(),
  };

  await runTx('nodes', 'readwrite', (stores) => stores.nodes.put(newNode));

  return {
    id,
    parent_id: data.parent_id,
    type: data.type,
    name: data.name,
    sort_order: data.sort_order ?? 0,
    cover_url: data.cover_url,
    category: data.category,
    rating: newNode.rating,
    review_notes: newNode.review_notes,
    review_tags: newNode.review_tags,
    review_criteria: newNode.review_criteria,
    rated_at: newNode.rated_at,
    children: [],
    tracks: [],
  };
}

export async function clientUpdateNode(
  id: string,
  updates: {
    name?: string;
    type?: string;
    parent_id?: string | null;
    sort_order?: number;
    cover_url?: string;
    category?: string | null;
    rating?: number | null;
    review_notes?: string;
    review_tags?: string[];
    review_criteria?: Record<string, number>;
    rated_at?: string | null;
  }
): Promise<void> {
  await runTx('nodes', 'readwrite', async (stores) => {
    const existing = (await reqToPromise(stores.nodes.get(id))) as StoredNode | undefined;
    if (!existing) return;

    if (id === SYSTEM_FOLDER_ID) {
      existing.parent_id = null;
      existing.name = SYSTEM_FOLDER_NAME;
    } else if (id === SYSTEM_RECENTLY_PLAYED_ID) {
      existing.parent_id = null;
      existing.category = undefined;
      if (updates.name !== undefined) existing.name = updates.name;
    } else {
      if (updates.name !== undefined) existing.name = updates.name;
      if (updates.parent_id !== undefined) existing.parent_id = updates.parent_id;
      if (updates.category !== undefined) existing.category = updates.category || undefined;
    }

    if (updates.type !== undefined) existing.type = updates.type;
    if (updates.sort_order !== undefined) existing.sort_order = updates.sort_order;
    if (updates.cover_url !== undefined) existing.cover_url = updates.cover_url;
    if (updates.rating !== undefined) existing.rating = updates.rating;
    if (updates.review_notes !== undefined) existing.review_notes = updates.review_notes;
    if (updates.review_tags !== undefined) existing.review_tags = updates.review_tags;
    if (updates.review_criteria !== undefined) existing.review_criteria = updates.review_criteria;
    if (updates.rated_at !== undefined) existing.rated_at = updates.rated_at;

    stores.nodes.put(existing);
  });
}

/**
 * Ensures system items exist and removes the legacy "System" root folder.
 * System items (Recently Played, …) are rendered in a fixed strip above categories,
 * so the old 'system' container is no longer used. Any children it had are moved to root.
 */
export async function clientEnsureSystemItems(): Promise<void> {
  await ensureSeedData();
  const allNodes = (await runTx('nodes', 'readonly', (stores) => reqToPromise(stores.nodes.getAll()))) as StoredNode[];
  if (allNodes.some(n => n.id === SYSTEM_FOLDER_ID)) {
    await runTx('nodes', 'readwrite', async (stores) => {
      for (const child of allNodes.filter(n => n.parent_id === SYSTEM_FOLDER_ID)) {
        child.parent_id = null;
        stores.nodes.put(child);
      }
      stores.nodes.delete(SYSTEM_FOLDER_ID);
    });
  }
  await clientEnsureRecentlyPlayedFolder();
}

export async function clientEnsureRecentlyPlayedFolder(): Promise<void> {
  const allNodes = (await runTx('nodes', 'readonly', (stores) => reqToPromise(stores.nodes.getAll()))) as StoredNode[];
  const existing = allNodes.find(n => n.id === SYSTEM_RECENTLY_PLAYED_ID);
  if (!existing) {
    const newNode: StoredNode = {
      id: SYSTEM_RECENTLY_PLAYED_ID,
      parent_id: null,
      type: 'Folder',
      name: SYSTEM_RECENTLY_PLAYED_NAME,
      sort_order: -999,
      cover_url: 'https://e-cdns-images.dzcdn.net/images/common/favicon/favicon-32x32.png',
      created_at: new Date().toISOString(),
    };
    await runTx('nodes', 'readwrite', (stores) => stores.nodes.put(newNode));
  } else if (existing.parent_id !== null) {
    existing.parent_id = null;
    await runTx('nodes', 'readwrite', (stores) => stores.nodes.put(existing));
  }
}

export async function clientDeleteNode(id: string): Promise<void> {
  if (id === SYSTEM_FOLDER_ID) {
    throw new Error('Cannot delete inremovable System folder');
  }
  if (id === SYSTEM_RECENTLY_PLAYED_ID) {
    throw new Error('Cannot delete inremovable Recently Played system folder');
  }
  const allNodes = (await runTx('nodes', 'readonly', (stores) => reqToPromise(stores.nodes.getAll()))) as StoredNode[];

  // Collect descendants
  const toDelete = new Set<string>([id]);
  let added = true;
  while (added) {
    added = false;
    for (const n of allNodes) {
      if (n.parent_id && toDelete.has(n.parent_id) && !toDelete.has(n.id)) {
        toDelete.add(n.id);
        added = true;
      }
    }
  }

  await runTx(['nodes', 'tracks'], 'readwrite', async (stores) => {
    // Delete nodes
    for (const nid of toDelete) {
      stores.nodes.delete(nid);
    }
    // Delete associated tracks
    const allTracks = (await reqToPromise(stores.tracks.getAll())) as StoredTrack[];
    for (const t of allTracks) {
      if (toDelete.has(t.node_id)) {
        stores.tracks.delete(t.id);
      }
    }
  });
}

export async function clientCreateTrack(nodeId: string, track: Partial<Track>): Promise<Track> {
  if (nodeId === SYSTEM_RECENTLY_PLAYED_ID) {
    throw new Error('Cannot manually add tracks to Recently Played');
  }
  if (isRootDestination(nodeId)) throw new Error(TRACK_NEEDS_CRATE);
  const allTracks = (await runTx('tracks', 'readonly', (stores) => reqToPromise(stores.tracks.getAll()))) as StoredTrack[];
  const maxId = allTracks.reduce((max, t) => Math.max(max, t.id), 1000);
  const newId = maxId + 1;

  const newStored: StoredTrack = {
    id: newId,
    node_id: nodeId,
    title: track.t || 'Untitled Track',
    artist: track.a || 'Unknown Artist',
    album: track.al || 'Untitled Album',
    year: track.y || undefined,
    format: track.f || 'Digital',
    catalog_no: track.c || '—',
    barcode: track.bc || '—',
    mbid: track.mb || '',
    isrc: track.isrc || '',
    length: track.len || 0,
    bpm: track.bpm || 0,
    key: track.key || '',
    sort_order: track.sort_order ?? allTracks.filter((t) => t.node_id === nodeId).length,
    cover_url: track.cover_url || '',
    rating: track.rating !== undefined ? track.rating : null,
    review_notes: track.review_notes || '',
    review_tags: track.review_tags || [],
    is_pick: Boolean(track.is_pick),
    rated_at: track.rated_at || null,
    created_at: new Date().toISOString(),
  };

  await runTx('tracks', 'readwrite', (stores) => stores.tracks.put(newStored));
  return mapStoredTrack(newStored);
}

export async function clientUpdateTrack(id: number, track: Partial<Track>): Promise<void> {
  await runTx('tracks', 'readwrite', async (stores) => {
    const existing = (await reqToPromise(stores.tracks.get(id))) as StoredTrack | undefined;
    if (!existing || existing.node_id === SYSTEM_RECENTLY_PLAYED_ID) return;

    if (track.t !== undefined) existing.title = track.t;
    if (track.a !== undefined) existing.artist = track.a;
    if (track.al !== undefined) existing.album = track.al;
    if (track.y !== undefined) existing.year = track.y;
    if (track.f !== undefined) existing.format = track.f;
    if (track.c !== undefined) existing.catalog_no = track.c;
    if (track.bc !== undefined) existing.barcode = track.bc;
    if (track.mb !== undefined) existing.mbid = track.mb;
    if (track.isrc !== undefined) existing.isrc = track.isrc;
    if (track.len !== undefined) existing.length = track.len;
    if (track.bpm !== undefined) existing.bpm = track.bpm;
    if (track.key !== undefined) existing.key = track.key;
    if (track.node_id !== undefined) existing.node_id = track.node_id;
    if (track.sort_order !== undefined) existing.sort_order = track.sort_order;
    if (track.cover_url !== undefined) existing.cover_url = track.cover_url;
    if (track.rating !== undefined) existing.rating = track.rating;
    if (track.review_notes !== undefined) existing.review_notes = track.review_notes;
    if (track.review_tags !== undefined) existing.review_tags = track.review_tags;
    if (track.is_pick !== undefined) existing.is_pick = track.is_pick;
    if (track.rated_at !== undefined) existing.rated_at = track.rated_at;

    stores.tracks.put(existing);
  });
}

export async function clientBatchReviewTracks(
  ids: number[],
  updates: {
    rating?: number | null;
    review_notes?: string;
    review_tags?: string[];
    is_pick?: boolean;
    rated_at?: string | null;
  }
): Promise<{ success: boolean; updatedCount: number }> {
  let updatedCount = 0;
  await runTx('tracks', 'readwrite', async (stores) => {
    for (const id of ids) {
      const existing = (await reqToPromise(stores.tracks.get(id))) as StoredTrack | undefined;
      if (!existing || existing.node_id === SYSTEM_RECENTLY_PLAYED_ID) continue;
      if (updates.rating !== undefined) existing.rating = updates.rating;
      if (updates.review_notes !== undefined) existing.review_notes = updates.review_notes;
      if (updates.review_tags !== undefined) existing.review_tags = updates.review_tags;
      if (updates.is_pick !== undefined) existing.is_pick = updates.is_pick;
      if (updates.rated_at !== undefined) existing.rated_at = updates.rated_at;
      stores.tracks.put(existing);
      updatedCount++;
    }
  });
  return { success: true, updatedCount };
}

export async function clientDeleteTrack(id: number): Promise<void> {
  await runTx('tracks', 'readwrite', async (stores) => {
    const existing = (await reqToPromise(stores.tracks.get(id))) as StoredTrack | undefined;
    if (existing?.node_id === SYSTEM_RECENTLY_PLAYED_ID) return;
    stores.tracks.delete(id);
  });
}

export async function clientDeleteTracksBatch(ids: number[]): Promise<void> {
  await runTx('tracks', 'readwrite', async (stores) => {
    for (const id of ids) {
      const existing = (await reqToPromise(stores.tracks.get(id))) as StoredTrack | undefined;
      if (existing?.node_id === SYSTEM_RECENTLY_PLAYED_ID) continue;
      stores.tracks.delete(id);
    }
  });
}

export async function clientMoveTracksBatch(ids: number[], targetNodeId: string): Promise<void> {
  if (targetNodeId === SYSTEM_RECENTLY_PLAYED_ID) {
    throw new Error('Cannot move tracks into Recently Played');
  }
  if (isRootDestination(targetNodeId)) throw new Error(TRACK_NEEDS_CRATE);
  await runTx('tracks', 'readwrite', async (stores) => {
    for (const id of ids) {
      const track = (await reqToPromise(stores.tracks.get(id))) as StoredTrack | undefined;
      if (track && track.node_id !== SYSTEM_RECENTLY_PLAYED_ID) {
        track.node_id = targetNodeId;
        stores.tracks.put(track);
      }
    }
  });
}

export async function clientPasteItems(data: {
  targetNodeId: string;
  trackIds?: number[];
  nodeIds?: string[];
  operation: 'copy' | 'cut';
}): Promise<{
  success: boolean;
  createdTracksCount: number;
  createdNodesCount: number;
  movedCount: number;
  newTrackIds?: number[];
  newNodeIds?: string[];
}> {
  const { targetNodeId, trackIds = [], nodeIds = [], operation } = data;
  if (trackIds.length > 0 && isRootDestination(targetNodeId)) throw new Error(TRACK_NEEDS_CRATE);

  if (operation === 'cut') {
    await runTx(['nodes', 'tracks'], 'readwrite', async (stores) => {
      // Reparent cut nodes
      for (const nid of nodeIds) {
        const node = (await reqToPromise(stores.nodes.get(nid))) as StoredNode | undefined;
        if (node) {
          node.parent_id = targetNodeId;
          stores.nodes.put(node);
        }
      }
      // Move cut tracks
      for (const tid of trackIds) {
        const track = (await reqToPromise(stores.tracks.get(tid))) as StoredTrack | undefined;
        if (track) {
          track.node_id = targetNodeId;
          stores.tracks.put(track);
        }
      }
    });

    return {
      success: true,
      createdTracksCount: 0,
      createdNodesCount: 0,
      movedCount: trackIds.length + nodeIds.length,
    };
  }

  // Operation is 'copy': deep clone nodes & duplicate tracks
  let createdTracksCount = 0;
  let createdNodesCount = 0;
  const newTrackIds: number[] = [];
  const newNodeIds: string[] = [];

  await runTx(['nodes', 'tracks'], 'readwrite', async (stores) => {
    const allTracks = (await reqToPromise(stores.tracks.getAll())) as StoredTrack[];
    let nextTrackId = allTracks.reduce((max, t) => Math.max(max, t.id), 1000) + 1;

    // Clone tracks directly
    for (const tid of trackIds) {
      const orig = (await reqToPromise(stores.tracks.get(tid))) as StoredTrack | undefined;
      if (orig) {
        const cloneId = nextTrackId++;
        const cloned: StoredTrack = {
          ...orig,
          id: cloneId,
          node_id: targetNodeId,
        };
        stores.tracks.put(cloned);
        newTrackIds.push(cloneId);
        createdTracksCount++;
      }
    }

    // Clone nodes recursively
    const allNodes = (await reqToPromise(stores.nodes.getAll())) as StoredNode[];
    const cloneNodeRecursive = async (sourceId: string, parentId: string) => {
      const source = allNodes.find((n) => n.id === sourceId);
      if (!source) return;

      const newId = 'n_' + Math.random().toString(36).substring(2, 9);
      const clonedNode: StoredNode = {
        ...source,
        id: newId,
        parent_id: parentId,
        name: `${source.name} (Copy)`,
      };
      stores.nodes.put(clonedNode);
      newNodeIds.push(newId);
      createdNodesCount++;

      // Clone node's direct tracks
      const nodeTracks = allTracks.filter((t) => t.node_id === sourceId);
      for (const t of nodeTracks) {
        const cloneId = nextTrackId++;
        stores.tracks.put({
          ...t,
          id: cloneId,
          node_id: newId,
        });
        createdTracksCount++;
      }

      // Clone children
      const children = allNodes.filter((n) => n.parent_id === sourceId);
      for (const child of children) {
        await cloneNodeRecursive(child.id, newId);
      }
    };

    for (const nid of nodeIds) {
      await cloneNodeRecursive(nid, targetNodeId);
    }
  });

  return {
    success: true,
    createdTracksCount,
    createdNodesCount,
    movedCount: 0,
    newTrackIds,
    newNodeIds,
  };
}

// Settings & Album Completion + Rate Mode
export async function clientFetchSettings(): Promise<{
  statusEnabled: boolean;
  completionFolderIds: string[];
  completedAlbumKeys: string[];
  rateModeEnabled: boolean;
  rateScale: RateScale;
  rateShowCriteria: boolean;
  rateAutoShowColumns: boolean;
  dykStats?: DidYouKnowStats;
}> {
  await ensureSeedData();

  const settings = await runTx('settings', 'readonly', async (stores) => {
    const sEnabled = (await reqToPromise(stores.settings.get('status_enabled'))) as { value: string } | undefined;
    const fIds = (await reqToPromise(stores.settings.get('completion_folder_ids'))) as { value: string } | undefined;
    const aKeys = (await reqToPromise(stores.settings.get('completed_album_keys'))) as { value: string } | undefined;
    const rEnabled = (await reqToPromise(stores.settings.get('rate_mode_enabled'))) as { value: string } | undefined;
    const rScale = (await reqToPromise(stores.settings.get('rate_scale'))) as { value: string } | undefined;
    const rCriteria = (await reqToPromise(stores.settings.get('rate_show_criteria'))) as { value: string } | undefined;
    const rAutoCols = (await reqToPromise(stores.settings.get('rate_auto_show_columns'))) as { value: string } | undefined;
    const dStats = (await reqToPromise(stores.settings.get('dyk_stats'))) as { value: string } | undefined;

    const parsedScale: RateScale = rScale?.value === '10pt' || rScale?.value === '100pt' ? rScale.value : '5stars';
    let dykStats: DidYouKnowStats | undefined;
    if (dStats?.value) {
      try {
        const parsed = JSON.parse(dStats.value);
        if (parsed && typeof parsed === 'object') {
          dykStats = {
            knewCount: Number(parsed.knewCount) || 0,
            learnedCount: Number(parsed.learnedCount) || 0,
            streak: Number(parsed.streak) || 0,
            bestStreak: Number(parsed.bestStreak) || 0,
            answers: parsed.answers && typeof parsed.answers === 'object' ? parsed.answers : {},
          };
        }
      } catch {}
    }

    return {
      statusEnabled: sEnabled ? sEnabled.value === 'true' : false,
      completionFolderIds: fIds ? JSON.parse(fIds.value || '[]') : [],
      completedAlbumKeys: aKeys ? JSON.parse(aKeys.value || '[]') : [],
      rateModeEnabled: rEnabled ? rEnabled.value !== 'false' : true,
      rateScale: parsedScale,
      rateShowCriteria: rCriteria ? rCriteria.value !== 'false' : true,
      rateAutoShowColumns: rAutoCols ? rAutoCols.value !== 'false' : true,
      dykStats,
    };
  });

  return settings;
}

export async function clientSaveSettings(updates: {
  statusEnabled?: boolean;
  completionFolderIds?: string[];
  completedAlbumKeys?: string[];
  rateModeEnabled?: boolean;
  rateScale?: RateScale;
  rateShowCriteria?: boolean;
  rateAutoShowColumns?: boolean;
  dykStats?: DidYouKnowStats;
}): Promise<{
  statusEnabled: boolean;
  completionFolderIds: string[];
  completedAlbumKeys: string[];
  rateModeEnabled: boolean;
  rateScale: RateScale;
  rateShowCriteria: boolean;
  rateAutoShowColumns: boolean;
  dykStats?: DidYouKnowStats;
}> {
  await runTx('settings', 'readwrite', (stores) => {
    if (updates.statusEnabled !== undefined) {
      stores.settings.put({ key: 'status_enabled', value: String(updates.statusEnabled) });
    }
    if (updates.completionFolderIds !== undefined) {
      stores.settings.put({ key: 'completion_folder_ids', value: JSON.stringify(updates.completionFolderIds) });
    }
    if (updates.completedAlbumKeys !== undefined) {
      stores.settings.put({ key: 'completed_album_keys', value: JSON.stringify(updates.completedAlbumKeys) });
    }
    if (updates.rateModeEnabled !== undefined) {
      stores.settings.put({ key: 'rate_mode_enabled', value: String(updates.rateModeEnabled) });
    }
    if (updates.rateScale !== undefined) {
      stores.settings.put({ key: 'rate_scale', value: updates.rateScale });
    }
    if (updates.rateShowCriteria !== undefined) {
      stores.settings.put({ key: 'rate_show_criteria', value: String(updates.rateShowCriteria) });
    }
    if (updates.rateAutoShowColumns !== undefined) {
      stores.settings.put({ key: 'rate_auto_show_columns', value: String(updates.rateAutoShowColumns) });
    }
    if (updates.dykStats !== undefined) {
      stores.settings.put({ key: 'dyk_stats', value: JSON.stringify(updates.dykStats) });
    }
  });

  return clientFetchSettings();
}

export async function clientToggleAlbumsCompleted(
  keys: string[],
  completed: boolean
): Promise<{ success: boolean; completedAlbumKeys: string[] }> {
  const current = await clientFetchSettings();
  const keySet = new Set(current.completedAlbumKeys);

  for (const k of keys) {
    if (completed) keySet.add(k);
    else keySet.delete(k);
  }

  const updated = Array.from(keySet);
  await clientSaveSettings({ completedAlbumKeys: updated });
  return { success: true, completedAlbumKeys: updated };
}

// Backup Export & Import
export async function clientExportLibrary(): Promise<any> {
  const [nodes, tracks, settings] = await runTx(['nodes', 'tracks', 'settings'], 'readonly', async (stores) => {
    const n = await reqToPromise(stores.nodes.getAll());
    const t = await reqToPromise(stores.tracks.getAll());
    const s = await reqToPromise(stores.settings.getAll());
    return [n, t, s];
  });

  return {
    version: '1.0.0',
    exportedAt: new Date().toISOString(),
    nodes,
    tracks,
    settings,
  };
}

export async function clientImportLibrary(data: any): Promise<{ tree: LibraryNode[] }> {
  if (!data || !Array.isArray(data.nodes) || !Array.isArray(data.tracks)) {
    throw new Error('Invalid library backup file format');
  }

  await runTx(['nodes', 'tracks', 'settings'], 'readwrite', async (stores) => {
    stores.nodes.clear();
    stores.tracks.clear();
    stores.settings.clear();

    for (const n of data.nodes) {
      stores.nodes.put(n);
    }
    for (const t of data.tracks) {
      stores.tracks.put(t);
    }
    if (Array.isArray(data.settings)) {
      for (const s of data.settings) {
        stores.settings.put(s);
      }
    }
    stores.settings.put({ key: 'seed_initialized', value: 'true' });
  });

  const tree = await clientFetchTree();
  return { tree };
}

// ==========================================
// Client-side Album Deduplication & Sync Helpers
// ==========================================

export function normalizeTrackTitle(title: string): string {
  if (!title) return '';
  return title
    .replace(/\s*[\(\[](?:feat\.?|featuring)[^\)\]]*[\)\]]/gi, '')
    .replace(/\s*-\s*(?:feat\.?|featuring).*$/gi, '')
    .replace(/\s*[\(\[](?:(?:\d{4}\s+)?(?:remaster(?:ed)?|digital master|album version|single version|radio edit|edit|mono|stereo|deluxe|bonus|live|expanded)[\s\w\/-]*|(?:\d{4}))[\)\]].*$/i, '')
    .replace(/\s*-\s*(?:(?:\d{4}\s+)?remaster(?:ed)?|digital master|album version|single version|radio edit|edit|mono|stereo).*$/i, '')
    .trim()
    .toLowerCase()
    .replace(/[^\w\s]/g, '')
    .replace(/\s+/g, ' ');
}

export async function clientGetNodeById(id: string): Promise<LibraryNode | null> {
  const [node, tracks] = await runTx(['nodes', 'tracks'], 'readonly', async (stores) => {
    const n = (await reqToPromise(stores.nodes.get(id))) as StoredNode | undefined;
    if (!n) return [undefined, [] as StoredTrack[]];
    const allTracks = (await reqToPromise(stores.tracks.getAll())) as StoredTrack[];
    return [n, allTracks.filter(t => t.node_id === id)];
  });
  if (!node) return null;
  tracks.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.id - b.id);
  return {
    id: node.id,
    parent_id: node.parent_id,
    type: node.type,
    name: node.name,
    sort_order: node.sort_order,
    cover_url: node.cover_url,
    category: node.category,
    rating: node.rating !== undefined && node.rating !== null ? Number(node.rating) : null,
    review_notes: node.review_notes || '',
    review_tags: Array.isArray(node.review_tags) ? node.review_tags : [],
    review_criteria: node.review_criteria && typeof node.review_criteria === 'object' ? node.review_criteria : {},
    rated_at: node.rated_at || null,
    children: [],
    tracks: tracks.map(mapStoredTrack),
  };
}

export async function clientGetTracksByNodeId(nodeId: string): Promise<Track[]> {
  const allTracks = (await runTx('tracks', 'readonly', (stores) => reqToPromise(stores.tracks.getAll()))) as StoredTrack[];
  return allTracks
    .filter(t => t.node_id === nodeId)
    .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.id - b.id)
    .map(mapStoredTrack);
}

export async function clientDeduplicateAlbum(albumId: string): Promise<{ removedCount: number; remainingCount: number }> {
  const tracks = await clientGetTracksByNodeId(albumId);
  if (tracks.length === 0) return { removedCount: 0, remainingCount: 0 };

  const groups = new Map<string, Track[]>();
  for (const t of tracks) {
    const norm = normalizeTrackTitle(t.t) || t.t.toLowerCase().trim();
    if (!groups.has(norm)) groups.set(norm, []);
    groups.get(norm)!.push(t);
  }

  const toKeep: Track[] = [];
  const toDeleteIds: number[] = [];

  for (const trs of groups.values()) {
    if (trs.length === 1 && trs[0]) {
      toKeep.push(trs[0]);
    } else if (trs.length > 1) {
      trs.sort((a, b) => {
        const aHasIsrc = a.isrc && a.isrc !== '—' && a.isrc.length === 12 ? 1 : 0;
        const bHasIsrc = b.isrc && b.isrc !== '—' && b.isrc.length === 12 ? 1 : 0;
        if (aHasIsrc !== bHasIsrc) return bHasIsrc - aHasIsrc;
        if ((a.y || 0) !== (b.y || 0)) return (b.y || 0) - (a.y || 0);
        if ((a.len || 0) !== (b.len || 0)) return (b.len || 0) - (a.len || 0);
        return a.id - b.id;
      });
      if (trs[0]) toKeep.push(trs[0]);
      for (let i = 1; i < trs.length; i++) {
        const dup = trs[i];
        if (dup) toDeleteIds.push(dup.id);
      }
    }
  }

  await runTx('tracks', 'readwrite', async (stores) => {
    for (const id of toDeleteIds) {
      stores.tracks.delete(id);
    }
    toKeep.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.id - b.id);
    for (let idx = 0; idx < toKeep.length; idx++) {
      const t = toKeep[idx];
      if (!t) continue;
      const newOrder = idx + 1;
      if (t.sort_order !== newOrder) {
        const existing = (await reqToPromise(stores.tracks.get(t.id))) as StoredTrack | undefined;
        if (existing) {
          existing.sort_order = newOrder;
          stores.tracks.put(existing);
        }
      }
    }
  });

  return { removedCount: toDeleteIds.length, remainingCount: toKeep.length };
}

export async function clientFindChildNode(
  parentId: string | null,
  type: string,
  name: string
): Promise<LibraryNode | null> {
  const allNodes = (await runTx('nodes', 'readonly', (stores) => reqToPromise(stores.nodes.getAll()))) as StoredNode[];
  const lowerName = name.trim().toLowerCase();
  const match = allNodes.find(
    n => (n.parent_id ?? null) === (parentId ?? null) && n.type === type && n.name.trim().toLowerCase() === lowerName
  );
  if (!match) return null;
  return {
    id: match.id,
    parent_id: match.parent_id,
    type: match.type,
    name: match.name,
    sort_order: match.sort_order,
    cover_url: match.cover_url,
    category: match.category,
    children: [],
    tracks: [],
  };
}

/** One raw value from this browser's settings store ('' when unset), for small features that keep their own JSON. */
export async function clientGetSettingValue(key: string): Promise<string> {
  await ensureSeedData();
  return runTx('settings', 'readonly', async stores => {
    const row = (await reqToPromise(stores.settings.get(key))) as { value: string } | undefined;
    return row?.value ?? '';
  });
}

export async function clientSetSettingValue(key: string, value: string): Promise<void> {
  await runTx('settings', 'readwrite', stores => {
    stores.settings.put({ key, value });
  });
}
