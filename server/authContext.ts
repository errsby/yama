/**
 * Request Authentication & User-Scoping Context.
 *
 * Runs cleanly in single-user local mode (usr_local_admin) by default when AUTH_REQUIRED is unset/false,
 * and validates bearer tokens / session cookies against `sessions` + `users` when AUTH_REQUIRED=true
 * (or whenever a session token is presented).
 */
import crypto from 'node:crypto';
import { parseRole } from '../src/services/roles.ts';
import type { RequestUserContext } from './stores/types.ts';

export const DEFAULT_LOCAL_USER: RequestUserContext = {
  userId: 'usr_local_admin',
  role: 'administrator',
  email: 'local@fmsort.app',
  displayName: 'Local Library',
  authenticated: false,
};

export interface SessionQueryRunner {
  getSessionUser(tokenHash: string): {
    user_id: string;
    email: string;
    display_name: string;
    role: string;
    expires_at: string;
  } | null;
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function generateSessionToken(): { rawToken: string; tokenHash: string } {
  const rawToken = `fms_${crypto.randomBytes(24).toString('hex')}`;
  return { rawToken, tokenHash: hashSessionToken(rawToken) };
}

export function extractRequestToken(headers: Headers): string {
  const auth = headers.get('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }

  const cookie = headers.get('cookie') || '';
  if (cookie) {
    for (const part of cookie.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      if (k === 'fmsort_session') {
        const v = part.slice(idx + 1).trim();
        if (v) return decodeURIComponent(v);
      }
    }
  }
  return '';
}

export function resolveRequestUser(params: {
  headers: Headers;
  sessionStore?: SessionQueryRunner | null;
  authRequired?: boolean;
}): RequestUserContext | null {
  const authRequired =
    params.authRequired ?? (process.env.AUTH_REQUIRED === 'true' || process.env.AUTH_REQUIRED === '1');
  const rawToken = extractRequestToken(params.headers);

  if (rawToken && params.sessionStore) {
    const row = params.sessionStore.getSessionUser(hashSessionToken(rawToken));
    if (row) {
      const expiresMs = Date.parse(row.expires_at);
      if (Number.isFinite(expiresMs) && expiresMs > Date.now()) {
        return {
          userId: row.user_id,
          role: parseRole(row.role),
          email: row.email,
          displayName: row.display_name,
          authenticated: true,
        };
      }
    }
    if (authRequired) return null;
  }

  if (authRequired) return null;
  return DEFAULT_LOCAL_USER;
}

const OPEN_WRITES = new Set([
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/logout',
  '/api/deezer/link-arl', // only checks the code with Deezer
]);
const ACCOUNT_READS = new Set(['/api/tree', '/api/settings', '/api/export', '/api/workspaces', '/api/auth/profile', '/api/media/user']);

/**
 * Only accounts store anything on the server; signed-out libraries live in the browser. Every
 * write needs a signed-in session unless listed above, so new write routes are covered by default.
 */
export function needsAccount(method: string, path: string): boolean {
  if (method === 'GET' || method === 'HEAD') return ACCOUNT_READS.has(path);
  return !OPEN_WRITES.has(path);
}

/*
 * Role gates. These are the only two: per-role permissions are still undecided, so add new
 * checks here rather than comparing `user.role` in route handlers.
 */

/** Curator panel, when CURATOR_AUTH_REQUIRED is on. */
export function hasCuratorPrivilege(user: RequestUserContext | null): boolean {
  if (!user) return false;
  return user.role === 'curator' || user.role === 'administrator';
}

/**
 * Account and role management. Needs a real signed-in session: with AUTH_REQUIRED off, every
 * anonymous visitor is the Local Library user, whose role is administrator.
 */
export function canManageAccounts(user: RequestUserContext | null): boolean {
  return !!user && user.authenticated && user.role === 'administrator';
}
