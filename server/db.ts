import { Database } from 'bun:sqlite';
import crypto from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { runMigrations } from './migrations/runner';

export const DEFAULT_USER_ID = 'usr_local_admin';

const DB_PATH = process.env.FMSORT_DB_PATH || 'data/fmsort.db';

mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new Database(DB_PATH, { create: true });
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA busy_timeout = 5000;');
db.exec('PRAGMA foreign_keys = ON;');

export interface TrackRecord {
  id: number;
  node_id: string;
  t: string;
  a: string;
  al: string;
  y: number;
  f: string;
  c: string;
  bc: string;
  mb: string;
  isrc: string;
  len: number;
  bpm: number;
  key: string;
  sort_order: number;
  cover_url?: string;
  rating?: number | null;
  review_notes?: string;
  review_tags?: string[];
  is_pick?: boolean;
  rated_at?: string | null;
  user_edited_fields?: string[];
  created_at?: string;
  played_at?: number | null;
}

export interface NodeRecord {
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
  user_edited_fields?: string[];
  system_key?: string | null;
  children?: NodeRecord[];
  tracks?: TrackRecord[];
  created_at?: string;
}

function safeParseTags(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((x): x is string => typeof x === 'string');
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === 'string');
    } catch {}
  }
  return [];
}

function safeParseCriteria(raw: unknown): Record<string, number> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === 'number' && !isNaN(v)) out[k] = v;
    }
    return out;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const out: Record<string, number> = {};
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === 'number' && !isNaN(v)) out[k] = v;
        }
        return out;
      }
    } catch {}
  }
  return {};
}

function mapRawTrackRow(r: any): TrackRecord {
  return {
    id: r.id,
    node_id: r.node_id,
    t: r.t ?? r.title ?? '',
    a: r.a ?? r.artist ?? '',
    al: r.al ?? r.album ?? '',
    y: r.y ?? r.year ?? 0,
    f: r.f ?? r.format ?? '',
    c: r.c ?? r.catalog_no ?? '',
    bc: r.bc ?? r.barcode ?? '',
    mb: r.mb ?? r.mbid ?? '',
    isrc: r.isrc ?? '',
    len: r.len ?? r.length ?? 0,
    bpm: r.bpm ?? 0,
    key: r.key ?? '',
    sort_order: r.sort_order ?? 0,
    cover_url: r.cover_url ?? '',
    rating: r.rating !== undefined && r.rating !== null ? Number(r.rating) : null,
    review_notes: r.review_notes || '',
    review_tags: safeParseTags(r.review_tags),
    is_pick: Boolean(r.is_pick),
    rated_at: r.rated_at || null,
    user_edited_fields: safeParseTags(r.user_edited_fields),
    created_at: r.created_at || undefined,
    played_at: r.played_at ?? null,
  };
}

export function initDb() {
  runMigrations(db);
  // Idempotently claim any legacy NULL user_id rows for the default local account
  db.prepare('UPDATE spaces SET user_id = ? WHERE user_id IS NULL').run(DEFAULT_USER_ID);
  db.prepare('UPDATE nodes SET user_id = ? WHERE user_id IS NULL').run(DEFAULT_USER_ID);
  db.prepare('UPDATE tracks SET user_id = ? WHERE user_id IS NULL').run(DEFAULT_USER_ID);
}

function seedDefaultData() {
  const insertNode = db.prepare(`
    INSERT INTO nodes (id, parent_id, type, name, sort_order)
    VALUES (?, ?, ?, ?, ?)
  `);

  const insertTrack = db.prepare(`
    INSERT INTO tracks (node_id, title, artist, album, year, format, catalog_no, barcode, mbid, isrc, length, bpm, key, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.transaction(() => {
    // 1. Krautrock & Adjacent
    insertNode.run('f1', null, 'Folder', 'Krautrock & Adjacent', 0);
    insertNode.run('brain', 'f1', 'Label', 'Brain Records', 0);
    insertNode.run('neu', 'brain', 'Artist', 'Neu!', 0);
    insertNode.run('neu75', 'neu', 'Album', 'Neu! 75', 0);

    insertTrack.run('neu75', 'Isi', 'Neu!', 'Neu! 75', 1975, 'Vinyl LP', '1K 062-32 271', '4003099432712', 'a3f1c2d8-4b5e-4a10-9c11-0d2e7f6b1a01', 'DEBR07500011', 9 * 60 + 55, 128, 'D', 0);
    insertTrack.run('neu75', 'Seeland', 'Neu!', 'Neu! 75', 1975, 'Vinyl LP', '1K 062-32 271', '4003099432712', 'a3f1c2d8-4b5e-4a10-9c11-0d2e7f6b1a01', 'DEBR07500012', 4 * 60 + 37, 96, 'A', 1);
    insertTrack.run('neu75', 'Leb’ wohl', 'Neu!', 'Neu! 75', 1975, 'Vinyl LP', '1K 062-32 271', '4003099432712', 'a3f1c2d8-4b5e-4a10-9c11-0d2e7f6b1a01', 'DEBR07500013', 5 * 60 + 45, 72, 'F', 2);

    insertNode.run('clu', 'brain', 'Artist', 'Cluster', 1);
    insertNode.run('cl2', 'clu', 'Album', 'Zuckerzeit', 0);
    insertTrack.run('cl2', 'Rosa', 'Cluster', 'Zuckerzeit', 1974, 'Vinyl LP', 'Brain 1077', '4003099432774', 'b7e24a90-1c3d-4f55-8a2e-5d91c0e3f702', 'DEBR07400021', 5 * 60 + 40, 110, 'C', 0);
    insertTrack.run('cl2', 'Hollywood', 'Cluster', 'Zuckerzeit', 1974, 'Vinyl LP', 'Brain 1077', '4003099432774', 'b7e24a90-1c3d-4f55-8a2e-5d91c0e3f702', 'DEBR07400022', 5 * 60 + 12, 104, 'G', 1);

    // 2. Night Drives
    insertNode.run('p1', null, 'Playlist', 'Night Drives', 1);
    insertNode.run('e70', 'p1', 'Era', '1970s', 0);
    insertTrack.run('e70', 'Autobahn', 'Kraftwerk', 'Autobahn', 1974, 'Vinyl LP', '6305 231', '—', 'd2e04f16-88b3-4cf9-84a5-73b9f2ea1d04', 'DEPH07400041', 22 * 60 + 43, 120, 'D', 0);
    insertTrack.run('e70', 'Heroes', 'David Bowie', '"Heroes"', 1977, 'Vinyl LP', 'PL 12522', '—', 'e3f15a27-99c4-4da0-95b6-84cae3fb2e05', 'GBAYE7700051', 6 * 60 + 11, 112, 'E', 1);

    insertNode.run('e80', 'p1', 'Era', '1980s', 1);
    insertTrack.run('e80', 'Atmosphere', 'Joy Division', 'Closer', 1980, 'Vinyl LP', 'FACT 25', '5012093000253', 'f4a26b38-aad5-4eb1-a6c7-95dbf40c3f06', 'GBAAA8000061', 4 * 60 + 11, 138, 'Am', 0);
    insertTrack.run('e80', 'Blue Monday', 'New Order', 'Power, Corruption & Lies', 1983, '12" Single', 'FAC 73', '—', 'a5b37c49-bbe6-4fc2-b7d8-a6ec051d4a07', 'GBAAA8300071', 7 * 60 + 29, 130, 'F', 1);

    // 3. Dub
    insertNode.run('g1', null, 'Genre', 'Dub', 2);
    insertNode.run('p2', 'g1', 'Playlist', 'King Tubby Essentials', 0);
    insertNode.run('dubm', 'p2', 'Section', 'Dub Mixes', 0);
    insertTrack.run('dubm', 'Fat Man Dub', 'King Tubby', 'Dub From The Roots', 1974, 'Vinyl LP', 'SLP 001', '—', 'c1d93e05-77a2-4be8-b3f4-62a8e1d90c03', 'JMX017400031', 3 * 60 + 48, 0, '', 0);
    insertTrack.run('dubm', 'Dub Organiser', 'King Tubby', 'Dub From The Roots', 1974, 'Vinyl LP', 'SLP 001', '—', 'c1d93e05-77a2-4be8-b3f4-62a8e1d90c03', 'JMX017400032', 4 * 60 + 2, 0, '', 1);
  })();
}

/** Every account that has something in its library, for tools that work across all of them. */
export function getLibraryOwnerIds(): string[] {
  return (db.query('SELECT DISTINCT user_id FROM nodes WHERE user_id IS NOT NULL AND deleted_at IS NULL').all() as { user_id: string }[]).map(
    r => r.user_id
  );
}

export function getFullTree(userId = DEFAULT_USER_ID): NodeRecord[] {
  const rawNodes = db.query(`
    SELECT id, parent_id, type, name, sort_order, cover_url, category,
           rating, review_notes, review_tags, review_criteria, rated_at, user_edited_fields, system_key, created_at
    FROM nodes
    WHERE user_id = ? AND deleted_at IS NULL
    ORDER BY sort_order ASC, name ASC
  `).all(userId) as any[];

  const rawTracks = db.query(`
    SELECT id, node_id, title as t, artist as a, album as al, year as y,
           format as f, catalog_no as c, barcode as bc, mbid as mb, isrc,
           length as len, bpm, key, sort_order, cover_url,
           rating, review_notes, review_tags, is_pick, rated_at, user_edited_fields, created_at, played_at
    FROM tracks
    WHERE user_id = ? AND deleted_at IS NULL
    ORDER BY sort_order ASC, id ASC
  `).all(userId) as any[];

  const tracksByNode = new Map<string, TrackRecord[]>();
  for (const raw of rawTracks) {
    const track = mapRawTrackRow(raw);
    if (!tracksByNode.has(track.node_id)) {
      tracksByNode.set(track.node_id, []);
    }
    tracksByNode.get(track.node_id)!.push(track);
  }

  const nodeMap = new Map<string, NodeRecord>();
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
      review_tags: safeParseTags(n.review_tags),
      review_criteria: safeParseCriteria(n.review_criteria),
      rated_at: n.rated_at || null,
      user_edited_fields: safeParseTags(n.user_edited_fields),
      system_key: n.system_key || null,
      created_at: n.created_at || undefined,
      children: [],
      tracks: tracksByNode.get(n.id) || [],
    });
  }

  const rootNodes: NodeRecord[] = [];
  for (const n of rawNodes) {
    const nodeObj = nodeMap.get(n.id)!;
    if (n.parent_id && nodeMap.has(n.parent_id)) {
      nodeMap.get(n.parent_id)!.children!.push(nodeObj);
    } else {
      rootNodes.push(nodeObj);
    }
  }

  return rootNodes;
}

export function createNode(data: {
  id?: string;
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
  system_key?: string | null;
}, userId = DEFAULT_USER_ID): NodeRecord {
  if (data.parent_id) {
    const parent = db
      .query('SELECT id FROM nodes WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
      .get(data.parent_id, userId);
    if (!parent) {
      throw new Error('Parent node not found for this account');
    }
  }

  const id = data.id || 'n_' + crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const sort_order = data.sort_order ?? 0;
  const cover_url = data.cover_url || '';
  const category = data.category || null;
  const rating = data.rating !== undefined ? data.rating : null;
  const review_notes = data.review_notes || '';
  const review_tags = data.review_tags || [];
  const review_criteria = data.review_criteria || {};
  const rated_at = data.rated_at || null;
  const system_key = data.system_key || null;

  db.prepare(`
    INSERT INTO nodes (id, user_id, parent_id, type, name, sort_order, cover_url, category, rating, review_notes, review_tags, review_criteria, rated_at, system_key, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
  `).run(
    id,
    userId,
    data.parent_id,
    data.type,
    data.name,
    sort_order,
    cover_url,
    category,
    rating,
    review_notes,
    JSON.stringify(review_tags),
    JSON.stringify(review_criteria),
    rated_at,
    system_key
  );

  return {
    id,
    parent_id: data.parent_id,
    type: data.type,
    name: data.name,
    sort_order,
    cover_url,
    category: data.category,
    rating,
    review_notes,
    review_tags,
    review_criteria,
    rated_at,
    system_key,
    children: [],
    tracks: [],
  };
}

export function updateNode(id: string, updates: Partial<{
  name: string;
  type: string;
  parent_id: string | null;
  sort_order: number;
  cover_url: string;
  category: string | null;
  rating: number | null;
  review_notes: string;
  review_tags: string[];
  review_criteria: Record<string, number>;
  rated_at: string | null;
}>, userId = DEFAULT_USER_ID): boolean {
  const fields: string[] = [];
  const values: any[] = [];

  if (updates.name !== undefined) {
    fields.push('name = ?');
    values.push(updates.name);
  }
  if (updates.type !== undefined) {
    fields.push('type = ?');
    values.push(updates.type);
  }
  if (updates.parent_id !== undefined) {
    if (updates.parent_id !== null) {
      const parent = db
        .query('SELECT id FROM nodes WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
        .get(updates.parent_id, userId);
      if (!parent) throw new Error('Target parent node not found for this account');
    }
    fields.push('parent_id = ?');
    values.push(updates.parent_id);
  }
  if (updates.sort_order !== undefined) {
    fields.push('sort_order = ?');
    values.push(updates.sort_order);
  }
  if (updates.cover_url !== undefined) {
    fields.push('cover_url = ?');
    values.push(updates.cover_url);
  }
  if (updates.category !== undefined) {
    fields.push('category = ?');
    values.push(updates.category);
  }
  if (updates.rating !== undefined) {
    fields.push('rating = ?');
    values.push(updates.rating);
  }
  if (updates.review_notes !== undefined) {
    fields.push('review_notes = ?');
    values.push(updates.review_notes);
  }
  if (updates.review_tags !== undefined) {
    fields.push('review_tags = ?');
    values.push(JSON.stringify(updates.review_tags));
  }
  if (updates.review_criteria !== undefined) {
    fields.push('review_criteria = ?');
    values.push(JSON.stringify(updates.review_criteria));
  }
  if (updates.rated_at !== undefined) {
    fields.push('rated_at = ?');
    values.push(updates.rated_at);
  }

  if (fields.length === 0) return true;
  fields.push("updated_at = datetime('now')");
  values.push(id, userId);

  const info = db.prepare(`UPDATE nodes SET ${fields.join(', ')} WHERE id = ? AND user_id = ? AND deleted_at IS NULL`).run(...values);
  return info.changes > 0;
}

export function deleteNode(id: string, userId = DEFAULT_USER_ID): boolean {
  // Cascades to child nodes and tracks automatically
  const info = db.prepare('DELETE FROM nodes WHERE id = ? AND user_id = ?').run(id, userId);
  return info.changes > 0;
}

export function createTrack(data: {
  node_id: string;
  t: string;
  a: string;
  al: string;
  y?: number;
  f?: string;
  c?: string;
  bc?: string;
  mb?: string;
  isrc?: string;
  len?: number;
  bpm?: number;
  key?: string;
  sort_order?: number;
  cover_url?: string;
  rating?: number | null;
  review_notes?: string;
  review_tags?: string[];
  is_pick?: boolean;
  rated_at?: string | null;
}, userId = DEFAULT_USER_ID): TrackRecord {
  const ownerNode = db
    .query('SELECT id FROM nodes WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(data.node_id, userId);
  if (!ownerNode) {
    throw new Error('Target crate not found for this account');
  }

  const cover_url = data.cover_url || '';
  const rating = data.rating !== undefined ? data.rating : null;
  const review_notes = data.review_notes || '';
  const review_tags = data.review_tags || [];
  const is_pick = data.is_pick ? 1 : 0;
  const rated_at = data.rated_at || null;
  const result = db.prepare(`
    INSERT INTO tracks (user_id, node_id, title, artist, album, year, format, catalog_no, barcode, mbid, isrc, length, bpm, key, sort_order, cover_url, rating, review_notes, review_tags, is_pick, rated_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
  `).run(
    userId,
    data.node_id,
    data.t,
    data.a,
    data.al,
    data.y ?? 0,
    data.f ?? '',
    data.c ?? '',
    data.bc ?? '',
    data.mb ?? '',
    data.isrc ?? '',
    data.len ?? 0,
    data.bpm ?? 0,
    data.key ?? '',
    data.sort_order ?? 0,
    cover_url,
    rating,
    review_notes,
    JSON.stringify(review_tags),
    is_pick,
    rated_at
  );

  const trackId = Number(result.lastInsertRowid);
  return {
    id: trackId,
    node_id: data.node_id,
    t: data.t,
    a: data.a,
    al: data.al,
    y: data.y ?? 0,
    f: data.f ?? '',
    c: data.c ?? '',
    bc: data.bc ?? '',
    mb: data.mb ?? '',
    isrc: data.isrc ?? '',
    len: data.len ?? 0,
    bpm: data.bpm ?? 0,
    key: data.key ?? '',
    sort_order: data.sort_order ?? 0,
    cover_url,
    rating,
    review_notes,
    review_tags,
    is_pick: Boolean(is_pick),
    rated_at,
  };
}

export function updateTrack(id: number, updates: Partial<{
  title: string;
  artist: string;
  album: string;
  year: number;
  format: string;
  catalog_no: string;
  barcode: string;
  mbid: string;
  isrc: string;
  length: number;
  bpm: number;
  key: string;
  node_id: string;
  sort_order: number;
  cover_url: string;
  rating: number | null;
  review_notes: string;
  review_tags: string[];
  is_pick: boolean;
  rated_at: string | null;
}>, userId = DEFAULT_USER_ID): boolean {
  const fields: string[] = [];
  const values: any[] = [];

  if (updates.node_id !== undefined) {
    const ownerNode = db
      .query('SELECT id FROM nodes WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
      .get(updates.node_id, userId);
    if (!ownerNode) {
      throw new Error('Target crate not found for this account');
    }
  }

  const map: Record<string, string> = {
    title: 'title',
    artist: 'artist',
    album: 'album',
    year: 'year',
    format: 'format',
    catalog_no: 'catalog_no',
    barcode: 'barcode',
    mbid: 'mbid',
    isrc: 'isrc',
    length: 'length',
    bpm: 'bpm',
    key: 'key',
    node_id: 'node_id',
    sort_order: 'sort_order',
    cover_url: 'cover_url',
    rating: 'rating',
    review_notes: 'review_notes',
    rated_at: 'rated_at',
  };

  for (const [key, dbCol] of Object.entries(map)) {
    if ((updates as any)[key] !== undefined) {
      fields.push(`${dbCol} = ?`);
      values.push((updates as any)[key]);
    }
  }

  if (updates.review_tags !== undefined) {
    fields.push('review_tags = ?');
    values.push(JSON.stringify(updates.review_tags));
  }

  if (updates.is_pick !== undefined) {
    fields.push('is_pick = ?');
    values.push(updates.is_pick ? 1 : 0);
  }

  if (fields.length === 0) return true;
  fields.push("updated_at = datetime('now')");
  values.push(id, userId);

  const info = db.prepare(`UPDATE tracks SET ${fields.join(', ')} WHERE id = ? AND user_id = ? AND deleted_at IS NULL`).run(...values);
  return info.changes > 0;
}

export function recordNodeUserEditedFields(id: string, incomingFields: string[], userId = DEFAULT_USER_ID) {
  if (!incomingFields.length) return;
  try {
    const row = db.query('SELECT user_edited_fields FROM nodes WHERE id = ? AND user_id = ?').get(id, userId) as any;
    if (!row) return;
    const set = new Set<string>(safeParseTags(row?.user_edited_fields));
    for (const f of incomingFields) {
      if (f) set.add(f);
    }
    db.prepare('UPDATE nodes SET user_edited_fields = ? WHERE id = ? AND user_id = ?').run(JSON.stringify(Array.from(set)), id, userId);
  } catch {}
}

export function recordTrackUserEditedFields(id: number, incomingFields: string[], userId = DEFAULT_USER_ID) {
  if (!incomingFields.length) return;
  try {
    const row = db.query('SELECT user_edited_fields FROM tracks WHERE id = ? AND user_id = ?').get(id, userId) as any;
    if (!row) return;
    const set = new Set<string>(safeParseTags(row?.user_edited_fields));
    const aliasMap: Record<string, string> = {
      title: 't',
      t: 't',
      artist: 'a',
      a: 'a',
      album: 'al',
      al: 'al',
      year: 'y',
      y: 'y',
      format: 'f',
      f: 'f',
      catalog_no: 'c',
      c: 'c',
      barcode: 'bc',
      bc: 'bc',
      mbid: 'mb',
      mb: 'mb',
      isrc: 'isrc',
      length: 'len',
      len: 'len',
      bpm: 'bpm',
      key: 'key',
      cover_url: 'cover_url',
    };
    for (const f of incomingFields) {
      const canonical = aliasMap[f];
      if (canonical) set.add(canonical);
    }
    db.prepare('UPDATE tracks SET user_edited_fields = ? WHERE id = ? AND user_id = ?').run(JSON.stringify(Array.from(set)), id, userId);
  } catch {}
}

export function getAllTracks(userId = DEFAULT_USER_ID): TrackRecord[] {
  const rows = db.prepare(`
    SELECT id, node_id, title, artist, album, year, format, catalog_no, barcode, mbid, isrc, length, bpm, key, sort_order, cover_url,
           rating, review_notes, review_tags, is_pick, rated_at
    FROM tracks
    WHERE user_id = ? AND deleted_at IS NULL
    ORDER BY id ASC
  `).all(userId) as any[];
  return rows.map(mapRawTrackRow);
}

export function getNodeById(id: string, userId = DEFAULT_USER_ID): NodeRecord | null {
  const row = db.prepare(`
    SELECT id, parent_id, type, name, sort_order, cover_url, category,
           rating, review_notes, review_tags, review_criteria, rated_at, system_key
    FROM nodes
    WHERE id = ? AND user_id = ? AND deleted_at IS NULL
  `).get(id, userId) as any;
  if (!row) return null;
  return {
    ...row,
    rating: row.rating !== undefined && row.rating !== null ? Number(row.rating) : null,
    review_notes: row.review_notes || '',
    review_tags: safeParseTags(row.review_tags),
    review_criteria: safeParseCriteria(row.review_criteria),
    rated_at: row.rated_at || null,
    system_key: row.system_key || null,
  };
}

export function getTracksByNodeId(nodeId: string, userId = DEFAULT_USER_ID): TrackRecord[] {
  const rows = db.prepare(`
    SELECT id, node_id, title as t, artist as a, album as al, year as y,
           format as f, catalog_no as c, barcode as bc, mbid as mb, isrc,
           length as len, bpm, key, sort_order, cover_url,
           rating, review_notes, review_tags, is_pick, rated_at
    FROM tracks
    WHERE node_id = ? AND user_id = ? AND deleted_at IS NULL
    ORDER BY sort_order ASC, id ASC
  `).all(nodeId, userId) as any[];
  return rows.map(mapRawTrackRow);
}

export function getTrackById(id: number, userId = DEFAULT_USER_ID): TrackRecord | null {
  const row = db.prepare(`
    SELECT id, node_id, title, artist, album, year, format, catalog_no, barcode, mbid, isrc, length, bpm, key, sort_order, cover_url,
           rating, review_notes, review_tags, is_pick, rated_at
    FROM tracks
    WHERE id = ? AND user_id = ? AND deleted_at IS NULL
  `).get(id, userId) as any;
  return row ? mapRawTrackRow(row) : null;
}

export function deleteTrack(id: number, userId = DEFAULT_USER_ID): boolean {
  const info = db.prepare('DELETE FROM tracks WHERE id = ? AND user_id = ?').run(id, userId);
  return info.changes > 0;
}

export function deleteTracksBatch(ids: number[], userId = DEFAULT_USER_ID) {
  if (ids.length === 0) return;
  const placeholders = ids.map(() => '?').join(',');
  db.prepare(`DELETE FROM tracks WHERE id IN (${placeholders}) AND user_id = ?`).run(...ids, userId);
}

export function moveTracksBatch(ids: number[], targetNodeId: string, userId = DEFAULT_USER_ID) {
  if (ids.length === 0) return;
  const target = db
    .query('SELECT id FROM nodes WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(targetNodeId, userId);
  if (!target) throw new Error('Target crate not found for this account');
  const placeholders = ids.map(() => '?').join(',');
  db.prepare(`UPDATE tracks SET node_id = ?, updated_at = datetime('now') WHERE id IN (${placeholders}) AND user_id = ?`).run(targetNodeId, ...ids, userId);
}

export function pasteItems(data: {
  targetNodeId: string;
  trackIds?: number[];
  nodeIds?: string[];
  operation: 'copy' | 'cut';
}, userId = DEFAULT_USER_ID): {
  createdTracksCount: number;
  createdNodesCount: number;
  movedCount: number;
  newTrackIds: number[];
  newNodeIds: string[];
} {
  const { targetNodeId, trackIds = [], nodeIds = [], operation } = data;
  const target = db
    .query('SELECT id FROM nodes WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(targetNodeId, userId);
  if (!target) {
    throw new Error('Target crate not found for this account');
  }

  let createdTracksCount = 0;
  let createdNodesCount = 0;
  let movedCount = 0;
  const newTrackIds: number[] = [];
  const newNodeIds: string[] = [];

  db.transaction(() => {
    // 1. Cut operation: move tracks and reparent nodes
    if (operation === 'cut') {
      if (trackIds.length > 0) {
        moveTracksBatch(trackIds, targetNodeId, userId);
        movedCount += trackIds.length;
        newTrackIds.push(...trackIds);
      }
      if (nodeIds.length > 0) {
        for (const id of nodeIds) {
          if (id !== targetNodeId) {
            if (updateNode(id, { parent_id: targetNodeId }, userId)) {
              movedCount++;
              newNodeIds.push(id);
            }
          }
        }
      }
      return;
    }

    // 2. Copy operation: duplicate tracks into targetNodeId
    if (trackIds.length > 0) {
      const copyTrackStmt = db.prepare(`
        INSERT INTO tracks (user_id, node_id, title, artist, album, year, format, catalog_no, barcode, mbid, isrc, length, bpm, key, sort_order, cover_url, rating, review_notes, review_tags, is_pick, rated_at, updated_at)
        SELECT ?, ?, title, artist, album, year, format, catalog_no, barcode, mbid, isrc, length, bpm, key, sort_order, cover_url, rating, review_notes, review_tags, is_pick, rated_at, datetime('now')
        FROM tracks WHERE id = ? AND user_id = ? AND deleted_at IS NULL
      `);
      for (const id of trackIds) {
        const info = copyTrackStmt.run(userId, targetNodeId, id, userId);
        if (info.changes > 0) {
          createdTracksCount++;
          if (info.lastInsertRowid) {
            newTrackIds.push(Number(info.lastInsertRowid));
          }
        }
      }
    }

    // 3. Copy operation: recursively duplicate nodes into targetNodeId
    if (nodeIds.length > 0) {
      const cloneNodeRecursive = (sourceId: string, parentTargetId: string, isTopLevel = false) => {
        const sourceNode = db.prepare('SELECT * FROM nodes WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(sourceId, userId) as any;
        if (!sourceNode) return;

        const isSameParent = sourceNode.parent_id === parentTargetId;
        const newName = isSameParent ? `${sourceNode.name} (Copy)` : sourceNode.name;

        const newNode = createNode({
          parent_id: parentTargetId,
          type: sourceNode.type,
          name: newName,
          cover_url: sourceNode.cover_url || '',
          sort_order: sourceNode.sort_order || 0,
          rating: sourceNode.rating !== undefined ? sourceNode.rating : null,
          review_notes: sourceNode.review_notes || '',
          review_tags: safeParseTags(sourceNode.review_tags),
          review_criteria: safeParseCriteria(sourceNode.review_criteria),
          rated_at: sourceNode.rated_at || null,
        }, userId);
        createdNodesCount++;
        if (isTopLevel) {
          newNodeIds.push(newNode.id);
        }

        // Duplicate tracks in this source node into newNode.id
        const tracksInNode = db.prepare('SELECT id FROM tracks WHERE node_id = ? AND user_id = ? AND deleted_at IS NULL').all(sourceId, userId) as { id: number }[];
        const copyTrackStmt = db.prepare(`
          INSERT INTO tracks (user_id, node_id, title, artist, album, year, format, catalog_no, barcode, mbid, isrc, length, bpm, key, sort_order, cover_url, rating, review_notes, review_tags, is_pick, rated_at, updated_at)
          SELECT ?, ?, title, artist, album, year, format, catalog_no, barcode, mbid, isrc, length, bpm, key, sort_order, cover_url, rating, review_notes, review_tags, is_pick, rated_at, datetime('now')
          FROM tracks WHERE id = ? AND user_id = ?
        `);
        for (const tr of tracksInNode) {
          copyTrackStmt.run(userId, newNode.id, tr.id, userId);
          createdTracksCount++;
        }

        // Recursively duplicate child nodes
        const childNodes = db.prepare('SELECT id FROM nodes WHERE parent_id = ? AND user_id = ? AND deleted_at IS NULL').all(sourceId, userId) as { id: string }[];
        for (const child of childNodes) {
          cloneNodeRecursive(child.id, newNode.id, false);
        }
      };

      for (const id of nodeIds) {
        if (id !== targetNodeId) {
          cloneNodeRecursive(id, targetNodeId, true);
        }
      }
    }
  })();

  return { createdTracksCount, createdNodesCount, movedCount, newTrackIds, newNodeIds };
}

export function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : null;
}
(globalThis as any).__fmsort_getSetting = getSetting;

export function setSetting(key: string, value: string): void {
  db.prepare(`
    INSERT INTO settings (key, value)
    VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, value);
}

export function getUserSetting(userId: string, key: string): string | null {
  const row = db
    .prepare('SELECT value FROM user_settings WHERE user_id = ? AND key = ?')
    .get(userId, key) as { value: string } | undefined;
  if (row) return row.value;
  if (userId === DEFAULT_USER_ID) {
    return getSetting(key);
  }
  return null;
}

export function setUserSetting(userId: string, key: string, value: string): void {
  db.prepare(`
    INSERT INTO user_settings (user_id, key, value)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value
  `).run(userId, key, value);
  if (userId === DEFAULT_USER_ID) {
    setSetting(key, value);
  }
}

export function deleteUserSetting(userId: string, key: string): void {
  db.prepare('DELETE FROM user_settings WHERE user_id = ? AND key = ?').run(userId, key);
  if (userId === DEFAULT_USER_ID) {
    db.prepare('DELETE FROM settings WHERE key = ?').run(key);
  }
}

export function getUserSystemNode(userId: string, systemKey: string): NodeRecord | null {
  const row = db.prepare(`
    SELECT id, parent_id, type, name, sort_order, cover_url, category,
           rating, review_notes, review_tags, review_criteria, rated_at, system_key
    FROM nodes
    WHERE user_id = ? AND system_key = ? AND deleted_at IS NULL
    LIMIT 1
  `).get(userId, systemKey) as any;
  if (!row) return null;
  return {
    ...row,
    rating: row.rating !== undefined && row.rating !== null ? Number(row.rating) : null,
    review_notes: row.review_notes || '',
    review_tags: safeParseTags(row.review_tags),
    review_criteria: safeParseCriteria(row.review_criteria),
    rated_at: row.rated_at || null,
    system_key: row.system_key || null,
  };
}

export function ensureUserDefaultSpace(userId: string): string {
  const existing = db
    .query('SELECT id FROM spaces WHERE user_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC LIMIT 1')
    .get(userId) as { id: string } | undefined;
  if (existing) return existing.id;
  const spaceId = userId === DEFAULT_USER_ID ? 'default' : `sp_${userId}`;
  db.prepare(`
    INSERT OR IGNORE INTO spaces (id, user_id, name, description, sort_order, created_at)
    VALUES (?, ?, 'Main Library', 'Personal music library', 0, datetime('now'))
  `).run(spaceId, userId);
  return spaceId;
}

export function exportLibrary(userId = DEFAULT_USER_ID) {
  const nodes = db.query('SELECT * FROM nodes WHERE user_id = ? AND deleted_at IS NULL').all(userId);
  const tracks = db.query('SELECT * FROM tracks WHERE user_id = ? AND deleted_at IS NULL').all(userId);
  const settings = db
    .query(
      "SELECT key, value FROM user_settings WHERE user_id = ? AND (key LIKE 'rate_%' OR key IN ('status_enabled', 'completion_folder_ids', 'completed_album_keys', 'dyk_stats', 'local_profile'))"
    )
    .all(userId);
  return { version: 1, exported_at: new Date().toISOString(), nodes, tracks, settings };
}

export function importLibrary(data: { nodes: any[]; tracks: any[]; settings?: { key: string; value: string }[] }, userId = DEFAULT_USER_ID) {
  db.transaction(() => {
    db.prepare('DELETE FROM tracks WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM nodes WHERE user_id = ?').run(userId);

    // Remap node IDs if any ID already belongs to a different user so multi-tenant imports never collide
    const idMap = new Map<string, string>();
    const checkOwner = db.prepare('SELECT user_id FROM nodes WHERE id = ?');
    for (const n of data.nodes) {
      const rawId = String(n.id || '');
      if (!rawId) continue;
      const existing = checkOwner.get(rawId) as { user_id: string } | undefined;
      const conflictsOtherUser = existing && existing.user_id !== userId;
      const systemIdConflict = rawId === 'system_deezer_recently_played' && userId !== DEFAULT_USER_ID;
      idMap.set(
        rawId,
        conflictsOtherUser || systemIdConflict
          ? `n_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`
          : rawId
      );
    }

    const insertNode = db.prepare(`
      INSERT INTO nodes (id, user_id, parent_id, type, name, sort_order, cover_url, category, rating, review_notes, review_tags, review_criteria, rated_at, system_key, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `);

    for (const n of data.nodes) {
      const rawId = String(n.id || '');
      const mappedId = idMap.get(rawId) || `n_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
      const mappedParent = n.parent_id ? (idMap.get(String(n.parent_id)) ?? n.parent_id) : null;
      const systemKey =
        n.system_key || (rawId === 'system_deezer_recently_played' ? 'deezer_recently_played' : null);

      insertNode.run(
        mappedId,
        userId,
        mappedParent,
        n.type,
        n.name,
        n.sort_order ?? 0,
        n.cover_url || '',
        n.category || null,
        n.rating !== undefined && n.rating !== null ? Number(n.rating) : null,
        n.review_notes || '',
        typeof n.review_tags === 'string' ? n.review_tags : JSON.stringify(n.review_tags || []),
        typeof n.review_criteria === 'string' ? n.review_criteria : JSON.stringify(n.review_criteria || {}),
        n.rated_at || null,
        systemKey
      );
    }

    const insertTrack = db.prepare(`
      INSERT INTO tracks (user_id, node_id, title, artist, album, year, format, catalog_no, barcode, mbid, isrc, length, bpm, key, sort_order, cover_url, rating, review_notes, review_tags, is_pick, rated_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `);

    for (const t of data.tracks) {
      const mappedNodeId = idMap.get(String(t.node_id || '')) ?? t.node_id;
      insertTrack.run(
        userId,
        mappedNodeId,
        t.title || t.t,
        t.artist || t.a,
        t.album || t.al,
        t.year || t.y || 0,
        t.format || t.f || '',
        t.catalog_no || t.c || '',
        t.barcode || t.bc || '',
        t.mbid || t.mb || '',
        t.isrc || '',
        t.length || t.len || 0,
        t.bpm || 0,
        t.key || '',
        t.sort_order || 0,
        t.cover_url || '',
        t.rating !== undefined && t.rating !== null ? Number(t.rating) : null,
        t.review_notes || '',
        typeof t.review_tags === 'string' ? t.review_tags : JSON.stringify(t.review_tags || []),
        t.is_pick ? 1 : 0,
        t.rated_at || null
      );
    }

    if (Array.isArray(data.settings)) {
      for (const s of data.settings) {
        if (s && typeof s.key === 'string' && s.value !== undefined) {
          setUserSetting(userId, s.key, String(s.value));
        }
      }
    }
  })();
}
