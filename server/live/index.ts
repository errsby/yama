/** Live: concerts and festivals. See README.md in this folder. */
import type { Database } from 'bun:sqlite';
import { db as defaultDb } from '../db';
import { announceChanges, liveAlertsTick } from './notify';
import { seedPlaces } from './places';
import { setChangeListener, startLiveRefresh } from './refresh';
import { fixturesAllowed, liveReady, setLiveCatalog } from './store';

export { exportLive, handleLiveRoute } from './routes';

/** Loads the places once, then starts the background refresh. Returns how to stop it. */
export function startLive(opts: { catalog?: Database | null; db?: Database } = {}): () => void {
  const db = opts.db ?? defaultDb;
  setLiveCatalog(opts.catalog ?? null);
  if (!liveReady(db)) return () => {};
  if (!fixturesAllowed() && process.env.MIGRATIONS_LOCKED !== 'true') {
    db.exec(`DELETE FROM live_attendance WHERE event_id IN (SELECT id FROM live_events WHERE fixture = 1);
             DELETE FROM live_listings WHERE event_id IN (SELECT id FROM live_events WHERE fixture = 1);
             DELETE FROM live_event_artists WHERE event_id IN (SELECT id FROM live_events WHERE fixture = 1);
             DELETE FROM live_events WHERE fixture = 1;`);
  }
  setChangeListener(announceChanges);
  let stop = () => {};
  let stopped = false;
  seedPlaces(db)
    .catch(err => console.warn('[live] places not loaded:', err instanceof Error ? err.message : err))
    .finally(() => {
      if (!stopped) stop = startLiveRefresh(liveAlertsTick, db);
    });
  return () => {
    stopped = true;
    stop();
  };
}
