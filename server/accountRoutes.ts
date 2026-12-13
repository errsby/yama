/**
 * Signed-in account (/api/auth/*) and account management (/api/admin/*) routes.
 * Registration, sign-in, sign-out and the profile stay in authRoutes.ts.
 */
import {
  AccountError,
  changeEmail,
  changePassword,
  checkNewPassword,
  hashPassword,
  insertAccount,
  isRegistrationOpen,
  listAccountEvents,
  listAccounts,
  listSessions,
  logAccountEvent,
  normalizeEmail,
  revokeSession,
  revokeSessions,
  setAccountRole,
  setAccountStatus,
  setPasswordAsAdministrator,
  setRegistrationOpen,
} from './accounts';
import { canManageAccounts, extractRequestToken } from './authContext';
import { db } from './db';
import { isUserRole } from '../src/services/roles';
import type { RequestUserContext } from './stores/types';

/** Returns the JSON body to send, or null when the path is not one of these. */
export async function handleAccountRoute(params: {
  req: Request;
  path: string;
  method: string;
  user: RequestUserContext | null;
  ip: string;
}): Promise<unknown | null> {
  const { req, path, method, user, ip } = params;
  const isOwn = /^\/api\/auth\/(sessions|password|email)(\/|$)/.test(path);
  const isAdmin = path.startsWith('/api/admin/');
  if (!isOwn && !isAdmin) return null;

  if (!user?.authenticated) throw new AccountError('Sign in first', 401);
  if (isAdmin && !canManageAccounts(user)) throw new AccountError('Administrators only', 403);

  const actor = { actorId: user.userId, ip };
  const token = extractRequestToken(req.headers);
  const readBody = async (): Promise<Record<string, unknown>> => {
    const body = await req.json().catch(() => null);
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  };

  // --- Own account ---
  if (path === '/api/auth/sessions' && method === 'GET') {
    return { sessions: listSessions(user.userId, token) };
  }
  if (path === '/api/auth/sessions/revoke-others' && method === 'POST') {
    return { revoked: revokeSessions(user.userId, token, actor) };
  }
  const ownSession = path.match(/^\/api\/auth\/sessions\/(ses_[a-z0-9]+)$/);
  if (ownSession?.[1] && method === 'DELETE') {
    if (!revokeSession(user.userId, ownSession[1], actor)) throw new AccountError('Session not found', 404);
    return { success: true };
  }
  if (path === '/api/auth/password' && method === 'POST') {
    const body = await readBody();
    await changePassword({
      userId: user.userId,
      currentPassword: body.currentPassword,
      newPassword: body.newPassword,
      keepToken: token,
      actor,
    });
    return { success: true };
  }
  if (path === '/api/auth/email' && method === 'POST') {
    const body = await readBody();
    return { email: await changeEmail({ userId: user.userId, password: body.password, email: body.email, actor }) };
  }

  // --- Account management ---
  const overview = () => ({ accounts: listAccounts(), registrationOpen: isRegistrationOpen() });

  if (path === '/api/admin/accounts' && method === 'GET') return overview();

  if (path === '/api/admin/accounts' && method === 'POST') {
    const body = await readBody();
    const email = normalizeEmail(body.email);
    const role = body.role ?? 'user';
    if (!isUserRole(role)) throw new AccountError('Unknown role');
    const displayName = String(body.displayName || '').trim() || email.split('@')[0] || 'Selector';
    // The administrator picks the first password and passes it on
    const passwordHash = await hashPassword(checkNewPassword(body.password));
    const id = db.transaction(() => {
      const created = insertAccount({ email, displayName, passwordHash, role });
      logAccountEvent(created, 'created', actor, role);
      return created;
    })();
    return { id, ...overview() };
  }

  if (path === '/api/admin/registration' && method === 'PUT') {
    const body = await readBody();
    if (typeof body.open !== 'boolean') throw new AccountError('open must be true or false');
    setRegistrationOpen(body.open, actor);
    return overview();
  }

  if (path === '/api/admin/events' && method === 'GET') return { events: listAccountEvents() };

  const target = path.match(/^\/api\/admin\/accounts\/(usr_[a-z0-9_]+)(?:\/(password|sign-out))?$/);
  if (target?.[1]) {
    const [, id, action] = target;
    if (!action && method === 'PATCH') {
      const body = await readBody();
      db.transaction(() => {
        if (body.role !== undefined) setAccountRole(id, body.role, actor);
        if (body.status !== undefined) setAccountStatus(id, body.status, actor);
      })();
      return overview();
    }
    if (action === 'password' && method === 'POST') {
      const body = await readBody();
      await setPasswordAsAdministrator(id, body.password, actor);
      return overview();
    }
    if (action === 'sign-out' && method === 'POST') {
      // Signing yourself out everywhere from this list would also end the session you are using
      revokeSessions(id, id === user.userId ? token : '', actor);
      return overview();
    }
  }

  throw new AccountError('Not found', 404);
}
