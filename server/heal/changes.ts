/**
 * Writing heal changes, and taking them back. Every applied change gets one heal_log row with what the
 * target held before and after, where the answer came from, how sure it was and what started the job.
 * A change is only applied while its target still holds what the plan saw, so data that changed or was
 * filled in the meantime is never overwritten.
 */
import type { Database } from 'bun:sqlite';
import { isMergedArtist } from '../artistMerges';
import { deleteCatalogRow, mergeArtist, setColumns, unlinkTrack, unmergeArtist, upsertAlbum, upsertTrack, type ArtistMergeRecord } from '../catalogWrite';
import type { Change, HealContext, Trigger } from './types';

/** JSON that keeps blobs (Deezer cover hashes, MBIDs) round-trippable. */
export function encodeValue(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  return JSON.stringify(v, (_k, x) => {
    if (x instanceof Uint8Array || (x && x.type === 'Buffer' && Array.isArray(x.data))) {
      const buf = x instanceof Uint8Array ? Buffer.from(x) : Buffer.from(x.data);
      return { $hex: buf.toString('hex') };
    }
    return x;
  });
}

export function decodeValue(raw: string | null): unknown {
  if (raw === null) return null;
  return JSON.parse(raw, (_k, x) => (x && typeof x === 'object' && typeof x.$hex === 'string' && Object.keys(x).length === 1 ? Buffer.from(x.$hex, 'hex') : x));
}

const blank = (v: unknown) =>
  v === null || v === undefined || v === '' || v === 0 || (v instanceof Uint8Array && v.length === 0);

export function sameValue(a: unknown, b: unknown): boolean {
  if (blank(a) && blank(b)) return true;
  if (a instanceof Uint8Array && b instanceof Uint8Array) return Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
  return a === b;
}

export interface LogMeta {
  jobKey: string;
  kind: string;
  source: string;
  confidence: number;
  trigger: Trigger | 'admin';
  dryRun: boolean;
}

interface LogRow {
  target_db: string;
  target_table: string;
  target_id: string;
  field: string;
  op: string;
  from_value: string | null;
  to_value: string | null;
}

function log(app: Database, meta: LogMeta, row: LogRow): number {
  return Number(
    app
      .prepare(
        `INSERT INTO heal_log (job_key, kind, target_db, target_table, target_id, field, op, from_value, to_value, source, confidence, trigger, dry_run, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
      )
      .run(
        meta.jobKey,
        meta.kind,
        row.target_db,
        row.target_table,
        row.target_id,
        row.field,
        row.op,
        row.from_value,
        row.to_value,
        meta.source,
        meta.confidence,
        meta.trigger,
        meta.dryRun ? 1 : 0
      ).lastInsertRowid
  );
}

/** What a change would log, without applying it (dry runs). */
function describe(c: Change): LogRow {
  switch (c.op) {
    case 'set':
      return { target_db: 'catalog', target_table: c.table, target_id: String(c.id), field: c.field, op: 'set', from_value: encodeValue(c.from), to_value: encodeValue(c.to) };
    case 'insert-album':
      return { target_db: 'catalog', target_table: 'albums', target_id: '', field: '*', op: 'insert-album', from_value: null, to_value: encodeValue(c.input) };
    case 'add-track':
      return { target_db: 'catalog', target_table: 'recordings', target_id: '', field: `album:${c.albumId}`, op: 'add-track', from_value: null, to_value: encodeValue(c.input) };
    case 'art':
      return { target_db: 'app', target_table: 'art_assets', target_id: c.key, field: 'url', op: 'art', from_value: null, to_value: encodeValue(c.url) };
    case 'value':
      return { target_db: 'app', target_table: 'heal_values', target_id: c.key, field: 'value', op: 'value', from_value: null, to_value: encodeValue(c.value) };
    case 'flag':
      return { target_db: 'app', target_table: 'heal_flags', target_id: c.key, field: c.kind, op: 'flag', from_value: null, to_value: encodeValue({ target: c.target, detail: c.detail }) };    case 'merge-artist':
      return { target_db: 'catalog', target_table: 'artists', target_id: String(c.from), field: 'merged_into', op: 'merge-artist', from_value: null, to_value: encodeValue({ from: c.from, to: c.to, evidence: c.evidence }) };
  }
}

/** Logs what the changes would do and writes nothing. */
export function logDryRun(ctx: HealContext, changes: Change[], meta: LogMeta): number {
  for (const c of changes) log(ctx.app, { ...meta, dryRun: true }, describe(c));
  return changes.length;
}

/**
 * Applies the changes in order and logs each one that went in. Returns how many were applied.
 * Catalogue changes need ctx.catalog; the caller decides whether they are allowed at all.
 */
export function applyChanges(ctx: HealContext, changes: Change[], meta: LogMeta): number {
  let applied = 0;
  const cat = ctx.catalog;
  for (const c of changes) {
    if (c.db === 'catalog' && !cat) continue;
    switch (c.op) {
      case 'set': {
        const cur = (cat!.query(`SELECT ${c.field} AS v FROM ${c.table} WHERE id = ?`).get(c.id) as { v: unknown } | null);
        if (!cur || !sameValue(cur.v, c.from)) continue; // changed since it was planned: leave it
        if (sameValue(cur.v, c.to)) continue;
        cat!.transaction(() => setColumns(cat!, c.table, c.id, { [c.field]: c.to }))();
        log(ctx.app, meta, { ...describe(c), from_value: encodeValue(cur.v) });
        applied++;
        break;
      }
      case 'insert-album': {
        const res = cat!.transaction(() => upsertAlbum(cat!, { ...(c.input as any), onlyBlanks: true }))();
        if (!res.inserted) continue;
        log(ctx.app, meta, { ...describe(c), target_id: String(res.row.id) });
        applied++;
        break;
      }
      case 'add-track': {
        const res = cat!.transaction(() => {
          const before = new Set((cat!.query('SELECT recording FROM album_tracks WHERE album = ?').all(c.albumId) as { recording: number }[]).map(r => r.recording));
          const r = upsertTrack(cat!, { ...(c.input as any), albumId: c.albumId, onlyBlanks: true });
          return { ...r, linked: !before.has(r.row.id) };
        })();
        if (!res.inserted && !res.linked) continue;
        log(ctx.app, meta, {
          ...describe(c),
          target_id: String(res.row.id),
          to_value: encodeValue({ ...c.input, albumId: c.albumId, recording: res.row.id, inserted: res.inserted }),
        });
        applied++;
        break;
      }
      case 'art': {
        const prev = ctx.app.query("SELECT url FROM art_assets WHERE key = ? AND status = 'found'").get(c.key) as { url: string } | null;
        if (prev?.url === c.url) continue;
        ctx.app
          .prepare(
            `INSERT INTO art_assets (key, kind, artist, album, status, url, source, tries, requested_at, next_try_at, checked_at, created_at)
             VALUES (?, ?, ?, ?, 'found', ?, ?, 1, datetime('now'), datetime('now'), datetime('now'), datetime('now'))
             ON CONFLICT(key) DO UPDATE SET status = 'found', url = excluded.url, source = excluded.source, checked_at = datetime('now')`
          )
          .run(c.key, c.kind, c.artist, c.album, c.url, c.source);
        log(ctx.app, meta, { ...describe(c), from_value: encodeValue(prev?.url ?? null) });
        applied++;
        break;
      }
      case 'value': {
        const prev = ctx.app.query('SELECT value FROM heal_values WHERE key = ?').get(c.key) as { value: string } | null;
        const next = JSON.stringify(c.value);
        if (prev?.value === next) continue;
        ctx.app
          .prepare(
            `INSERT INTO heal_values (key, kind, value, source, confidence, updated_at) VALUES (?, ?, ?, ?, ?, datetime('now'))
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, source = excluded.source, confidence = excluded.confidence, updated_at = datetime('now')`
          )
          .run(c.key, c.kind, next, c.source, c.confidence);
        log(ctx.app, meta, { ...describe(c), from_value: prev ? prev.value : null });
        applied++;
        break;
      }
      case 'flag': {
        const res = ctx.app
          .prepare("INSERT OR IGNORE INTO heal_flags (key, kind, target, detail, status, created_at) VALUES (?, ?, ?, ?, 'open', datetime('now'))")
          .run(c.key, c.kind, c.target, c.detail);
        if (!res.changes) continue;
        log(ctx.app, meta, describe(c));
        applied++;
        break;
      }
      case 'merge-artist': {
        // Planned on what the rows held then: both still there and neither merged since
        const ok = cat!.query('SELECT COUNT(*) AS n FROM artists WHERE id IN (?, ?)').get(c.from, c.to) as { n: number };
        if (ok.n !== 2 || isMergedArtist(cat!, c.from) || isMergedArtist(cat!, c.to)) continue;
        const rec = cat!.transaction(() => mergeArtist(cat!, c.from, c.to, meta.jobKey))();
        ctx.app.prepare("UPDATE heal_flags SET status = 'merged' WHERE key = ?").run(c.flagKey);
        log(ctx.app, meta, { ...describe(c), to_value: encodeValue({ ...rec, flagKey: c.flagKey, evidence: c.evidence }) });
        applied++;
        break;
      }
    }
  }
  return applied;
}

/**
 * Takes one logged change back. Refuses when the target has changed since (someone or something edited it),
 * so a revert never destroys newer data. Returns a sentence saying what happened.
 */
export function revertChange(ctx: HealContext, logId: number, by = 'cli'): string {
  const row = ctx.app.query('SELECT * FROM heal_log WHERE id = ?').get(logId) as any;
  if (!row) throw new Error(`No heal_log row ${logId}`);
  if (row.reverted_at) throw new Error(`heal_log ${logId} was already reverted at ${row.reverted_at}`);
  if (row.dry_run) throw new Error(`heal_log ${logId} is a dry run: nothing was written`);
  const cat = ctx.catalog;
  if (row.target_db === 'catalog' && !cat) throw new Error('No catalogue to revert in');
  const from = decodeValue(row.from_value);
  const to = decodeValue(row.to_value) as any;
  let said = '';
  switch (row.op) {
    case 'set': {
      const id = Number(row.target_id);
      const cur = cat!.query(`SELECT ${row.field} AS v FROM ${row.target_table} WHERE id = ?`).get(id) as { v: unknown } | null;
      if (!cur) throw new Error('The row is gone');
      if (!sameValue(cur.v, to)) throw new Error(`${row.target_table}.${row.field} changed since this fix; not reverted`);
      cat!.transaction(() => setColumns(cat!, row.target_table, id, { [row.field]: from ?? null }))();
      said = `Restored ${row.target_table} ${id} ${row.field}`;
      break;
    }
    case 'insert-album': {
      const id = Number(row.target_id);
      if (cat!.query('SELECT 1 FROM albums WHERE id = ?').get(id)) cat!.transaction(() => deleteCatalogRow(cat!, 'albums', id))();
      said = `Removed added album ${id}`;
      break;
    }
    case 'add-track': {
      const id = Number(row.target_id);
      if (to?.inserted) {
        if (cat!.query('SELECT 1 FROM recordings WHERE id = ?').get(id)) cat!.transaction(() => deleteCatalogRow(cat!, 'recordings', id))();
        said = `Removed added recording ${id}`;
      } else {
        cat!.transaction(() => unlinkTrack(cat!, Number(to?.albumId), id))();
        said = `Unlinked recording ${id} from album ${to?.albumId}`;
      }
      break;
    }
    case 'art': {
      if (from) ctx.app.prepare("UPDATE art_assets SET url = ?, status = 'found' WHERE key = ?").run(String(from), row.target_id);
      else ctx.app.prepare('DELETE FROM art_assets WHERE key = ?').run(row.target_id);
      said = `Restored artwork for ${row.target_id}`;
      break;
    }
    case 'value': {
      if (row.from_value) ctx.app.prepare('UPDATE heal_values SET value = ? WHERE key = ?').run(row.from_value, row.target_id);
      else ctx.app.prepare('DELETE FROM heal_values WHERE key = ?').run(row.target_id);
      said = `Restored healed value ${row.target_id}`;
      break;
    }
    case 'flag': {
      ctx.app.prepare('DELETE FROM heal_flags WHERE key = ?').run(row.target_id);
      said = `Removed flag ${row.target_id}`;
      break;
    }
    case 'merge-artist': {
      const rec = to as ArtistMergeRecord & { flagKey?: string };
      cat!.transaction(() => unmergeArtist(cat!, rec))();
      // The pair goes back on the review list: someone thought they were one artist
      if (rec.flagKey) ctx.app.prepare("UPDATE heal_flags SET status = 'open' WHERE key = ?").run(rec.flagKey);
      said = `Split artist ${rec.from} from ${rec.to} again (${rec.albums.length} release(s), ${rec.credits.length} credit(s) moved back)`;
      break;
    }
    default:
      throw new Error(`Unknown op ${row.op}`);
  }
  ctx.app.prepare("UPDATE heal_log SET reverted_at = datetime('now'), reverted_by = ? WHERE id = ?").run(by, logId);
  // A reverted fix is not redone by itself: the job waits until someone asks for it again on purpose
  ctx.app
    .prepare("UPDATE heal_jobs SET status = 'reverted', note = ?, next_try_at = datetime('now', '+3650 days') WHERE key = ?")
    .run(`reverted heal_log ${logId}`, row.job_key);
  return said;
}
