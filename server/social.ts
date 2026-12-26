/**
 * Usernames, follows and public profiles. No HTTP here; see socialRoutes.ts.
 * Two accounts that follow each other are friends: derived from `follows`, never stored.
 */
import type { Database } from 'bun:sqlite';
import { DEFAULT_USER_ID, db as defaultDb, getFullTree, getUserSetting, setUserSetting } from './db';
import { normalizeLayout, withoutHidden, type ProfileLayout } from '../src/services/profileLayout';
import { fillTreeArt } from './artHeal';
import { AccountError, countAttempt, logAccountEvent, type Actor } from './accounts';
import { normalizeUsername, pickUsername, usernameProblem } from '../src/services/usernames';
import { isSystemNode } from '../src/types';
import { audienceAllows, type PrivacyItem, type PrivacySettings } from '../src/services/privacy';
import { recordFollow } from './activity';
import { ownLevel, publicLevel } from './levels';
import { hayMatches, parseSearchQuery, searchHay } from '../src/services/searchText';
import { blockedWithViewerSql, createNotification, getPrivacy, isBlockedEitherWay, isOffline, withdrawNotification } from './socialSafety';

export interface Relation {
  /** The viewer is looking at their own profile. */
  self: boolean;
  following: boolean;
  followedBy: boolean;
  friends: boolean;
}

export interface PersonSummary {
  username: string;
  displayName: string;
  avatarUrl: string;
  bio: string;
  relation: Relation;
}

const NO_RELATION: Relation = { self: false, following: false, followedBy: false, friends: false };

interface AccountRow {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  status: string;
  created_at: string;
}

const ACCOUNT_SELECT = 'SELECT id, username, display_name, avatar_url, status, created_at FROM users';

/** An account that has a public profile: active, with a username, not the Local Library user. */
function publicAccount(username: string, db: Database): AccountRow | null {
  const name = normalizeUsername(username);
  if (!name) return null;
  const row = db.query(`${ACCOUNT_SELECT} WHERE username = ?`).get(name) as AccountRow | null;
  if (!row || row.id === DEFAULT_USER_ID || row.status !== 'active') return null;
  return row;
}

/** The account, or "no one has that username" when it doesn't exist or it and the viewer blocked each other. */
function requirePublicAccount(username: string, db: Database, viewerId: string | null = null): AccountRow {
  const row = publicAccount(username, db);
  if (!row || isBlockedEitherWay(viewerId, row.id, db)) throw new AccountError('No one has that username', 404);
  // Offline accounts can't be found by anyone but themselves
  if (row.id !== viewerId && isOffline(row.id)) throw new AccountError('No one has that username', 404);
  return row;
}

/** What `viewerId` may see of `ownerId`, item by item, from the owner's privacy settings. */
export function visibilityFor(ownerId: string, viewerId: string | null, db: Database = defaultDb): Record<PrivacyItem, boolean> & { settings: PrivacySettings } {
  const settings = getPrivacy(ownerId);
  // Offline accounts are seen by no one but themselves
  if (ownerId !== viewerId && isOffline(ownerId)) {
    return { settings, profile: false, crates: false, ratings: false, notes: false, history: false, activity: false, shows: false };
  }
  // An offline viewer sees others the way a signed-out visitor does
  const rel = relationBetween(viewerId && isOffline(viewerId) && viewerId !== ownerId ? null : viewerId, ownerId, db);
  const can = (item: PrivacyItem) => audienceAllows(settings[item], rel);
  const profile = can('profile');
  return {
    settings,
    profile,
    // Everything else sits on the profile: a hidden profile hides it all
    crates: profile && can('crates'),
    ratings: profile && can('ratings'),
    notes: profile && can('notes'),
    history: profile && can('history'),
    activity: profile && can('activity'),
    shows: profile && can('shows'),
  };
}

const PRIVATE_PROFILE = 'This profile is private';

/** How the person arranged their profile (sections, picks, folders kept off it). */
export function getProfileLayout(userId: string): ProfileLayout {
  try {
    return normalizeLayout(JSON.parse(getUserSetting(userId, 'profile_layout') || '{}'));
  } catch {
    return normalizeLayout({});
  }
}

export function setProfileLayout(userId: string, raw: unknown): ProfileLayout {
  if (userId === DEFAULT_USER_ID) throw new AccountError('Sign in to arrange your profile', 401);
  countAttempt(`profile-layout|${userId}`, 120);
  const layout = normalizeLayout(raw);
  setUserSetting(userId, 'profile_layout', JSON.stringify(layout));
  return layout;
}

/** The layout as a viewer gets it: which folders are hidden is the owner's business. */
const layoutFor = (ownerId: string, self: boolean): ProfileLayout => {
  const layout = getProfileLayout(ownerId);
  return self ? layout : { ...layout, hiddenNodeIds: [] };
};

/** Profile fields the person set (bio, links), read without the rest of the auth routes. */
function profileExtras(userId: string): { displayName: string; bio: string; location: string; website: string; avatarUrl: string; accentColor: string } {
  let custom: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(getUserSetting(userId, 'local_profile') || '{}');
    if (parsed && typeof parsed === 'object') custom = parsed;
  } catch {}
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    displayName: text(custom.displayName),
    bio: text(custom.bio),
    location: text(custom.location),
    website: text(custom.website),
    avatarUrl: text(custom.avatarUrl),
    accentColor: text(custom.accentColor) || '#38bdf8',
  };
}

// ---------------------------------------------------------------------------
// Usernames
// ---------------------------------------------------------------------------

export function getUsername(userId: string, db: Database = defaultDb): string {
  return ((db.query('SELECT username FROM users WHERE id = ?').get(userId) as { username: string | null } | null)?.username) || '';
}

const isTaken = (db: Database, exceptUserId = '') => (name: string) =>
  !!db.query('SELECT 1 FROM users WHERE username = ? AND id <> ?').get(name, exceptUserId);

/** Gives a new account a free username from what it was registered with. */
export function assignUsername(userId: string, sources: string[], db: Database = defaultDb): string {
  const name = pickUsername(sources, isTaken(db, userId));
  db.prepare('UPDATE users SET username = ? WHERE id = ?').run(name, userId);
  return name;
}

/** Whether `raw` could be this person's username, and if not, why. */
export function checkUsername(raw: unknown, forUserId: string, db: Database = defaultDb) {
  const username = normalizeUsername(raw);
  const problem = usernameProblem(username) || (isTaken(db, forUserId)(username) ? 'That username is taken.' : '');
  return { username, available: !problem, problem };
}

/** Changes the username; the old profile address stops working. Keeps the profile handle in step. */
export function changeUsername(userId: string, raw: unknown, actor: Actor, db: Database = defaultDb): string {
  if (userId === DEFAULT_USER_ID) throw new AccountError('Sign in to choose a username', 401);
  const before = getUsername(userId, db);
  const { username, problem } = checkUsername(raw, userId, db);
  if (problem) throw new AccountError(problem, problem === 'That username is taken.' ? 409 : 400);
  if (username === before) return username;
  countAttempt(`username|${userId}`, 10);
  db.transaction(() => {
    try {
      db.prepare("UPDATE users SET username = ?, username_changed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(
        username,
        userId
      );
    } catch (err) {
      if (/UNIQUE/.test(String(err))) throw new AccountError('That username is taken.', 409);
      throw err;
    }
    const raw = getUserSetting(userId, 'local_profile');
    let profile: Record<string, unknown> = {};
    try {
      profile = JSON.parse(raw || '{}') || {};
    } catch {}
    setUserSetting(userId, 'local_profile', JSON.stringify({ ...profile, handle: username }));
    logAccountEvent(userId, 'username_changed', actor, `${before || '(none)'} > ${username}`, db);
  })();
  return username;
}

// ---------------------------------------------------------------------------
// Follows
// ---------------------------------------------------------------------------

export function relationBetween(viewerId: string | null, targetId: string, db: Database = defaultDb): Relation {
  if (!viewerId || viewerId === DEFAULT_USER_ID) return NO_RELATION;
  if (viewerId === targetId) return { ...NO_RELATION, self: true };
  const following = !!db.query('SELECT 1 FROM follows WHERE follower_id = ? AND followee_id = ?').get(viewerId, targetId);
  const followedBy = !!db.query('SELECT 1 FROM follows WHERE follower_id = ? AND followee_id = ?').get(targetId, viewerId);
  return { self: false, following, followedBy, friends: following && followedBy };
}

export function followCounts(userId: string, db: Database = defaultDb) {
  const one = (sql: string) => Number((db.query(sql).get(userId) as { c: number }).c);
  return {
    followers: one('SELECT COUNT(*) AS c FROM follows f JOIN users u ON u.id = f.follower_id WHERE f.followee_id = ? AND u.status = \'active\''),
    following: one('SELECT COUNT(*) AS c FROM follows f JOIN users u ON u.id = f.followee_id WHERE f.follower_id = ? AND u.status = \'active\''),
    friends: one(`SELECT COUNT(*) AS c FROM follows a JOIN follows b ON b.follower_id = a.followee_id AND b.followee_id = a.follower_id
                  JOIN users u ON u.id = a.followee_id WHERE a.follower_id = ? AND u.status = 'active'`),
  };
}

/** Follows `username`. Following someone who already follows you makes you friends. */
export function follow(followerId: string, username: string, db: Database = defaultDb): Relation {
  if (followerId === DEFAULT_USER_ID) throw new AccountError('Sign in to follow people', 401);
  const target = requirePublicAccount(username, db, followerId);
  if (target.id === followerId) throw new AccountError('You can’t follow yourself');
  if (isOffline(followerId)) throw new AccountError('Your account is offline. Turn social features on in Settings › Privacy to follow people', 403);
  if (isOffline(target.id)) throw new AccountError('This account is offline', 403);
  // "Only me" profiles can't be followed; "Friends" ones can (that is how you become friends)
  if (getPrivacy(target.id).profile === 'self') throw new AccountError(PRIVATE_PROFILE, 403);
  countAttempt(`follow|${followerId}`, 120);
  const added = db.prepare('INSERT OR IGNORE INTO follows (follower_id, followee_id) VALUES (?, ?)').run(followerId, target.id).changes > 0;
  const relation = relationBetween(followerId, target.id, db);
  if (added) {
    createNotification({ userId: target.id, kind: relation.friends ? 'follow_back' : 'follow', actorId: followerId }, db);
    recordFollow(followerId, target.id, db);
  }
  return relation;
}

export function unfollow(followerId: string, username: string, db: Database = defaultDb): Relation {
  if (followerId === DEFAULT_USER_ID) throw new AccountError('Sign in to follow people', 401);
  const target = requirePublicAccount(username, db, followerId);
  countAttempt(`unfollow|${followerId}`, 120);
  db.prepare('DELETE FROM follows WHERE follower_id = ? AND followee_id = ?').run(followerId, target.id);
  // An unread "followed you" for a follow that no longer exists would be misleading
  withdrawNotification(target.id, 'follow', followerId, db);
  withdrawNotification(target.id, 'follow_back', followerId, db);
  return relationBetween(followerId, target.id, db);
}

/** Removes someone who follows you (they stop being a friend too). */
export function removeFollower(userId: string, username: string, db: Database = defaultDb): Relation {
  if (userId === DEFAULT_USER_ID) throw new AccountError('Sign in first', 401);
  const target = requirePublicAccount(username, db, userId);
  countAttempt(`unfollow|${userId}`, 120);
  db.prepare('DELETE FROM follows WHERE follower_id = ? AND followee_id = ?').run(target.id, userId);
  return relationBetween(userId, target.id, db);
}

export type PeopleList = 'followers' | 'following' | 'friends';

/** Drops people the viewer may not see: blocked either way, or a profile hidden from them. */
function visibleRows(rows: AccountRow[], viewerId: string | null, db: Database): AccountRow[] {
  return rows.filter(r => r.id === viewerId || (!isBlockedEitherWay(viewerId, r.id, db) && visibilityFor(r.id, viewerId, db).profile));
}

function summarize(rows: AccountRow[], viewerId: string | null, db: Database): PersonSummary[] {
  return rows.map(r => {
    const extras = profileExtras(r.id);
    return {
      username: r.username,
      displayName: extras.displayName || r.display_name,
      avatarUrl: r.avatar_url || extras.avatarUrl || '',
      bio: extras.bio.slice(0, 160),
      relation: relationBetween(viewerId, r.id, db),
    };
  });
}

export interface PeopleListOptions {
  limit?: number;
  offset?: number;
  /** Only people whose username or name contains this */
  q?: string;
  /** Followers or following without the friends (who follow both ways), for lists shown next to Friends */
  exceptFriends?: boolean;
}

/**
 * Someone's followers, the people they follow, or their friends, newest first, a page at a time.
 * `total` counts the whole list as filtered (before accounts hidden from the viewer are dropped).
 */
export function listPeople(username: string, list: PeopleList, viewerId: string | null, opts: PeopleListOptions = {}, db: Database = defaultDb) {
  const owner = requirePublicAccount(username, db, viewerId);
  if (!visibilityFor(owner.id, viewerId, db).profile) throw new AccountError(PRIVATE_PROFILE, 403);
  if (list === 'followers' && viewerId !== owner.id) throw new AccountError('Followers are only visible to the account owner', 403);
  const cap = Math.min(Math.max(Math.floor(Number(opts.limit)) || 50, 1), 200);
  const skip = Math.max(Math.floor(Number(opts.offset)) || 0, 0);
  const cols = 'u.id, u.username, u.display_name, u.avatar_url, u.status, u.created_at';
  const where: string[] = ["u.status = 'active'", 'u.username IS NOT NULL'];
  const args: Array<string | number> = [owner.id];
  const q = String(opts.q || '').trim().replace(/^@+/, '').toLowerCase().slice(0, 40);
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, m => `\\${m}`)}%`;
    where.push("(LOWER(u.username) LIKE ? ESCAPE '\\' OR LOWER(u.display_name) LIKE ? ESCAPE '\\')");
    args.push(like, like);
  }
  if (opts.exceptFriends && list === 'followers') where.push('NOT EXISTS (SELECT 1 FROM follows x WHERE x.follower_id = f.followee_id AND x.followee_id = u.id)');
  if (opts.exceptFriends && list === 'following') where.push('NOT EXISTS (SELECT 1 FROM follows x WHERE x.follower_id = u.id AND x.followee_id = f.follower_id)');
  const cond = where.join(' AND ');
  const from =
    list === 'followers'
      ? `FROM follows f JOIN users u ON u.id = f.follower_id WHERE f.followee_id = ? AND ${cond}`
      : list === 'following'
        ? `FROM follows f JOIN users u ON u.id = f.followee_id WHERE f.follower_id = ? AND ${cond}`
        : `FROM follows a JOIN follows b ON b.follower_id = a.followee_id AND b.followee_id = a.follower_id
           JOIN users u ON u.id = a.followee_id WHERE a.follower_id = ? AND ${cond}`;
  const order = list === 'friends' ? 'MAX(a.created_at, b.created_at) DESC, u.username' : 'f.created_at DESC, u.username';
  const rows = db.query(`SELECT ${cols} ${from} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...args, cap + 1, skip) as AccountRow[];
  const total = (db.query(`SELECT COUNT(*) AS c ${from}`).get(...args) as { c: number } | null)?.c ?? 0;
  const more = rows.length > cap;
  // The owner sees their own lists whole; others don't see accounts hidden from them
  const shown = viewerId === owner.id ? rows.slice(0, cap) : visibleRows(rows.slice(0, cap), viewerId, db);
  return { people: summarize(shown, viewerId, db), more, total };
}

/** People whose username or name starts with, or contains, `query`. */
export function searchPeople(query: string, viewerId: string | null, limit = 20, db: Database = defaultDb): PersonSummary[] {
  const raw = String(query || '').trim().replace(/^@+/, '').slice(0, 40);
  const q = raw.toLowerCase();
  if (!q) return [];
  const cap = Math.min(Math.max(limit, 1), 50);
  const like = `%${q.replace(/[\\%_]/g, m => `\\${m}`)}%`;
  const rows = db
    .query(
      `${ACCOUNT_SELECT} WHERE status = 'active' AND username IS NOT NULL AND id <> ?
         AND (username LIKE ? ESCAPE '\\' OR LOWER(display_name) LIKE ? ESCAPE '\\')
       ORDER BY username = ? DESC, username LIKE ? ESCAPE '\\' DESC, username LIMIT ?`
    )
    .all(DEFAULT_USER_ID, like, like, q, `${q.replace(/[\\%_]/g, m => `\\${m}`)}%`, cap * 3) as AccountRow[];
  // SQLite's LIKE/LOWER only fold A-Z: "björk", "BJÖRK", "Rene" for "René" or a straight ' for a curly ’
  // miss. Top up with the same folding every other search box uses (services/searchText).
  const folded = parseSearchQuery(raw);
  if (rows.length < cap * 3 && folded) {
    const seen = new Set(rows.map(r => r.id));
    const more = db
      .query(`${ACCOUNT_SELECT} WHERE status = 'active' AND username IS NOT NULL AND id <> ? ORDER BY username LIMIT 5000`)
      .all(DEFAULT_USER_ID) as AccountRow[];
    for (const r of more) {
      if (rows.length >= cap * 3) break;
      if (!seen.has(r.id) && hayMatches(searchHay(r.username, r.display_name), folded)) rows.push(r);
    }
  }
  return summarize(visibleRows(rows, viewerId, db).slice(0, cap), viewerId, db);
}

/**
 * People to look at when nothing is typed: newest accounts first, never the viewer. Signed in, people who
 * follow the viewer but are not followed back come first, so "Follow back" is one step away.
 */
export function discoverPeople(viewerId: string | null, limit = 12, db: Database = defaultDb): PersonSummary[] {
  const cap = Math.min(Math.max(limit, 1), 30);
  const viewer = viewerId && viewerId !== DEFAULT_USER_ID ? viewerId : '';
  const rows = db
    .query(
      `${ACCOUNT_SELECT} WHERE status = 'active' AND username IS NOT NULL AND id <> ? AND id <> ?
       ORDER BY EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = users.id AND f.followee_id = ?)
                  AND NOT EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followee_id = users.id) DESC,
                created_at DESC, username
       LIMIT ?`
    )
    .all(DEFAULT_USER_ID, viewer, viewer, viewer, cap * 3) as AccountRow[];
  return summarize(visibleRows(rows, viewerId, db).slice(0, cap), viewerId, db);
}

// ---------------------------------------------------------------------------
// Public profiles
// ---------------------------------------------------------------------------

/** What anyone can see on ymfm.pw/<username>. */
export function publicProfile(username: string, viewerId: string | null, db: Database = defaultDb) {
  const row = requirePublicAccount(username, db, viewerId);
  const extras = profileExtras(row.id);
  const visible = visibilityFor(row.id, viewerId, db);
  const relation = relationBetween(viewerId, row.id, db);
  const { settings, ...can } = visible;
  if (!visible.profile) {
    // A clean private page: who it is, nothing more. "Friends" profiles can still be followed.
    return {
      username: row.username,
      displayName: extras.displayName || row.display_name,
      avatarUrl: row.avatar_url || extras.avatarUrl || '',
      accentColor: extras.accentColor,
      private: true as const,
      canFollow: settings.profile === 'friends',
      visibility: can,
      relation,
    };
  }
  return {
    private: false as const,
    visibility: can,
    // The owner gets their settings, for the "Who can see this" controls
    ...(relation.self ? { privacy: settings } : {}),
    username: row.username,
    displayName: extras.displayName || row.display_name,
    bio: extras.bio,
    location: extras.location,
    website: extras.website,
    avatarUrl: row.avatar_url || extras.avatarUrl || '',
    accentColor: extras.accentColor,
    joinedAt: row.created_at,
    // Followers are private: only the owner sees their own count and list
    counts: (({ followers, ...rest }) => (viewerId === row.id ? { followers, ...rest } : rest))(followCounts(row.id, db)),
    // Level follows the activity setting (it reflects how active someone is); the owner also gets trust
    ...(relation.self ? { level: ownLevel(row.id, db) } : visible.activity ? { level: publicLevel(row.id, db) } : {}),
    layout: layoutFor(row.id, relation.self),
    relation,
  };
}


/**
 * Someone's library for their profile, cut to what the viewer may see: crates (their library), ratings
 * and Standouts, notes and reviews, and listening history (Recently Played) each follow the owner's settings.
 */
export function publicLibrary(username: string, viewerId: string | null = null, db: Database = defaultDb): unknown[] {
  const row = requirePublicAccount(username, db, viewerId);
  const can = visibilityFor(row.id, viewerId, db);
  if (!can.profile) throw new AccountError(PRIVATE_PROFILE, 403);
  const scrubRatings = (item: any) =>
    can.ratings ? item : { ...item, rating: null, is_pick: false, rated_at: null, review_criteria: {} };
  const scrubNotes = (item: any) => (can.notes ? item : { ...item, review_notes: '', review_tags: [] });
  const scrub = (item: any) => ({ ...scrubNotes(scrubRatings(item)), user_edited_fields: [] });
  const strip = (node: any): any => ({
    ...scrub(node),
    tracks: (node.tracks || []).map(scrub),
    children: (node.children || []).map(strip),
  });
  // Folders the owner kept off their profile are left out for everyone else
  const hidden = viewerId === row.id ? [] : getProfileLayout(row.id).hiddenNodeIds;
  return fillTreeArt(
    withoutHidden(getFullTree(row.id).filter((node: any) => (isSystemNode(node.id) ? can.history : can.crates)) as any[], hidden).map(strip),
    db
  );
}
