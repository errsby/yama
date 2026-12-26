/** Live settings of an account: the saved place (a town, only when chosen), radius, units and alerts. */
import type { Database } from 'bun:sqlite';
import { DEFAULT_USER_ID, db as defaultDb } from '../db';
import { AccountError } from '../accounts';
import { DEFAULT_LIVE_PREFS, RADIUS_MAX_KM, RADIUS_MIN_KM, type LivePrefs } from '../../src/services/live';
import { placeById, publicPlace } from './places';
import { num } from './store';

export const LIVE_PREFS_KEY = 'live';

const read = (userId: string, db: Database): Record<string, any> => {
  try {
    const row = db.query('SELECT value FROM user_settings WHERE user_id = ? AND key = ?').get(userId, LIVE_PREFS_KEY) as { value: string } | null;
    const v = JSON.parse(row?.value || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
};

export function getLivePrefs(userId: string | null, db: Database = defaultDb): LivePrefs {
  if (!userId || userId === DEFAULT_USER_ID) return { ...DEFAULT_LIVE_PREFS, alerts: { ...DEFAULT_LIVE_PREFS.alerts } };
  const raw = read(userId, db);
  const place = num(raw.homeId) !== null ? placeById(Number(raw.homeId), db) : null;
  const alerts = { ...DEFAULT_LIVE_PREFS.alerts };
  for (const k of Object.keys(alerts) as (keyof typeof alerts)[]) if (typeof raw.alerts?.[k] === 'boolean') alerts[k] = raw.alerts[k];
  return {
    home: place ? publicPlace(place) : null,
    radiusKm: Math.min(RADIUS_MAX_KM, Math.max(RADIUS_MIN_KM, num(raw.radiusKm) ?? DEFAULT_LIVE_PREFS.radiusKm)),
    units: raw.units === 'mi' ? 'mi' : 'km',
    alerts,
  };
}

/** Saves the parts given. A home is a place from the list, by id: a position is never accepted or stored. */
export function setLivePrefs(userId: string, patch: Record<string, any>, db: Database = defaultDb): LivePrefs {
  if (!userId || userId === DEFAULT_USER_ID) throw new AccountError('Sign in to save this', 401);
  const raw = read(userId, db);
  if (patch.homeId === null) delete raw.homeId;
  else if (patch.homeId !== undefined) {
    const place = placeById(Number(patch.homeId), db);
    if (!place) throw new AccountError('That place isn’t in the list');
    raw.homeId = place.id;
  }
  if (num(patch.radiusKm) !== null) raw.radiusKm = Math.min(RADIUS_MAX_KM, Math.max(RADIUS_MIN_KM, Number(patch.radiusKm)));
  if (patch.units === 'km' || patch.units === 'mi') raw.units = patch.units;
  if (patch.alerts && typeof patch.alerts === 'object') {
    raw.alerts = { ...raw.alerts };
    for (const k of Object.keys(DEFAULT_LIVE_PREFS.alerts)) if (typeof patch.alerts[k] === 'boolean') raw.alerts[k] = patch.alerts[k];
  }
  db.prepare('INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value').run(userId, LIVE_PREFS_KEY, JSON.stringify(raw));
  return getLivePrefs(userId, db);
}
