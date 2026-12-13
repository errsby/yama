/**
 * Append-only merge logic for the Recently Played system crate.
 *
 * Deezer only exposes a sliding window of the most recent plays. FMSort keeps its own
 * permanent log: each sync prepends the plays that are new since the last sync and never
 * deletes or replaces existing rows. Replays of the same track are separate rows.
 *
 * `played_at` semantics on stored rows:
 *   - NULL → legacy row written by the old "delete & replace" sync (pre-migration 005)
 *   - 0    → synced by the append-only sync, but Deezer gave no play timestamp
 *   - > 0  → unix seconds of the play, as reported by Deezer
 */

export interface PlayEntry {
  /** Stable track key, e.g. `deezer-12345` */
  key: string;
  /** Unix seconds of the play, or null/0 when unknown */
  playedAt: number | null;
}

export interface MergePlan<T extends PlayEntry> {
  /** Fetched plays to insert, newest first */
  toInsert: T[];
  /** Legacy rows (by index into `existing`) to drop because the fetched window re-supplies them */
  dropLegacyIndexes: number[];
}

/** Max number of consecutive rows compared when aligning a fetched window without timestamps */
const ALIGN_WINDOW = 25;

/**
 * Decide which fetched plays are new.
 * @param fetched  Deezer history window, newest first (may contain the same track several times)
 * @param existing Stored log, newest first
 */
export function planRecentlyPlayedMerge<T extends PlayEntry>(fetched: T[], existing: PlayEntry[]): MergePlan<T> {
  if (fetched.length === 0) return { toInsert: [], dropLegacyIndexes: [] };
  if (existing.length === 0) return { toInsert: fetched, dropLegacyIndexes: [] };

  // One-time upgrade from the legacy snapshot (deduped, no timestamps): the fetched window
  // re-supplies those tracks (now with replays + timestamps), so legacy rows covered by the
  // window are swapped for the fresh ones. Legacy rows outside the window are older plays
  // and are kept below the new rows. Nothing is lost.
  if (existing.every(e => e.playedAt === null)) {
    const fetchedKeys = new Set(fetched.map(f => f.key));
    const dropLegacyIndexes: number[] = [];
    existing.forEach((e, i) => {
      if (fetchedKeys.has(e.key)) dropLegacyIndexes.push(i);
    });
    return { toInsert: fetched, dropLegacyIndexes };
  }

  // Timestamp path: everything played after the newest stored play is new.
  const latestTs = existing.reduce((max, e) => (e.playedAt && e.playedAt > max ? e.playedAt : max), 0);
  const fetchedHasTs = fetched.every(f => typeof f.playedAt === 'number' && f.playedAt > 0);
  if (latestTs > 0 && fetchedHasTs) {
    const keysAtLatest = new Set(existing.filter(e => e.playedAt === latestTs).map(e => e.key));
    return {
      toInsert: fetched.filter(f => f.playedAt! > latestTs || (f.playedAt === latestTs && !keysAtLatest.has(f.key))),
      dropLegacyIndexes: [],
    };
  }

  // No timestamps: align the fetched window against the head of the stored log.
  // The smallest offset k where fetched[k..] lines up with existing[0..] means fetched[0..k) are new plays.
  const head = existing.filter(e => e.playedAt !== null); // ignore any remaining legacy rows when aligning
  const ref = head.length > 0 ? head : existing;
  for (let k = 0; k < fetched.length; k++) {
    const n = Math.min(fetched.length - k, ref.length, ALIGN_WINDOW);
    let matches = true;
    for (let i = 0; i < n; i++) {
      if (fetched[k + i]!.key !== ref[i]!.key) {
        matches = false;
        break;
      }
    }
    if (matches) return { toInsert: fetched.slice(0, k), dropLegacyIndexes: [] };
  }

  // No overlap at all: more plays happened since the last sync than Deezer's window holds.
  return { toInsert: fetched, dropLegacyIndexes: [] };
}

/** Normalise the many shapes Deezer uses for a play timestamp into unix seconds (or null). */
export function parsePlayedAt(item: any): number | null {
  if (!item || typeof item !== 'object') return null;
  const candidates = [
    item.timestamp, item.TIMESTAMP,
    item.TS, item.ts,
    item.LISTEN_TIMESTAMP, item.listen_timestamp,
    item.LISTENED_AT, item.listened_at,
    item.PLAYED_AT, item.played_at,
  ];
  for (const raw of candidates) {
    if (raw === undefined || raw === null || raw === '') continue;
    let secs: number | null = null;
    if (typeof raw === 'number') {
      secs = raw;
    } else if (typeof raw === 'string') {
      if (/^\d+$/.test(raw.trim())) secs = parseInt(raw.trim(), 10);
      else {
        const ms = Date.parse(raw);
        if (!isNaN(ms)) secs = ms / 1000;
      }
    }
    if (secs === null || !isFinite(secs)) continue;
    if (secs > 1e12) secs = secs / 1000; // milliseconds
    secs = Math.floor(secs);
    // Sanity range: Deezer launched 2007; reject anything absurd
    if (secs > 1167609600 && secs < 4102444800) return secs;
  }
  return null;
}
