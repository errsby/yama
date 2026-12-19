/**
 * Social HTTP routes: usernames, public profiles, follows. Logic lives in social.ts.
 * Reading a profile needs no account; following, and choosing a username, need a signed-in one
 * (writes are refused for signed-out visitors by needsAccount before they get here).
 */
import type { RequestUserContext } from './stores/types';
import {
  changeUsername,
  checkUsername,
  discoverPeople,
  follow,
  listPeople,
  publicLibrary,
  publicProfile,
  removeFollower,
  searchPeople,
  getProfileLayout,
  setProfileLayout,
  unfollow,
  type PeopleList,
} from './social';
import { AccountError } from './accounts';
import {
  blockUser,
  getPrivacy,
  isOffline,
  setOffline,
  listBlocked,
  listMyReports,
  listNotifications,
  markNotificationsRead,
  reportUser,
  setPrivacy,
  unblockUser,
  unreadCount,
} from './socialSafety';
import { db as defaultDb } from './db';
import { ownLevel } from './levels';
import { activityFeed, friendsRatings, type RatingQuery } from './activity';
import { normalizeUsername } from '../src/services/usernames';
import { clearTasteCache, invalidateTasteFor, peopleWithYourTaste, tasteWith } from './tasteMatch';
import {
  getInboxAudience,
  inbox,
  pageSocial,
  sendMusic,
  sendTargets,
  setInboxAudience,
  setReaction,
  setSendDone,
  withFeedReactions,
} from './socialEverywhere';

/** The account behind a username (any status), for blocking and reporting. */
const accountIdFor = (username: string): string => {
  const row = defaultDb.query('SELECT id FROM users WHERE username = ?').get(normalizeUsername(username)) as { id: string } | null;
  if (!row) throw new AccountError('No one has that username', 404);
  return row.id;
};

const PEOPLE_LISTS = new Set<PeopleList>(['followers', 'following', 'friends']);

/** The data to send back, or undefined when the route is not a social one. Throws AccountError for the caller to show. */
export async function handleSocialRoute(params: {
  req: Request;
  url: URL;
  path: string;
  method: string;
  user: RequestUserContext | null;
  ip: string;
}): Promise<unknown | undefined> {
  const { req, url, path, method, user, ip } = params;
  if (!path.startsWith('/api/users') && !path.startsWith('/api/social/') && path !== '/api/auth/username') return undefined;
  const viewerId = user?.authenticated ? user.userId : null;

  // Your own social settings and inbox: privacy, notifications, blocked accounts
  if (path.startsWith('/api/social/')) {
    if (!user?.authenticated) throw new AccountError('Sign in first', 401);
    const me = user.userId;
    if (path === '/api/social/privacy' && method === 'GET') return { privacy: getPrivacy(me), offline: isOffline(me) };
    if (path === '/api/social/privacy' && (method === 'PUT' || method === 'PATCH')) {
      const body = await req.json().catch(() => ({}));
      const { offline: _offline, ...patch } = (body.privacy ?? body) as Record<string, unknown>;
      return { privacy: setPrivacy(me, patch), offline: isOffline(me) };
    }
    // All or nothing: an offline account takes no part in anything social
    if (path === '/api/social/offline' && (method === 'PUT' || method === 'PATCH')) {
      const body = await req.json().catch(() => ({}));
      const offline = setOffline(me, body.offline === true);
      clearTasteCache();
      return { offline };
    }
    if (path === '/api/social/notifications' && method === 'GET') {
      return listNotifications(me, Number(url.searchParams.get('limit') || 50), url.searchParams.get('before') || '');
    }
    if (path === '/api/social/notifications/unread' && method === 'GET') return { unread: unreadCount(me) };
    if (path === '/api/social/notifications/read' && method === 'POST') {
      const body = await req.json().catch(() => ({}));
      const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
      return { unread: markNotificationsRead(me, ids) };
    }
    if (path === '/api/social/blocks' && method === 'GET') return { blocked: listBlocked(me) };
    if (path === '/api/social/profile-layout' && (method === 'PUT' || method === 'PATCH')) {
      const body = await req.json().catch(() => ({}));
      const hiddenBefore = getProfileLayout(me).hiddenNodeIds.join('\u0000');
      const layout = setProfileLayout(me, body.layout ?? body);
      // Hidden folders never count toward taste match: scores that involved them are worked out again
      if (layout.hiddenNodeIds.join('\u0000') !== hiddenBefore) invalidateTasteFor(me);
      return { layout };
    }
    if (path === '/api/social/level' && method === 'GET') return { level: ownLevel(me) };
    if (path === '/api/social/activity' && method === 'GET') {
      return withFeedReactions(me, activityFeed(me, { before: url.searchParams.get('before') || '', limit: Number(url.searchParams.get('limit') || 50) }));
    }
    if (path === '/api/social/friend-ratings' && method === 'GET') {
      const p = url.searchParams;
      const kind = p.get('kind');
      if (kind !== 'album' && kind !== 'artist' && kind !== 'track') throw new AccountError('Unknown kind');
      const query: RatingQuery = {
        kind,
        name: p.get('name') || '',
        artist: p.get('artist') || '',
        isrc: p.get('isrc') || '',
        mbid: p.get('mbid') || '',
        keys: (p.get('keys') || '').split(',').filter(Boolean),
      };
      return friendsRatings(me, query);
    }
    if (path === '/api/social/taste-people' && method === 'GET') {
      return peopleWithYourTaste(me, Number(url.searchParams.get('limit') || 30));
    }
    const taste = path.match(/^\/api\/social\/taste\/([^/]+)$/);
    if (taste?.[1] && method === 'GET') {
      const row = defaultDb.query("SELECT id FROM users WHERE username = ? AND status = 'active'").get(normalizeUsername(decodeURIComponent(taste[1]))) as {
        id: string;
      } | null;
      if (!row) throw new AccountError('No one has that username', 404);
      return tasteWith(me, row.id);
    }
    if (path === '/api/social/reports' && method === 'GET') return { reports: listMyReports(me, Number(url.searchParams.get('limit') || 20)) };
    // Social everywhere: one summary per page, reactions, and music sent between friends
    if (path === '/api/social/page' && method === 'POST') return pageSocial(me, await req.json().catch(() => null));
    if (path === '/api/social/reactions' && (method === 'PUT' || method === 'POST')) {
      return { reactions: setReaction(me, await req.json().catch(() => ({}))) };
    }
    if (path === '/api/social/send-targets' && method === 'GET') return { people: sendTargets(me) };
    if (path === '/api/social/send' && method === 'POST') return sendMusic(me, await req.json().catch(() => ({})));
    if (path === '/api/social/inbox' && method === 'GET') {
      return inbox(me, { show: url.searchParams.get('show') === 'all' ? 'all' : 'open', before: url.searchParams.get('before') || '' });
    }
    const sendItem = path.match(/^\/api\/social\/inbox\/([^/]+)$/);
    if (sendItem?.[1] && (method === 'PATCH' || method === 'PUT')) {
      const body = await req.json().catch(() => ({}));
      setSendDone(me, decodeURIComponent(sendItem[1]), body.done !== false);
      return { ok: true };
    }
    if (path === '/api/social/inbox-settings' && method === 'GET') return { audience: getInboxAudience(me) };
    if (path === '/api/social/inbox-settings' && (method === 'PUT' || method === 'PATCH')) {
      const body = await req.json().catch(() => ({}));
      return { audience: setInboxAudience(me, body.audience) };
    }
    return undefined;
  }

  if (path === '/api/auth/username' && method === 'PUT') {
    if (!user?.authenticated) return undefined;
    const body = await req.json().catch(() => ({}));
    return { username: changeUsername(user.userId, body.username, { actorId: user.userId, ip }) };
  }

  if (path === '/api/users/check' && method === 'GET') {
    return checkUsername(url.searchParams.get('username'), viewerId || '');
  }

  if (path === '/api/users/discover' && method === 'GET') {
    return { people: discoverPeople(viewerId, Number(url.searchParams.get('limit') || 12)) };
  }

  if (path === '/api/users/search' && method === 'GET') {
    return { people: searchPeople(url.searchParams.get('q') || '', viewerId, Number(url.searchParams.get('limit') || 20)) };
  }

  const match = path.match(/^\/api\/users\/([^/]+)(?:\/([a-z]+))?$/);
  if (!match?.[1]) return undefined;
  const username = decodeURIComponent(match[1]);
  const part = match[2] || '';

  if (!part && method === 'GET') return { profile: publicProfile(username, viewerId) };
  if (part === 'library' && method === 'GET') return { tree: publicLibrary(username, viewerId) };
  if (part === 'block' && user?.authenticated) {
    const targetId = accountIdFor(username);
    if (method === 'PUT' || method === 'POST') {
      blockUser(user.userId, targetId);
      return { blocked: true };
    }
    if (method === 'DELETE') {
      unblockUser(user.userId, targetId);
      return { blocked: false };
    }
  }
  if (part === 'report' && method === 'POST' && user?.authenticated) {
    const body = await req.json().catch(() => ({}));
    return reportUser(user.userId, accountIdFor(username), body);
  }
  if (PEOPLE_LISTS.has(part as PeopleList) && method === 'GET') {
    return listPeople(username, part as PeopleList, viewerId, {
      limit: Number(url.searchParams.get('limit') || 50),
      offset: Number(url.searchParams.get('offset') || 0),
      q: url.searchParams.get('q') || '',
      exceptFriends: url.searchParams.get('except') === 'friends',
    });
  }
  if (part === 'follow' && user?.authenticated) {
    if (method === 'PUT' || method === 'POST') return { relation: follow(user.userId, username) };
    if (method === 'DELETE') return { relation: unfollow(user.userId, username) };
  }
  if (part === 'follower' && method === 'DELETE' && user?.authenticated) {
    return { relation: removeFollower(user.userId, username) };
  }
  return undefined;
}
