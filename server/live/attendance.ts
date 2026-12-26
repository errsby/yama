/**
 * Who is interested, going or was there. It says where someone will be, so every read goes through canSeeShow:
 * the owner's Shows setting (friends by default) or that show's own choice, on top of their profile privacy,
 * blocks and offline accounts. Counts are only ever made from people the viewer may see.
 */
import type { Database } from 'bun:sqlite';
import { AccountError, countAttempt } from '../accounts';
import { publicPerson, recordActivity, type Person } from '../activity';
import { DEFAULT_USER_ID, db as defaultDb } from '../db';
import { relationBetween, visibilityFor } from '../social';
import { isBlockedEitherWay, isOffline } from '../socialSafety';
import { audienceAllows } from '../../src/services/privacy';
import { LIVE_NOTE_MAX, isAttendanceStatus, isLiveAudience, type AttendanceStatus, type LiveAudience, type LivePerson, type MyAttendance } from '../../src/services/live';
import { friendGoing, withdrawFriendGoing } from './notify';
import { placeholders, resolveEventId, str } from './store';

export interface AttendanceRow {
  user_id: string;
  event_id: string;
  status: AttendanceStatus;
  audience: LiveAudience | null;
  company: number;
  rating: number | null;
  note: string;
  updated_at: string;
}

const signedIn = (id: string | null | undefined): id is string => Boolean(id) && id !== DEFAULT_USER_ID;

/** May the viewer see that `ownerId` marked a show with this audience? */
export function canSeeShow(ownerId: string, viewerId: string | null, audience: LiveAudience | null, db: Database = defaultDb): boolean {
  if (signedIn(viewerId) && ownerId === viewerId) return true;
  if (isOffline(ownerId) || (viewerId && isBlockedEitherWay(viewerId, ownerId, db))) return false;
  const vis = visibilityFor(ownerId, viewerId, db);
  if (!vis.profile) return false;
  const rel = signedIn(viewerId) && !isOffline(viewerId) ? relationBetween(viewerId, ownerId, db) : { self: false, friends: false };
  return audienceAllows(audience ?? vis.settings.shows, rel);
}

export const attendanceOf = (userId: string, eventId: string, db: Database = defaultDb): AttendanceRow | null =>
  db.query('SELECT * FROM live_attendance WHERE user_id = ? AND event_id = ?').get(userId, eventId) as AttendanceRow | null;

export const publicMine = (r: AttendanceRow | null): MyAttendance | null =>
  r ? { status: r.status, audience: r.audience, company: Boolean(r.company), rating: r.rating, note: r.note } : null;

/** The viewer's own marks, and the people they may see, for a page of shows. `everyone`: beyond the people they follow. */
export function attendanceFor(viewerId: string | null, eventIds: string[], opts: { everyone?: boolean } = {}, db: Database = defaultDb): Map<string, { mine: MyAttendance | null; people: LivePerson[] }> {
  const out = new Map<string, { mine: MyAttendance | null; people: LivePerson[] }>(eventIds.map(id => [id, { mine: null, people: [] }]));
  if (!signedIn(viewerId) || !eventIds.length) return out;
  for (const r of db.query(`SELECT * FROM live_attendance WHERE user_id = ? AND event_id IN (${placeholders(eventIds.length)})`).all(viewerId, ...eventIds) as AttendanceRow[]) out.get(r.event_id)!.mine = publicMine(r);
  if (isOffline(viewerId)) return out;
  const rows = db
    .query(
      `SELECT a.*, u.id, u.username, u.display_name AS displayName, COALESCE(u.avatar_url, '') AS avatarUrl,
              EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followee_id = u.id) AS followed
         FROM live_attendance a JOIN users u ON u.id = a.user_id AND u.status = 'active' AND u.username IS NOT NULL
        WHERE a.event_id IN (${placeholders(eventIds.length)}) AND a.user_id <> ?
          ${opts.everyone ? '' : 'AND EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followee_id = u.id)'}
        ORDER BY followed DESC, a.status = 'going' DESC, a.updated_at DESC LIMIT 2000`
    )
    .all(viewerId, ...eventIds, viewerId, ...(opts.everyone ? [] : [viewerId])) as (AttendanceRow & Person)[];
  const seen = new Map<string, boolean>();
  for (const r of rows) {
    const key = `${r.user_id}|${r.audience ?? ''}`;
    let ok = seen.get(key);
    if (ok === undefined) seen.set(key, (ok = canSeeShow(r.user_id, viewerId, r.audience, db)));
    if (!ok) continue;
    const person: LivePerson = { ...publicPerson(r), status: r.status, company: Boolean(r.company) && r.status !== 'went' };
    if (opts.everyone && r.status === 'went' && (r.rating !== null || r.note)) {
      const vis = visibilityFor(r.user_id, viewerId, db);
      if (vis.ratings && r.rating !== null) person.rating = r.rating;
      if (vis.notes && r.note) person.note = r.note;
    }
    out.get(r.event_id)!.people.push(person);
  }
  return out;
}

interface EventForMark {
  id: string;
  name: string;
  status: string;
  past_after: number;
  starts_at: number;
}

/**
 * Marks a show, changes the mark, or takes it back (status null). Before the show: interested or going.
 * Once it has started: "I was there", with an optional rating and note.
 */
export function setAttendance(userId: string, rawEventId: string, input: Record<string, unknown>, db: Database = defaultDb, now = Date.now()): MyAttendance | null {
  if (!signedIn(userId)) throw new AccountError('Sign in to mark shows', 401);
  const eventId = resolveEventId(rawEventId, db);
  const event = eventId ? (db.query('SELECT id, name, status, past_after, starts_at FROM live_events WHERE id = ?').get(eventId) as EventForMark | null) : null;
  if (!event || !eventId) throw new AccountError('That show isn’t listed any more', 404);
  countAttempt(`live-mark|${userId}`, 240);
  const before = attendanceOf(userId, eventId, db);

  if (input.status === null) {
    db.prepare('DELETE FROM live_attendance WHERE user_id = ? AND event_id = ?').run(userId, eventId);
    db.prepare("DELETE FROM reactions WHERE owner_id = ? AND subject_type = 'event' AND subject_id = ?").run(userId, eventId);
    withdrawFriendGoing(userId, eventId, db);
    return null;
  }
  const status = input.status === undefined ? before?.status : input.status;
  if (!isAttendanceStatus(status)) throw new AccountError('Choose interested or going');
  const started = event.starts_at <= now;
  const past = event.past_after <= now;
  if (status === 'went' && !started) throw new AccountError('You can say you were there once the show has started');
  if (status === 'went' && event.status === 'cancelled') throw new AccountError('This show was cancelled');
  // An old mark can still be edited (its audience), but not made for a show that is over
  if (status !== 'went' && past && status !== before?.status) throw new AccountError('This show has been. You can say you were there');
  if (input.audience !== undefined && input.audience !== null && !isLiveAudience(input.audience)) throw new AccountError('Unknown audience');
  const audience = input.audience === undefined ? (before?.audience ?? null) : (input.audience as LiveAudience | null);
  const company = status === 'went' ? false : input.company === undefined ? Boolean(before?.company) : input.company === true;
  let rating = before?.rating ?? null;
  let note = before?.note ?? '';
  if (input.rating !== undefined || input.note !== undefined) {
    if (status !== 'went') throw new AccountError('Rate a show after you’ve been');
    if (input.rating === null) rating = null;
    else if (input.rating !== undefined) {
      const r = Number(input.rating);
      if (!Number.isFinite(r) || r < 0 || r > 100) throw new AccountError('Ratings go from 0 to 100');
      rating = Math.round(r) || null;
    }
    if (input.note !== undefined) note = str(input.note, LIVE_NOTE_MAX * 2).slice(0, LIVE_NOTE_MAX);
  }
  db.prepare(
    `INSERT INTO live_attendance (user_id, event_id, status, audience, company, rating, note) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id, event_id) DO UPDATE SET status = excluded.status, audience = excluded.audience, company = excluded.company,
       rating = excluded.rating, note = excluded.note, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
  ).run(userId, eventId, status, audience, company ? 1 : 0, rating, note);
  const after = attendanceOf(userId, eventId, db)!;
  // The feed checks who may see it each time it is read, so a private mark is recorded and simply never shown
  if (status !== before?.status) recordActivity(userId, 'show', 'event', eventId, { name: event.name }, db);
  if (status === 'going' && !past) {
    if (before?.status !== 'going' || before.audience !== audience) {
      withdrawFriendGoing(userId, eventId, db);
      friendGoing(userId, eventId, audience, db);
    }
  } else withdrawFriendGoing(userId, eventId, db);
  return publicMine(after);
}
