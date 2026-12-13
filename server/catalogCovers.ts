/**
 * Self-healing album covers.
 *
 * World Sync stores a guessed Cover Art Archive URL for every MusicBrainz release group, and about a third
 * of them do not exist. Catalog responses point those covers at /api/media/cover/:mbid instead; the first
 * view checks the link and, if it is dead, asks smart healing for the cover (server/heal/).
 */
import { catalogDb } from './catalogDb';
import { coverUrl } from './catalogStore';
import { ALBUM_ROW, mbidBlob } from './catalogWrite';
import { healNow } from './heal';

const MAX_REMEMBERED = 20_000;
const MAX_PARALLEL_LOOKUPS = 6;

const resolved = new Map<string, string>(); // mbid -> working URL
const inFlight = new Map<string, Promise<string | null>>();
let activeLookups = 0;
const waiting: Array<() => void> = [];

async function withLookupSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeLookups >= MAX_PARALLEL_LOOKUPS) await new Promise<void>(resolve => waiting.push(resolve));
  else activeLookups++;
  try {
    return await fn();
  } finally {
    const next = waiting.shift();
    if (next) next(); // hand the slot over
    else activeLookups--;
  }
}

async function lookUpCover(mbid: string): Promise<string | null> {
  const blob = mbidBlob(mbid);
  if (!blob) return null;
  const row = catalogDb.query(`${ALBUM_ROW} WHERE al.mbid = ?`).get(blob) as any;
  if (!row) return null;
  // Already repaired (here or by the harvester), or already known to have no cover anywhere
  if (row.cover !== null) {
    const url = coverUrl(row.cover, row.mbid, 500);
    return /^https?:/.test(url) ? url : null;
  }
  const guess = `https://coverartarchive.org/release-group/${mbid}/front-250`;
  const head = await fetch(guess, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(6000) });
  if (head.status < 400) return guess;
  if (head.status !== 404) throw new Error(`Cover Art Archive ${head.status}`);

  // Missing at the Cover Art Archive: smart healing finds it (local catalogue, then Deezer), keeps the URL
  // for everyone and, when catalogue writes are on, saves it on the release (server/heal/kinds/art.ts)
  const answer = await healNow({ kind: 'art', target: 'album', artist: row.artist_name, album: row.title, catalogAlbumId: row.id }, 8000);
  if (answer.status === 'fixed' && typeof answer.value === 'string') return answer.value;
  if (answer.status === 'none') return null;
  throw new Error('Cover lookup still running');
}

/** Working image URL for a release group, null if none exists. Throws if that could not be determined. */
export async function resolveAlbumCover(mbid: string): Promise<string | null> {
  const known = resolved.get(mbid);
  if (known) return known;
  let pending = inFlight.get(mbid);
  if (!pending) {
    pending = withLookupSlot(() => lookUpCover(mbid)).finally(() => inFlight.delete(mbid));
    inFlight.set(mbid, pending);
  }
  const url = await pending;
  if (url) {
    if (resolved.size >= MAX_REMEMBERED) resolved.clear();
    resolved.set(mbid, url);
  }
  return url;
}
