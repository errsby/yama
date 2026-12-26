/**
 * Live alerts, through the existing notifications. Four kinds, each with its own switch (prefs.alerts):
 *   show_friend    a friend is going to a show you marked
 *   show_near      an artist in your library announced a show near your saved place
 *   show_changed   a show you marked was cancelled, postponed or moved
 *   show_reminder  a show you're going to is tomorrow
 * live_notices remembers what each account was told, so nothing repeats, and new shows are capped per day.
 */
import type { Database } from 'bun:sqlite';
import { DEFAULT_USER_ID, db as defaultDb, getSetting, setSetting } from '../db';
import { createNotification } from '../socialSafety';
import { addDays, distanceKm, liveTitle, wallClock, zonedTime, type LiveAudience } from '../../src/services/live';
import { isSameArtist, libraryArtists } from './artists';
import { canSeeShow } from './attendance';
import type { EventChange } from './ingest';
import { LIVE_PREFS_KEY, getLivePrefs } from './prefs';
import { fixtureSql } from './store';

export const NEARBY_PER_DAY = 3;
const DAY = 86_400_000;
const REST_DAYS = 14;

/** Records that an account is being told something. False when it already was. */
function once(userId: string, key: string, db: Database, now = Date.now()): boolean {
  return db.prepare('INSERT OR IGNORE INTO live_notices (user_id, key, created_at) VALUES (?, ?, ?)').run(userId, key, now).changes > 0;
}

interface Facts {
  id: string;
  kind: 'concert' | 'festival';
  name: string;
  status: string;
  date: string;
  time: string | null;
  tz: string;
  venue: string;
  city: string;
  past_after: number;
  lat: number | null;
  lng: number | null;
}
const FACTS = `SELECT e.id, e.kind, e.name, e.status, e.local_date AS date, e.local_time AS time, e.tz, e.past_after, e.lat, e.lng, COALESCE(v.name, '') AS venue, COALESCE(v.city, '') AS city
                 FROM live_events e LEFT JOIN live_venues v ON v.id = e.venue_id`;
const billOf = (id: string, db: Database) => db.query('SELECT name, name_key, mbid, headliner FROM live_event_artists WHERE event_id = ? ORDER BY position').all(id) as { name: string; name_key: string; mbid: string; headliner: number }[];
const dataFor = (e: Facts, db: Database) => ({
  name: liveTitle({ kind: e.kind, name: e.name, artists: billOf(e.id, db).map(a => ({ name: a.name, mbid: a.mbid, headliner: Boolean(a.headliner), image: '' })) }),
  date: e.date,
  time: e.time,
  venue: e.venue,
  city: e.city,
  type: 'event',
});

/** Tells friends who marked the same show, when they may see it. */
export function friendGoing(actorId: string, eventId: string, audience: LiveAudience | null, db: Database = defaultDb): void {
  const e = db.query(`${FACTS} WHERE e.id = ?`).get(eventId) as Facts | null;
  if (!e || e.status === 'cancelled') return;
  const others = db
    .query("SELECT a.user_id FROM live_attendance a JOIN follows f ON f.follower_id = a.user_id AND f.followee_id = ? WHERE a.event_id = ? AND a.user_id <> ? AND a.status IN ('interested', 'going') LIMIT 500")
    .all(actorId, eventId, actorId) as { user_id: string }[];
  for (const { user_id } of others) {
    if (!getLivePrefs(user_id, db).alerts.friends || !canSeeShow(actorId, user_id, audience, db)) continue;
    // Going, not going, going again: told the first time only
    if (!once(user_id, `friend:${eventId}:${actorId}`, db)) continue;
    createNotification({ userId: user_id, kind: 'show_friend', actorId, subjectType: 'event', subjectId: eventId, data: dataFor(e, db) }, db);
  }
}

/** Takes back alerts nobody has read yet when the mark behind them is gone or hidden. */
export function withdrawFriendGoing(actorId: string, eventId: string, db: Database = defaultDb): void {
  const rows = db.query("SELECT id, user_id FROM notifications WHERE kind = 'show_friend' AND actor_id = ? AND subject_id = ? AND read_at IS NULL").all(actorId, eventId) as { id: string; user_id: string }[];
  for (const r of rows) {
    db.prepare('DELETE FROM notifications WHERE id = ?').run(r.id);
    db.prepare('DELETE FROM live_notices WHERE user_id = ? AND key = ?').run(r.user_id, `friend:${eventId}:${actorId}`);
  }
}

/** Everyone who marked a show that moved or was called off. */
export function announceChanges(changes: EventChange[], db: Database = defaultDb): void {
  for (const c of changes) {
    if (c.isNew || (!c.status && !c.date)) continue;
    const people = db.query("SELECT user_id FROM live_attendance WHERE event_id = ? AND status IN ('interested', 'going')").all(c.eventId) as { user_id: string }[];
    if (!people.length) continue;
    const e = db.query(`${FACTS} WHERE e.id = ?`).get(c.eventId) as Facts | null;
    if (!e || e.past_after <= Date.now()) continue;
    const what = e.status === 'cancelled' ? 'cancelled' : e.status === 'postponed' ? 'postponed' : c.date ? 'moved' : c.status && (c.status.from === 'cancelled' || c.status.from === 'postponed') ? 'back' : '';
    if (!what || (what === 'cancelled' && !c.status)) continue;
    for (const { user_id } of people) {
      if (!getLivePrefs(user_id, db).alerts.changes || !once(user_id, `change:${e.id}:${what}:${e.date}`, db)) continue;
      createNotification({ userId: user_id, kind: 'show_changed', subjectType: 'event', subjectId: e.id, data: { ...dataFor(e, db), change: what, previousDate: c.date?.from ?? null } }, db);
    }
  }
}

/** The day before a show you're going to, from mid-morning at the venue. */
export function remindTomorrow(db: Database = defaultDb, now = Date.now()): number {
  let sent = 0;
  const rows = db
    .query(`SELECT a.user_id, e.id FROM live_attendance a JOIN live_events e ON e.id = a.event_id WHERE a.status = 'going' AND e.status IN ('scheduled', 'rescheduled') AND e.starts_at BETWEEN ? AND ? AND ${fixtureSql()}`)
    .all(now, now + 2 * DAY) as { user_id: string; id: string }[];
  for (const r of rows) {
    const e = db.query(`${FACTS} WHERE e.id = ?`).get(r.id) as Facts;
    const tz = e.tz || 'UTC';
    const here = wallClock(now, tz);
    if (addDays(here.date, 1) !== e.date || now < zonedTime(here.date, '10:00', tz)) continue;
    if (!getLivePrefs(r.user_id, db).alerts.reminders || !once(r.user_id, `remind:${e.id}:${e.date}`, db, now)) continue;
    if (createNotification({ userId: r.user_id, kind: 'show_reminder', subjectType: 'event', subjectId: e.id, data: dataFor(e, db) }, db)) sent++;
  }
  return sent;
}

/** New shows by artists in someone's library, near the place they saved. */
export function announceNearby(db: Database = defaultDb, now = Date.now()): number {
  const since = Number(getSettingFrom(db, 'live_near_cursor') || now);
  setSettingIn(db, 'live_near_cursor', String(now));
  const fresh = db
    .query(`${FACTS} WHERE e.first_seen_at >= ? AND e.first_seen_at < ? AND e.announced = 1 AND e.merged_into IS NULL AND e.status <> 'cancelled' AND e.past_after > ? AND e.lat IS NOT NULL AND ${fixtureSql()} LIMIT 20000`)
    .all(since, now, now) as Facts[];
  if (!fresh.length) return 0;
  const bills = new Map(fresh.map(e => [e.id, billOf(e.id, db)]));
  const users = db
    .query("SELECT s.user_id FROM user_settings s JOIN users u ON u.id = s.user_id AND u.status = 'active' WHERE s.key = ? AND s.value LIKE '%\"homeId\"%'")
    .all(LIVE_PREFS_KEY) as { user_id: string }[];
  let sent = 0;
  for (const { user_id } of users) {
    if (user_id === DEFAULT_USER_ID) continue;
    const prefs = getLivePrefs(user_id, db);
    if (!prefs.home || !prefs.alerts.nearby) continue;
    const library = libraryArtists(user_id, db);
    const byArtist = new Map<string, { score: number; name: string; events: Facts[] }>();
    for (const e of fresh) {
      if (distanceKm(prefs.home.lat, prefs.home.lng, e.lat!, e.lng!) > prefs.radiusKm) continue;
      for (const a of bills.get(e.id)!) {
        const mine = library.get(a.name_key);
        if (!mine || !isSameArtist(a, mine.name)) continue;
        const entry = byArtist.get(mine.key) ?? { score: mine.score, name: mine.name, events: [] };
        entry.events.push(e);
        byArtist.set(mine.key, entry);
        break;
      }
    }
    const today = Number((db.query("SELECT COUNT(*) AS c FROM live_notices WHERE user_id = ? AND key LIKE 'near:%' AND created_at > ?").get(user_id, now - DAY) as { c: number }).c);
    let left = NEARBY_PER_DAY - today;
    for (const [key, entry] of [...byArtist].sort((a, b) => b[1].score - a[1].score)) {
      if (left <= 0) break;
      // One alert for an artist's run of dates, then quiet about them for two weeks
      db.prepare('DELETE FROM live_notices WHERE user_id = ? AND key = ? AND created_at < ?').run(user_id, `near:${key}`, now - REST_DAYS * DAY);
      const shows = entry.events.filter(e => !db.query('SELECT 1 FROM live_attendance WHERE user_id = ? AND event_id = ?').get(user_id, e.id)).sort((a, b) => a.date.localeCompare(b.date));
      const first = shows[0];
      if (!first || !once(user_id, `near:${key}`, db, now)) continue;
      if (createNotification({ userId: user_id, kind: 'show_near', subjectType: 'event', subjectId: first.id, data: { ...dataFor(first, db), artist: entry.name, more: shows.length - 1 } }, db)) {
        sent++;
        left--;
      }
    }
  }
  return sent;
}

// The settings helpers work on the app's own database; tests bring theirs
const getSettingFrom = (db: Database, key: string) => (db === defaultDb ? getSetting(key) : (db.query('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | null)?.value ?? null);
const setSettingIn = (db: Database, key: string, value: string) => {
  if (db === defaultDb) setSetting(key, value);
  else db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value);
};

export function liveAlertsTick(db: Database = defaultDb): void {
  announceNearby(db);
  remindTomorrow(db);
}
