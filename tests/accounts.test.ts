import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../server/migrations/runner.ts';

/** Runs a script in its own process: importing server/db.ts opens whatever FMSORT_DB_PATH names. */
function runIsolated(script: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fmsort-accounts-'));
  try {
    const res = Bun.spawnSync(['bun', '-e', script], {
      cwd: process.cwd(),
      env: { ...process.env, FMSORT_DB_PATH: path.join(dir, 'fmsort.db') },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    assert.equal(res.exitCode, 0, res.stderr.toString());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('migration 012 renames the old admin role and drops unknown roles', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fmsort-roles-'));
  const dbPath = path.join(dir, 'test.db');
  const db = new Database(dbPath, { create: true });
  try {
    runMigrations(db, dbPath);
    db.exec(`
      DELETE FROM schema_migrations WHERE name LIKE '012%';
      UPDATE users SET role = 'admin' WHERE id = 'usr_local_admin';
      INSERT INTO users (id, email, display_name, role) VALUES
        ('usr_c', 'c@test.local', 'C', 'curator'), ('usr_x', 'x@test.local', 'X', 'superuser'), ('usr_n', 'n@test.local', 'N', NULL);
    `);
    runMigrations(db, dbPath);
    const roles = Object.fromEntries(
      (db.query('SELECT id, role FROM users').all() as { id: string; role: string }[]).map((r) => [r.id, r.role])
    );
    assert.deepEqual(roles, { usr_local_admin: 'administrator', usr_c: 'curator', usr_x: 'user', usr_n: 'user' });
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const HTTP_PRELUDE = `
  import assert from 'node:assert/strict';
  import { db, initDb } from './server/db.ts';
  import { runMigrations } from './server/migrations/runner.ts';
  import { handleAuthAndMediaRoute } from './server/authRoutes.ts';
  import { resolveRequestUser } from './server/authContext.ts';
  import { sqliteSessionStore } from './server/stores/sqliteStores.ts';
  import * as accounts from './server/accounts.ts';

  runMigrations(db);
  initDb();
  const call = async (path, { method = 'GET', body, token, ip = '10.0.0.1', authRequired = false } = {}) => {
    const url = new URL('http://localhost' + path);
    const req = new Request(url, {
      method,
      headers: token ? { authorization: 'Bearer ' + token } : {},
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const user = resolveRequestUser({ headers: req.headers, sessionStore: sqliteSessionStore, authRequired });
    const res = await handleAuthAndMediaRoute({ req, url, path: url.pathname, method, user, authRequired, ip });
    return res ? { status: res.status, ...(await res.json()) } : { status: 0 };
  };
  const register = async (name) =>
    call('/api/auth/register', { method: 'POST', body: { email: name + '@test.local', password: 'password-' + name, displayName: name } });
  const login = (email, password, ip) => call('/api/auth/login', { method: 'POST', body: { email, password }, ip });
  const cli = { actorId: null };
`;

test('only a signed-in administrator can manage accounts, and the last one cannot be removed', () => {
  runIsolated(`${HTTP_PRELUDE}
    const boss = await register('boss');
    const ann = await register('ann');
    assert.equal(boss.status, 201);
    assert.equal(ann.user.role, 'user');

    // Signed out there is no user to show, whatever AUTH_REQUIRED says
    assert.equal((await call('/api/auth/me')).user, null);
    assert.equal((await call('/api/admin/accounts')).status, 401);
    assert.equal((await call('/api/admin/accounts/' + ann.user.id, { method: 'PATCH', body: { role: 'administrator' } })).status, 401);
    assert.equal((await call('/api/admin/accounts', { token: ann.token })).status, 403);

    accounts.setAccountRole(boss.user.id, 'administrator', cli);
    const patch = (id, body, token = boss.token) => call('/api/admin/accounts/' + id, { method: 'PATCH', body, token });

    for (const role of ['elevated', 'curator']) {
      const res = await patch(ann.user.id, { role });
      assert.equal(res.accounts.find(a => a.id === ann.user.id).role, role);
      assert.equal((await call('/api/auth/me', { token: ann.token })).user.role, role);
      assert.equal((await call('/api/admin/accounts', { token: ann.token })).status, 403);
    }
    assert.equal((await patch(ann.user.id, { role: 'admin' })).status, 400);
    assert.equal((await patch('usr_local_admin', { role: 'user' })).status, 404);
    assert.ok(!JSON.stringify(await call('/api/admin/accounts', { token: boss.token })).includes('argon2'));

    // Last administrator
    assert.equal((await patch(boss.user.id, { role: 'user' })).status, 409);
    assert.equal((await patch(boss.user.id, { status: 'suspended' })).status, 400);
    await patch(ann.user.id, { role: 'administrator' });
    assert.equal((await patch(boss.user.id, { role: 'user' })).status, 200);
    assert.equal((await call('/api/admin/events', { token: boss.token })).status, 403);
    const { events } = await call('/api/admin/events', { token: ann.token });
    assert.equal(events[0].detail, 'administrator > user');
    assert.equal(events[0].actorId, boss.user.id);
  `);
});

test('suspension, administrator-set passwords, sessions, password and email changes', () => {
  runIsolated(`${HTTP_PRELUDE}
    const boss = await register('boss');
    const ann = await register('ann');
    accounts.setAccountRole(boss.user.id, 'administrator', cli);
    const admin = (path, method, body) => call('/api/admin/' + path, { method, body, token: boss.token });

    // Password change keeps this device and signs out the other
    const other = await login('ann@test.local', 'password-ann');
    assert.equal((await call('/api/auth/sessions', { token: ann.token })).sessions.length, 2);
    const change = (currentPassword) => call('/api/auth/password', { method: 'POST', token: ann.token, body: { currentPassword, newPassword: 'second-password' } });
    assert.equal((await change('wrong')).status, 403);
    assert.equal((await change('password-ann')).status, 200);
    assert.equal((await call('/api/auth/sessions', { token: other.token })).status, 401);
    assert.equal((await login('ann@test.local', 'password-ann')).status, 401);

    // A session id belonging to someone else is not found
    const bossSession = (await call('/api/auth/sessions', { token: boss.token })).sessions[0].id;
    assert.equal((await call('/api/auth/sessions/' + bossSession, { method: 'DELETE', token: ann.token })).status, 404);

    const email = (value, password) => call('/api/auth/email', { method: 'POST', token: ann.token, body: { email: value, password } });
    assert.equal((await email('boss@test.local', 'second-password')).status, 409);
    assert.equal((await email('Ann2@test.local', 'nope')).status, 403);
    assert.equal((await email('Ann2@test.local', 'second-password')).email, 'ann2@test.local');

    // Suspension ends sessions and blocks sign-in and new passwords
    await admin('accounts/' + ann.user.id, 'PATCH', { status: 'suspended' });
    assert.equal((await call('/api/auth/sessions', { token: ann.token })).status, 401);
    assert.equal((await login('ann2@test.local', 'second-password')).status, 403);
    assert.equal((await admin('accounts/' + ann.user.id + '/password', 'POST', { password: 'third-password' })).status, 409);
    await admin('accounts/' + ann.user.id, 'PATCH', { status: 'active' });

    // An administrator sets a new password, which signs the person out everywhere
    const again = await login('ann2@test.local', 'second-password');
    assert.equal((await admin('accounts/' + ann.user.id + '/password', 'POST', { password: 'short' })).status, 400);
    assert.equal((await admin('accounts/' + ann.user.id + '/password', 'POST', { password: 'third-password' })).accounts.length, 2);
    assert.equal((await call('/api/auth/sessions', { token: again.token })).status, 401);
    assert.equal((await login('ann2@test.local', 'second-password')).status, 401);
    assert.equal((await login('ann2@test.local', 'third-password')).status, 200);
    // Codes are gone
    assert.equal((await call('/api/auth/reset', { method: 'POST', body: { code: 'x', password: 'fourth-password' } })).status === 200, false);

    // Account made by an administrator, while registration is closed
    assert.equal((await admin('registration', 'PUT', { open: false })).registrationOpen, false);
    assert.equal((await register('eve')).status, 403);
    assert.equal((await admin('accounts', 'POST', { email: 'new@test.local', displayName: 'New', role: 'elevated' })).status, 400);
    await admin('accounts', 'POST', { email: 'new@test.local', displayName: 'New', role: 'elevated', password: 'first-password' });
    assert.equal((await login('new@test.local', 'anything')).status, 401);
    const joined = await login('new@test.local', 'first-password');
    assert.equal(joined.user.role, 'elevated');
  `);
});

test('repeated wrong passwords are blocked, and the database console cannot reach account tables', () => {
  runIsolated(`${HTTP_PRELUDE}
    await register('ann');
    for (let i = 0; i < 8; i++) assert.equal((await login('ann@test.local', 'wrong')).status, 401);
    assert.equal((await login('ann@test.local', 'password-ann')).status, 429);
    assert.equal((await login('ann@test.local', 'password-ann', '10.0.0.2')).status, 200);

    for (const sql of [
      "UPDATE users SET role = 'administrator'",
      'select * from "Sessions"',
      'WITH x AS (SELECT password_hash FROM main.users) SELECT * FROM x',
      "VACUUM INTO 'copy.db'",
      "ATTACH 'data/fmsort.db' AS lib",
    ]) assert.throws(() => accounts.assertSqlAvoidsAccounts(sql), sql);
    accounts.assertSqlAvoidsAccounts('SELECT * FROM user_settings');
    accounts.assertSqlAvoidsAccounts('VACUUM');
  `);
});
