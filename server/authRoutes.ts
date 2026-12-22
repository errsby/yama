/**
 * Multi-User Account, Session, Profile, Workspace & Local Media HTTP Routes.
 */
import type { Database } from 'bun:sqlite';
import {
  DEFAULT_USER_ID,
  db as defaultDb,
  ensureUserDefaultSpace,
  getUserSetting,
  getUserSystemNode,
  createNode,
  setUserSetting,
} from './db';
import {
  AccountError,
  SESSION_TTL_SECONDS,
  checkNewPassword,
  countAttempt,
  createSession,
  hashPassword,
  insertAccount,
  isRegistrationOpen,
  logAccountEvent,
  normalizeEmail,
  verifySignIn,
} from './accounts';
import { handleAccountRoute } from './accountRoutes';
import { deleteAccount } from './accountDeletion';
import { assignUsername, changeUsername, checkUsername, getUsername } from './social';
import { handleSocialRoute } from './socialRoutes';
import { parseRole } from '../src/services/roles';
import {
  extractRequestToken,
  hashSessionToken,
} from './authContext';
import type { RequestUserContext } from './stores/types';
import {
  USER_MEDIA_QUOTA_BYTES,
  deleteUserMedia,
  getUserMediaUsageBytes,
  listUserMedia,
  saveUserMediaUpload,
  serveUserMedia,
  type UserMediaKind,
} from './userMedia';

const RECENTLY_PLAYED_DEFAULT_COVER =
  'https://e-cdns-images.dzcdn.net/images/common/favicon/favicon-32x32.png';

export function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin');
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    ...(origin ? { Vary: 'Origin' } : {}),
  };
}

function jsonResp(req: Request, data: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...buildCorsHeaders(req),
      ...extraHeaders,
    },
  });
}

function errResp(req: Request, message: string, status = 400) {
  return jsonResp(req, { error: message }, status);
}

function isSecureRequest(req: Request, url: URL): boolean {
  const xfProto = (req.headers.get('x-forwarded-proto') || '').split(',')[0]?.trim().toLowerCase();
  return xfProto === 'https' || url.protocol === 'https:';
}

function buildSessionCookieHeader(rawToken: string, maxAgeSeconds: number, secure: boolean): string {
  const parts = [
    `fmsort_session=${encodeURIComponent(rawToken)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function buildHandleFromName(displayName: string, email: string): string {
  const base = (displayName || email.split('@')[0] || 'selector')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '')
    .slice(0, 20);
  return base || 'selector';
}

/** Account setting holding the linked Deezer session: `{ arl, user, linkedAt }`. */
export const DEEZER_SESSION_KEY = 'deezer_session';

export interface StoredDeezerSession {
  arl: string;
  user?: unknown;
  linkedAt?: string;
}

export function readStoredDeezerSession(userId: string): StoredDeezerSession | null {
  const raw = getUserSetting(userId, DEEZER_SESSION_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed.arl === 'string' && parsed.arl ? (parsed as StoredDeezerSession) : null;
  } catch {
    return null;
  }
}

/**
 * Default space for every account. Recently Played only exists once a Deezer ARL is linked:
 * until then nobody has it in their library.
 */
export function ensureUserSystemItems(userId: string): void {
  ensureUserDefaultSpace(userId);
  if (readStoredDeezerSession(userId)) ensureRecentlyPlayedNode(userId);
}

/** Creates (or finds) the account's Recently Played system item and returns its id. */
export function ensureRecentlyPlayedNode(userId: string): string {
  ensureUserDefaultSpace(userId);
  const existing = getUserSystemNode(userId, 'deezer_recently_played');
  if (existing) return existing.id;

  // Fallback check for legacy row belonging to usr_local_admin (or NULL user_id)
  if (userId === DEFAULT_USER_ID) {
    const legacy = defaultDb
      .query("SELECT id FROM nodes WHERE id = 'system_deezer_recently_played' AND (user_id = ? OR user_id IS NULL)")
      .get(userId) as { id: string } | undefined;
    if (legacy) {
      defaultDb
        .prepare("UPDATE nodes SET user_id = ?, system_key = 'deezer_recently_played', parent_id = NULL, category = NULL WHERE id = ?")
        .run(userId, legacy.id);
      return legacy.id;
    }
  }

  const nodeId = userId === DEFAULT_USER_ID ? 'system_deezer_recently_played' : `rp_${userId}`;
  createNode(
    {
      id: nodeId,
      parent_id: null,
      type: 'Folder',
      name: 'Recently Played',
      sort_order: -999,
      cover_url: RECENTLY_PLAYED_DEFAULT_COVER,
      system_key: 'deezer_recently_played',
    },
    userId
  );
  return nodeId;
}

export function readUserProfile(userId: string, db: Database = defaultDb) {
  const userRow = db
    .query('SELECT id, email, display_name, avatar_url, role, created_at FROM users WHERE id = ?')
    .get(userId) as any;

  const rawProfile = getUserSetting(userId, 'local_profile');
  let custom: Record<string, any> = {};
  if (rawProfile) {
    try {
      const parsed = JSON.parse(rawProfile);
      if (parsed && typeof parsed === 'object') custom = parsed;
    } catch {}
  }

  const displayName = String(custom.displayName || userRow?.display_name || 'My Library');
  const email = String(userRow?.email || 'local@fmsort.app');
  // An account's handle is its username, the profile address; only the Local Library user has none
  const username = getUsername(userId, db);
  return {
    displayName,
    handle: username || String(custom.handle || buildHandleFromName(displayName, email)),
    bio: String(custom.bio || ''),
    location: String(custom.location || ''),
    avatarUrl: String(custom.avatarUrl || userRow?.avatar_url || ''),
    website: String(custom.website || ''),
    accentColor: String(custom.accentColor || '#38bdf8'),
  };
}

/**
 * The address to show in session lists and to limit attempts by. X-Forwarded-For is believed only
 * from a proxy on this machine (Caddy), and only its last entry, the one that proxy added.
 */
export function clientIp(req: Request, peer: string | undefined): string {
  const address = (peer || '').replace(/^::ffff:/, '');
  if (address === '127.0.0.1' || address === '::1') {
    const forwarded = req.headers.get('x-forwarded-for')?.split(',').pop()?.trim();
    if (forwarded) return forwarded.slice(0, 64);
  }
  return address;
}

interface AuthRouteParams {
  req: Request;
  url: URL;
  path: string;
  method: string;
  user: RequestUserContext | null;
  authRequired: boolean;
  ip: string;
}

export async function handleAuthAndMediaRoute(params: AuthRouteParams): Promise<Response | null> {
  try {
    const account = await handleAccountRoute(params);
    if (account) return jsonResp(params.req, account, 200, { 'Cache-Control': 'no-store' });
    const social = await handleSocialRoute(params);
    if (social !== undefined) return jsonResp(params.req, social, 200, { 'Cache-Control': 'no-store' });
    return await handleRoute(params);
  } catch (err) {
    if (err instanceof AccountError) return errResp(params.req, err.message, err.status);
    throw err;
  }
}

async function handleRoute(params: AuthRouteParams): Promise<Response | null> {
  const { req, url, path, method, user, authRequired, ip } = params;

  /** Signs the account in on this device and returns what the client needs to show it. */
  const signIn = (userId: string, status = 200): Response => {
    ensureUserSystemItems(userId);
    const session = createSession(userId, { ip, userAgent: req.headers.get('user-agent') || '' });
    const row = defaultDb
      .query('SELECT email, display_name, avatar_url, role, username FROM users WHERE id = ?')
      .get(userId) as { email: string; display_name: string; avatar_url: string | null; role: string; username: string | null };
    const profile = readUserProfile(userId);
    return jsonResp(
      req,
      {
        user: {
          id: userId,
          email: row.email,
          displayName: row.display_name,
          avatarUrl: row.avatar_url || profile.avatarUrl || '',
          role: parseRole(row.role),
          username: row.username || '',
        },
        profile,
        token: session.rawToken,
        expiresAt: session.expiresAt,
      },
      status,
      { 'Set-Cookie': buildSessionCookieHeader(session.rawToken, SESSION_TTL_SECONDS, isSecureRequest(req, url)) }
    );
  };

  // 1. Serve content-addressed user media (avatars & custom covers)
  const userMediaServeMatch = path.match(/^\/api\/media\/user\/([^/]+)$/);
  if (userMediaServeMatch?.[1] && method === 'GET') {
    const resp = serveUserMedia(userMediaServeMatch[1]);
    if (resp) return resp;
    return errResp(req, 'Media not found', 404);
  }

  // 2. Auth session status: GET /api/auth/me
  if (path === '/api/auth/me' && method === 'GET') {
    if (!user?.authenticated) {
      return jsonResp(req, {
        authRequired,
        authenticated: false,
        registrationOpen: isRegistrationOpen(),
        user: null,
      });
    }
    const row = defaultDb
      .query('SELECT avatar_url FROM users WHERE id = ?')
      .get(user.userId) as { avatar_url?: string } | undefined;
    const profile = readUserProfile(user.userId);
    return jsonResp(req, {
      authRequired,
      authenticated: true,
      registrationOpen: isRegistrationOpen(),
      user: {
        id: user.userId,
        email: user.email,
        displayName: user.displayName,
        avatarUrl: row?.avatar_url || profile.avatarUrl || '',
        role: user.role,
        username: getUsername(user.userId),
      },
      profile,
    });
  }

  // 3. Register account: POST /api/auth/register
  if (path === '/api/auth/register' && method === 'POST') {
    if (!isRegistrationOpen()) {
      return errResp(req, 'New accounts are closed. Ask an administrator for one.', 403);
    }
    const body = await req.json().catch(() => ({}));
    const email = normalizeEmail(body.email);
    const password = checkNewPassword(body.password);
    const displayName = String(body.displayName || '').trim() || email.split('@')[0] || 'Selector';
    countAttempt(`register|${ip}`, 10);
    // A chosen username must be free; otherwise one is made from the name and email
    const wanted = body.username === undefined || body.username === '' ? null : checkUsername(body.username, '');
    if (wanted && !wanted.available) throw new AccountError(wanted.problem, wanted.problem === 'That username is taken.' ? 409 : 400);

    const passwordHash = await hashPassword(password);
    const userId = defaultDb.transaction(() => {
      const id = insertAccount({ email, displayName, passwordHash });
      const username = wanted ? assignUsername(id, [wanted.username]) : assignUsername(id, [displayName, email.split('@')[0] || '']);
      ensureUserSystemItems(id);
      setUserSetting(
        id,
        'local_profile',
        JSON.stringify({
          displayName,
          handle: username,
          bio: '',
          location: '',
          avatarUrl: '',
          website: '',
          accentColor: '#38bdf8',
        })
      );
      logAccountEvent(id, 'registered', { actorId: id, ip });
      return id;
    })();
    return signIn(userId, 201);
  }

  // 4. Login: POST /api/auth/login
  if (path === '/api/auth/login' && method === 'POST') {
    const body = await req.json().catch(() => ({}));
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!email || !password) {
      return errResp(req, 'Email and password are required', 400);
    }
    return signIn(await verifySignIn(email, password, ip));
  }

  // 5. Logout: POST /api/auth/logout
  if (path === '/api/auth/logout' && method === 'POST') {
    const rawToken = extractRequestToken(req.headers);
    if (rawToken) {
      defaultDb.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashSessionToken(rawToken));
    }
    const clearCookie = buildSessionCookieHeader('', 0, isSecureRequest(req, url));
    return jsonResp(req, { success: true }, 200, { 'Set-Cookie': clearCookie });
  }

  // 5b. Delete own account: DELETE /api/auth/account { password }
  if (path === '/api/auth/account' && method === 'DELETE') {
    // Never the Local Library user (anonymous visitors when AUTH_REQUIRED is off)
    if (!user?.authenticated) return errResp(req, 'Sign in first', 401);
    const body = await req.json().catch(() => ({}));
    await deleteAccount({ userId: user.userId, password: (body as { password?: unknown })?.password });
    const clearCookie = buildSessionCookieHeader('', 0, isSecureRequest(req, url));
    return jsonResp(req, { success: true }, 200, { 'Set-Cookie': clearCookie, 'Cache-Control': 'no-store' });
  }

  // Protected routes below require an active user context
  if (!user) return null;

  // 6. User Profile (GET/PATCH /api/auth/profile)
  if (path === '/api/auth/profile' && method === 'GET') {
    return jsonResp(req, { profile: readUserProfile(user.userId) });
  }

  if (path === '/api/auth/profile' && method === 'PATCH') {
    const body = await req.json().catch(() => ({}));
    // Changing the handle changes the username (and the profile address); refused if taken or invalid
    if (user.authenticated && body.handle !== undefined) {
      changeUsername(user.userId, body.handle, { actorId: user.userId, ip });
    }
    const current = readUserProfile(user.userId);
    const nextProfile = {
      displayName: String(body.displayName ?? current.displayName).trim() || current.displayName,
      handle: user.authenticated
        ? current.handle
        : String(body.handle ?? current.handle)
            .trim()
            .replace(/^@+/, '') || current.handle,
      bio: String(body.bio ?? current.bio).trim(),
      location: String(body.location ?? current.location).trim(),
      avatarUrl: String(body.avatarUrl ?? current.avatarUrl).trim(),
      website: String(body.website ?? current.website).trim(),
      accentColor: String(body.accentColor ?? current.accentColor).trim() || '#38bdf8',
    };

    defaultDb.transaction(() => {
      setUserSetting(user.userId, 'local_profile', JSON.stringify(nextProfile));
      defaultDb
        .prepare("UPDATE users SET display_name = ?, avatar_url = ?, updated_at = datetime('now') WHERE id = ?")
        .run(nextProfile.displayName, nextProfile.avatarUrl, user.userId);
    })();

    return jsonResp(req, { success: true, profile: nextProfile });
  }

  // 7. User Media Upload / List / Delete
  if (path === '/api/media/user' && method === 'GET') {
    return jsonResp(req, {
      items: listUserMedia(user.userId),
      usageBytes: getUserMediaUsageBytes(user.userId),
      quotaBytes: USER_MEDIA_QUOTA_BYTES,
    });
  }

  if (path === '/api/media/user' && method === 'POST') {
    const form = await req.formData().catch(() => null);
    if (!form) return errResp(req, 'Expected multipart/form-data', 400);
    const file = form.get('file');
    if (!(file instanceof File)) {
      return errResp(req, 'Missing image file field "file"', 400);
    }
    const kind: UserMediaKind = form.get('kind') === 'cover' ? 'cover' : 'avatar';
    try {
      const saved = await saveUserMediaUpload({
        userId: user.userId,
        file,
        kind,
      });
      if (kind === 'avatar') {
        const current = readUserProfile(user.userId);
        setUserSetting(
          user.userId,
          'local_profile',
          JSON.stringify({ ...current, avatarUrl: saved.url })
        );
      }
      return jsonResp(req, {
        success: true,
        ...saved,
        usageBytes: getUserMediaUsageBytes(user.userId),
        quotaBytes: USER_MEDIA_QUOTA_BYTES,
      });
    } catch (err: any) {
      return errResp(req, err?.message || 'Failed to save user media', 400);
    }
  }

  const userMediaDeleteMatch = path.match(/^\/api\/media\/user\/([^/]+)$/);
  if (userMediaDeleteMatch?.[1] && method === 'DELETE') {
    const deleted = deleteUserMedia({
      userId: user.userId,
      mediaId: userMediaDeleteMatch[1],
    });
    if (!deleted) return errResp(req, 'Media not found', 404);
    return jsonResp(req, {
      success: true,
      usageBytes: getUserMediaUsageBytes(user.userId),
      quotaBytes: USER_MEDIA_QUOTA_BYTES,
    });
  }

  // 8. Per-User Workspaces (open crate tabs)
  if (path === '/api/workspaces' && method === 'GET') {
    const rows = defaultDb
      .query(
        'SELECT id, node_id, history, history_index, sort_order, updated_at FROM user_workspaces WHERE user_id = ? ORDER BY sort_order ASC'
      )
      .all(user.userId) as any[];
    return jsonResp(req, {
      workspaces: rows.map(r => ({
        id: r.id,
        nodeId: r.node_id,
        history: (() => {
          try {
            return JSON.parse(r.history || '[]');
          } catch {
            return [];
          }
        })(),
        historyIndex: Number(r.history_index || 0),
        sortOrder: Number(r.sort_order || 0),
        updatedAt: r.updated_at,
      })),
    });
  }

  if (path === '/api/workspaces' && method === 'PUT') {
    const body = await req.json().catch(() => ({}));
    const list = Array.isArray(body.workspaces) ? body.workspaces.slice(0, 30) : [];
    defaultDb.transaction(() => {
      defaultDb.prepare('DELETE FROM user_workspaces WHERE user_id = ?').run(user.userId);
      const stmt = defaultDb.prepare(`
        INSERT INTO user_workspaces (id, user_id, node_id, history, history_index, sort_order, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
      `);
      list.forEach((ws: any, idx: number) => {
        if (!ws || !ws.nodeId) return;
        const wsId = String(ws.id || `ws_${user.userId}_${idx}`);
        const hist = Array.isArray(ws.history) ? ws.history.slice(0, 50) : [ws.nodeId];
        stmt.run(
          wsId,
          user.userId,
          String(ws.nodeId),
          JSON.stringify(hist),
          Number(ws.historyIndex || 0),
          idx
        );
      });
    })();
    return jsonResp(req, { success: true });
  }

  return null;
}
