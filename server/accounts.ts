/**
 * Accounts: roles, status, passwords, sessions and the activity log.
 * No HTTP here; see accountRoutes.ts. Used by the CLI too (accountsCli.ts).
 */
import crypto from 'node:crypto';
import type { Database } from 'bun:sqlite';
import { isUserRole, parseRole, type UserRole } from '../src/services/roles';
import { generateSessionToken, hashSessionToken } from './authContext';
import { DEFAULT_USER_ID, db as defaultDb } from './db';

export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 256;

export type AccountStatus = 'active' | 'suspended';

/** A problem the caller can show to the person as-is. */
export class AccountError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
  }
}

/** Who did it. `actorId` is null for the command line. */
export interface Actor {
  actorId: string | null;
  ip?: string;
}

interface UserRow {
  id: string;
  email: string;
  password_hash: string | null;
  display_name: string;
  avatar_url: string | null;
  role: string;
  status: AccountStatus;
  created_at: string;
  last_login_at: string | null;
}

const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export function normalizeEmail(raw: unknown): string {
  const email = String(raw || '').trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AccountError('Please enter a valid email address');
  }
  return email;
}

export function checkNewPassword(raw: unknown): string {
  const password = String(raw || '');
  if (password.length < PASSWORD_MIN) {
    throw new AccountError(`Password must be at least ${PASSWORD_MIN} characters`);
  }
  if (password.length > PASSWORD_MAX) {
    throw new AccountError(`Password must be at most ${PASSWORD_MAX} characters`);
  }
  return password;
}

export const hashPassword = (password: string) => Bun.password.hash(password, { algorithm: 'argon2id' });

let decoyHash: Promise<string> | null = null;

/** Takes as long for an unknown account as for a wrong password. */
async function passwordMatches(password: string, hash: string | null | undefined): Promise<boolean> {
  decoyHash ??= hashPassword(crypto.randomUUID());
  const matches = await Bun.password.verify(password.slice(0, PASSWORD_MAX + 1), hash || (await decoyHash));
  return matches && !!hash;
}

// ---------------------------------------------------------------------------
// Attempt limits (in memory: a restart clears them)
// ---------------------------------------------------------------------------

const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const attempts = new Map<string, { count: number; resetAt: number }>();

/** Counts the attempt up front, so parallel guesses cannot slip past the limit. */
export function countAttempt(key: string, limit: number): void {
  const now = Date.now();
  if (attempts.size > 5000) {
    for (const [k, v] of attempts) if (v.resetAt <= now) attempts.delete(k);
  }
  let entry = attempts.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + ATTEMPT_WINDOW_MS };
    attempts.set(key, entry);
  }
  entry.count += 1;
  if (entry.count > limit) {
    const minutes = Math.ceil((entry.resetAt - now) / 60_000);
    throw new AccountError(`Too many attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`, 429);
  }
}

export function clearAttempts(key: string): void {
  attempts.delete(key);
}

// ---------------------------------------------------------------------------
// Activity log
// ---------------------------------------------------------------------------

export type AccountAction =
  | 'registered'
  | 'created'
  | 'signed_in'
  | 'sign_in_failed'
  | 'password_changed'
  | 'password_reset'
  | 'email_changed'
  | 'reset_code_issued' // older log rows only: one-time password codes were removed
  | 'role_changed'
  | 'suspended'
  | 'reactivated'
  | 'sessions_revoked'
  | 'registration_changed'
  | 'username_changed';

export function logAccountEvent(
  userId: string,
  action: AccountAction,
  actor: Actor,
  detail = '',
  db: Database = defaultDb
): void {
  db.prepare('INSERT INTO account_events (user_id, actor_id, action, detail, ip) VALUES (?, ?, ?, ?, ?)').run(
    userId,
    actor.actorId,
    action,
    detail,
    actor.ip || ''
  );
}

export function listAccountEvents(limit = 100, db: Database = defaultDb) {
  return db
    .query(`
      SELECT e.id, e.action, e.detail, e.ip, e.created_at AS createdAt,
             e.user_id AS userId, u.display_name AS userName,
             e.actor_id AS actorId, a.display_name AS actorName
      FROM account_events e
      LEFT JOIN users u ON u.id = e.user_id
      LEFT JOIN users a ON a.id = e.actor_id
      ORDER BY e.id DESC LIMIT ?
    `)
    .all(limit);
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

const USER_COLUMNS =
  'id, email, password_hash, display_name, avatar_url, role, status, created_at, last_login_at';

/** Any sign-in account. The Local Library user is not one: it has no password and cannot be managed. */
export function requireAccount(userId: string, db: Database): UserRow {
  const row = db.query(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).get(userId) as UserRow | null;
  if (!row || row.id === DEFAULT_USER_ID) throw new AccountError('Account not found', 404);
  return row;
}

export function findAccountIdByEmail(email: string, db: Database = defaultDb): string | null {
  const row = db
    .query('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?')
    .get(email.trim().toLowerCase(), DEFAULT_USER_ID) as { id: string } | null;
  return row?.id ?? null;
}

export function listAccounts(db: Database = defaultDb) {
  const rows = db
    .query(`
      SELECT ${USER_COLUMNS},
             (SELECT COUNT(*) FROM sessions s WHERE s.user_id = users.id AND s.expires_at > ?) AS sessions
      FROM users WHERE id != ? ORDER BY created_at ASC, id ASC
    `)
    .all(new Date().toISOString(), DEFAULT_USER_ID) as (UserRow & { sessions: number })[];
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    displayName: r.display_name,
    avatarUrl: r.avatar_url || '',
    role: parseRole(r.role),
    status: r.status,
    hasPassword: !!r.password_hash,
    sessions: r.sessions,
    createdAt: r.created_at,
    lastLoginAt: r.last_login_at,
  }));
}

export function insertAccount(
  params: { email: string; displayName: string; passwordHash: string | null; role?: UserRole },
  db: Database = defaultDb
): string {
  const id = newId('usr');
  try {
    db.prepare(`
      INSERT INTO users (id, email, password_hash, display_name, avatar_url, role)
      VALUES (?, ?, ?, ?, '', ?)
    `).run(id, params.email, params.passwordHash, params.displayName.slice(0, 80), params.role || 'user');
  } catch (err) {
    if (/UNIQUE/.test(String(err))) throw new AccountError('An account with this email already exists', 409);
    throw err;
  }
  return id;
}

/** Locking out the last administrator could only be undone from the command line. */
export function assertNotLastAdministrator(target: UserRow, db: Database): void {
  if (parseRole(target.role) !== 'administrator' || target.status !== 'active') return;
  const others = db
    .query(`
      SELECT COUNT(*) AS n FROM users
      WHERE role = 'administrator' AND status = 'active' AND password_hash IS NOT NULL AND id NOT IN (?, ?)
    `)
    .get(target.id, DEFAULT_USER_ID) as { n: number };
  if (others.n === 0) {
    throw new AccountError('This is the only administrator. Make someone else an administrator first.', 409);
  }
}

export function setAccountRole(userId: string, role: unknown, actor: Actor, db: Database = defaultDb): void {
  if (!isUserRole(role)) throw new AccountError('Unknown role');
  db.transaction(() => {
    const target = requireAccount(userId, db);
    const before = parseRole(target.role);
    if (before === role) return;
    assertNotLastAdministrator(target, db);
    db.prepare("UPDATE users SET role = ?, updated_at = datetime('now') WHERE id = ?").run(role, userId);
    logAccountEvent(userId, 'role_changed', actor, `${before} > ${role}`, db);
  }).immediate();
}

export function setAccountStatus(userId: string, status: unknown, actor: Actor, db: Database = defaultDb): void {
  if (status !== 'active' && status !== 'suspended') throw new AccountError('Unknown status');
  if (status === 'suspended' && userId === actor.actorId) {
    throw new AccountError('You cannot suspend your own account');
  }
  db.transaction(() => {
    const target = requireAccount(userId, db);
    if (target.status === status) return;
    if (status === 'suspended') {
      assertNotLastAdministrator(target, db);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    }
    db.prepare("UPDATE users SET status = ?, updated_at = datetime('now') WHERE id = ?").run(status, userId);
    logAccountEvent(userId, status === 'suspended' ? 'suspended' : 'reactivated', actor, '', db);
  }).immediate();
}

// ---------------------------------------------------------------------------
// Sign-in, passwords, email
// ---------------------------------------------------------------------------

/** Returns the account id, or throws. */
export async function verifySignIn(
  email: string,
  password: string,
  ip: string,
  db: Database = defaultDb
): Promise<string> {
  const pairKey = `signin|${ip}|${email}`;
  countAttempt(`signin|${ip}`, 40);
  countAttempt(pairKey, 8);

  const row = db.query(`SELECT ${USER_COLUMNS} FROM users WHERE LOWER(email) = ?`).get(email) as UserRow | null;
  if (!(await passwordMatches(password, row?.password_hash)) || !row) {
    if (row) logAccountEvent(row.id, 'sign_in_failed', { actorId: null, ip }, '', db);
    throw new AccountError('Invalid email or password', 401);
  }
  // Re-read: the account may have been suspended while the password was being checked
  if (requireAccount(row.id, db).status !== 'active') {
    throw new AccountError('This account is suspended', 403);
  }
  clearAttempts(pairKey);
  return row.id;
}

export async function confirmPassword(userId: string, password: unknown, db: Database): Promise<UserRow> {
  const key = `confirm|${userId}`;
  countAttempt(key, 8);
  const row = requireAccount(userId, db);
  // 403, not 401: the session is fine, so the client must not treat this as being signed out
  if (!(await passwordMatches(String(password || ''), row.password_hash))) {
    throw new AccountError('Current password is incorrect', 403);
  }
  clearAttempts(key);
  return row;
}

function storePassword(userId: string, passwordHash: string, db: Database): void {
  db.prepare(`
    UPDATE users SET password_hash = ?, password_changed_at = datetime('now'), updated_at = datetime('now')
    WHERE id = ?
  `).run(passwordHash, userId);
}

/** Signs out every other device. */
export async function changePassword(
  params: { userId: string; currentPassword: unknown; newPassword: unknown; keepToken: string; actor: Actor },
  db: Database = defaultDb
): Promise<void> {
  const next = checkNewPassword(params.newPassword);
  await confirmPassword(params.userId, params.currentPassword, db);
  const passwordHash = await hashPassword(next);
  db.transaction(() => {
    storePassword(params.userId, passwordHash, db);
    deleteOtherSessions(params.userId, params.keepToken, db);
    logAccountEvent(params.userId, 'password_changed', params.actor, '', db);
  })();
}

export async function changeEmail(
  params: { userId: string; password: unknown; email: unknown; actor: Actor },
  db: Database = defaultDb
): Promise<string> {
  const email = normalizeEmail(params.email);
  const row = await confirmPassword(params.userId, params.password, db);
  if (row.email === email) return email;
  try {
    db.transaction(() => {
      db.prepare("UPDATE users SET email = ?, updated_at = datetime('now') WHERE id = ?").run(email, params.userId);
      logAccountEvent(params.userId, 'email_changed', params.actor, `${row.email} > ${email}`, db);
    })();
  } catch (err) {
    if (/UNIQUE/.test(String(err))) throw new AccountError('An account with this email already exists', 409);
    throw err;
  }
  return email;
}

// ---------------------------------------------------------------------------
// Passwords set by an administrator. There is no mail server, so the administrator passes it on.
// ---------------------------------------------------------------------------

/** Sets someone else's password and signs them out everywhere. */
export async function setPasswordAsAdministrator(
  userId: string,
  newPassword: unknown,
  actor: Actor,
  db: Database = defaultDb
): Promise<void> {
  const next = checkNewPassword(newPassword);
  const passwordHash = await hashPassword(next);
  db.transaction(() => {
    if (requireAccount(userId, db).status !== 'active') {
      throw new AccountError('Reactivate this account first', 409);
    }
    storePassword(userId, passwordHash, db);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    logAccountEvent(userId, 'password_reset', actor, '', db);
  }).immediate();
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export function createSession(
  userId: string,
  client: { ip: string; userAgent: string },
  db: Database = defaultDb
): { rawToken: string; expiresAt: string } {
  const { rawToken, tokenHash } = generateSessionToken();
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
  db.transaction(() => {
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
    db.prepare(`
      INSERT INTO sessions (id, user_id, token_hash, expires_at, user_agent, ip, last_seen_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(newId('ses'), userId, tokenHash, expiresAt, client.userAgent.slice(0, 300), client.ip, now);
    db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(userId);
    logAccountEvent(userId, 'signed_in', { actorId: userId, ip: client.ip }, '', db);
  })();
  return { rawToken, expiresAt };
}

export function listSessions(userId: string, currentToken: string, db: Database = defaultDb) {
  const currentHash = hashSessionToken(currentToken);
  const rows = db
    .query(`
      SELECT id, token_hash, user_agent, ip, created_at, last_seen_at FROM sessions
      WHERE user_id = ? AND expires_at > ? ORDER BY COALESCE(last_seen_at, created_at) DESC
    `)
    .all(userId, new Date().toISOString()) as any[];
  return rows.map((r) => ({
    id: r.id as string,
    current: r.token_hash === currentHash,
    userAgent: r.user_agent as string,
    ip: r.ip as string,
    createdAt: r.created_at as string,
    lastSeenAt: (r.last_seen_at || r.created_at) as string,
  }));
}

export function revokeSession(userId: string, sessionId: string, actor: Actor, db: Database = defaultDb): boolean {
  const removed = db.prepare('DELETE FROM sessions WHERE id = ? AND user_id = ?').run(sessionId, userId).changes > 0;
  if (removed) logAccountEvent(userId, 'sessions_revoked', actor, '1', db);
  return removed;
}

function deleteOtherSessions(userId: string, keepToken: string, db: Database): number {
  return db
    .prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?')
    .run(userId, hashSessionToken(keepToken)).changes;
}

/** Pass an empty `keepToken` to sign out every device. */
export function revokeSessions(userId: string, keepToken: string, actor: Actor, db: Database = defaultDb): number {
  requireAccount(userId, db);
  const removed = deleteOtherSessions(userId, keepToken, db);
  if (removed > 0) logAccountEvent(userId, 'sessions_revoked', actor, String(removed), db);
  return removed;
}

// ---------------------------------------------------------------------------
// Registration switch
// ---------------------------------------------------------------------------

export function isRegistrationOpen(db: Database = defaultDb): boolean {
  const row = db.query("SELECT value FROM settings WHERE key = 'registration_open'").get() as { value: string } | null;
  return row?.value !== 'false';
}

export function setRegistrationOpen(open: boolean, actor: Actor, db: Database = defaultDb): void {
  if (isRegistrationOpen(db) === open) return;
  db.prepare(`
    INSERT INTO settings (key, value) VALUES ('registration_open', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(String(open));
  logAccountEvent(actor.actorId || DEFAULT_USER_ID, 'registration_changed', actor, open ? 'open' : 'closed', db);
}

// ---------------------------------------------------------------------------
// Curator panel database console
// ---------------------------------------------------------------------------

/**
 * The console's SQL box could otherwise read password hashes or hand out roles, which would make
 * every role worth the same as Administrator. Table names cannot be computed in SQLite, so looking
 * for them in the text is enough once whole-file copies and schema rewriting are ruled out.
 */
export function assertSqlAvoidsAccounts(sql: string): void {
  if (/\b(users|sessions|oauth_accounts|account_codes|account_events)\b/i.test(sql)) {
    throw new AccountError('Account tables are not available here. Manage accounts from the Account window.', 403);
  }
  if (/\b(attach|writable_schema|sqlite_dbpage)\b|\bvacuum\b[\s\S]*\binto\b/i.test(sql)) {
    throw new AccountError('That kind of statement is not available here.', 403);
  }
}
