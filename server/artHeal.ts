/**
 * Artwork healing now lives in smart healing (server/heal/, the 'art' kind). This file keeps the art
 * healer's old entry points working for the routes and tests that use them, on top of that one system.
 * art_assets is still where found artwork is kept.
 */
import type { Database } from 'bun:sqlite';
import { db as defaultDb } from './db';
import { fillTreeHealed, requestHeal, scanLibraries, settleHealForTests, startHealing } from './heal';
import { artKey as healArtKey, setArtFinderForTests as setFinder } from './heal/kinds/art';

export type ArtKind = 'artist' | 'album';
export interface ArtRequest {
  kind: ArtKind;
  artist: string;
  album?: string;
  broken?: string;
}

export const artKey = (req: Pick<ArtRequest, 'kind' | 'artist' | 'album'>) => healArtKey({ target: req.kind, artist: req.artist, album: req.album });

/** The art healer's answer shape: the URL, '' when there is none (yet), null while a job is on it. */
export function requestArt(rawItems: unknown, db: Database = defaultDb): { results: Array<string | null> } {
  const items = (Array.isArray(rawItems) ? rawItems : []).slice(0, 24);
  const answers = requestHeal(items, 'render', db);
  return {
    results: answers.map(a => (a.status === 'fixed' ? (typeof a.value === 'string' ? a.value : '') : a.status === 'pending' ? null : '')),
  };
}

export const setArtFinderForTests = setFinder;
export const settleArtJobsForTests = (db: Database = defaultDb) => settleHealForTests(db);
export const scanForMissingArt = (db: Database = defaultDb, limit = 40) => scanLibraries(db, limit, ['art']);
export const fillTreeArt = fillTreeHealed;
export const startArtJobs = () => startHealing();

export function artStats(db: Database = defaultDb): Record<string, number> {
  const out: Record<string, number> = { queued: 0, found: 0, none: 0 };
  for (const r of db.query("SELECT status, COUNT(*) AS n FROM heal_jobs WHERE kind = 'art' GROUP BY status").all() as { status: string; n: number }[]) {
    const k = r.status === 'fixed' ? 'found' : r.status;
    out[k] = (out[k] || 0) + r.n;
  }
  return out;
}
