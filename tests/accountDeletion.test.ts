import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '..');

// Runs in a scratch folder so uploads land in <scratch>/data/user-media, never the real data/
const PRELUDE = `
  import assert from 'node:assert/strict';
  import fs from 'node:fs';
  import { db, initDb, createNode } from '${ROOT}/server/db.ts';
  import { runMigrations } from '${ROOT}/server/migrations/runner.ts';
  import { handleAuthAndMediaRoute } from '${ROOT}/server/authRoutes.ts';
  import { resolveRequestUser, needsAccount } from '${ROOT}/server/authContext.ts';
  import { sqliteSessionStore } from '${ROOT}/server/stores/sqliteStores.ts';
  import { saveUserMediaUpload, USER_MEDIA_DIR } from '${ROOT}/server/userMedia.ts';
  import { ACCOUNT_DELETE_TARGETS, DELETED_ACCOUNT_ACTOR } from '${ROOT}/server/accountDeletion.ts';

  runMigrations(db);
  initDb();
  const call = async (path, { method = 'GET', body, token } = {}) => {
    const url = new URL('http://localhost' + path);
    const req = new Request(url, {
      method,
      headers: token ? { authorization: 'Bearer ' + token } : {},
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const user = resolveRequestUser({ headers: req.headers, sessionStore: sqliteSessionStore, authRequired: false });
    if (!user?.authenticated && needsAccount(method, url.pathname)) return { status: 401 };
    const res = await handleAuthAndMediaRoute({ req, url, path: url.pathname, method, user, authRequired: false, ip: '10.0.0.' + Math.floor(Math.random() * 250) });
    return res ? { status: res.status, cookie: res.headers.get('set-cookie') || '', ...(await res.json()) } : { status: 0 };
  };
  const register = name =>
    call('/api/auth/register', { method: 'POST', body: { email: name + '@test.local', password: 'password-' + name, displayName: name } });

  /** Every row, in every table, that mentions the id anywhere. */
  const mentions = id => {
    const out = {};
    const tables = db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
    for (const { name } of tables) {
      const cols = db.query('PRAGMA table_info("' + name + '")').all().map(c => c.name);
      const where = cols.map(c => 'CAST("' + c + '" AS TEXT) LIKE ?').join(' OR ');
      const n = db.query('SELECT COUNT(*) AS n FROM "' + name + '" WHERE ' + where).get(...cols.map(() => '%' + id + '%')).n;
      if (n) out[name] = n;
    }
    return out;
  };
  const countRows = () => Object.fromEntries(
    db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()
      .map(({ name }) => [name, db.query('SELECT COUNT(*) AS n FROM "' + name + '"').get().n])
  );

  /** Gives the account a row in every table that holds account data. */
  const seed = async (me, other, tag) => {
    const folder = createNode({ name: 'Folder ' + tag, type: 'folder', parent_id: null }, me);
    const album = createNode({ name: 'Album ' + tag, type: 'album', parent_id: folder.id }, me);
    db.prepare("UPDATE nodes SET rating = 8, review_notes = 'note' WHERE id = ?").run(album.id);
    db.prepare("INSERT INTO tracks (node_id, title, artist, album, user_id, rating, review_notes, is_pick, played_at) VALUES (?, 'T', 'A', 'B', ?, 9, 'n', 1, 1700000000)")
      .run(album.id, me);
    db.prepare("INSERT INTO user_settings (user_id, key, value) VALUES (?, 'deezer_session', '{\\"arl\\":\\"x\\"}')").run(me);
    db.prepare("INSERT OR IGNORE INTO user_workspaces (id, user_id, node_id, history, history_index, sort_order) VALUES (?, ?, ?, '[]', 0, 0)").run('ws_' + tag, me, folder.id);
    db.prepare("INSERT INTO account_codes (id, user_id, code_hash, expires_at) VALUES (?, ?, ?, 9999999999)").run('code_' + tag, me, 'h' + tag);
    db.prepare("INSERT INTO oauth_accounts (id, user_id, provider, provider_user_id) VALUES (?, ?, 'apple', ?)").run('oa_' + tag, me, 'p' + tag);
    db.prepare("INSERT INTO follows (follower_id, followee_id) VALUES (?, ?)").run(me, other);
    db.prepare("INSERT INTO blocks (blocker_id, blocked_id) VALUES (?, ?)").run(me, other);
    db.prepare("INSERT INTO reports (id, reporter_id, target_user_id, subject_type, subject_id, reason, details, status) VALUES (?, ?, ?, 'user', ?, 'spam', '', 'open')").run('rep_' + tag, me, other, other);
    db.prepare("INSERT INTO sends (id, sender_id, recipient_id, subject_type, data, note) VALUES (?, ?, ?, 'album', '{}', '')").run('snd_' + tag, me, other);
    db.prepare("INSERT INTO notifications (id, user_id, kind, actor_id, subject_type, subject_id, data) VALUES (?, ?, 'follow', ?, 'user', ?, '{}')").run('ntf_' + tag, other, me, me);
    db.prepare("INSERT INTO reactions (id, user_id, owner_id, subject_type, subject_id, reaction) VALUES (?, ?, ?, 'node', 'x', 'fire')").run('rx_' + tag, me, other);
    db.prepare("INSERT INTO activity_events (id, user_id, kind, subject_type, subject_id, data) VALUES (?, ?, 'rated', 'node', ?, '{}')").run('act_' + tag, me, album.id);
    db.prepare("INSERT INTO taste_scores (viewer_id, other_id, score, shared, computed_at) VALUES (?, ?, 50, 3, 'now')").run(me, other);
    db.prepare("INSERT INTO taste_scores (viewer_id, other_id, score, shared, computed_at) VALUES (?, ?, 50, 3, 'now')").run(other, me);
    db.prepare("INSERT INTO taste_refresh (viewer_id, refreshed_at, requested_at) VALUES (?, 'now', 'now')").run(me);
    db.prepare("INSERT OR REPLACE INTO user_levels (user_id, xp, level, best_level, trust, breakdown, computed_at) VALUES (?, 10, 1, 1, 0, '{}', 'now')").run(me);
    db.prepare("INSERT INTO level_baselines (user_id, xp, counts, taken_at) VALUES (?, 10, '{}', 'now')").run(me);
    db.prepare("INSERT INTO heal_reports (id, user_id, target_type, target, reason, details, job_keys, status, created_at) VALUES (?, ?, 'album', '{}', 'cover', '', '[]', 'queued', 'now')").run('hr_' + tag, me);
    db.prepare("INSERT INTO curator_override_history (override_id, entity_type, entity_key, display_name, action, previous_overrides_json, new_overrides_json, actor) VALUES ('o', 'album', ?, 'x', 'set', '{}', '{}', ?)").run('k' + tag, me);
    db.prepare("INSERT INTO account_events (user_id, actor_id, action, detail, ip) VALUES (?, ?, 'role_changed', '', '')").run(other, me);
    db.prepare("INSERT OR IGNORE INTO live_events (id, name, local_date, starts_at, past_after, first_seen_at, updated_at) VALUES ('ev_0123456789abcdef', 'A show', '2030-01-01', 1, 2, 1, 1)").run();
    db.prepare("INSERT INTO live_attendance (user_id, event_id, status, rating, note) VALUES (?, 'ev_0123456789abcdef', 'went', 80, 'x')").run(me);
    db.prepare("INSERT INTO live_notices (user_id, key, created_at) VALUES (?, 'near:x', 1)").run(me);
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82, ...new TextEncoder().encode(tag)]);
    return saveUserMediaUpload({ userId: me, file: new File([png], 'a.png', { type: 'image/png' }), kind: 'avatar' });
  };
`;

function runScript(name: string, body: string): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `fmsort-acctdel-${name}-`));
  try {
    const res = Bun.spawnSync(['bun', '-e', PRELUDE + body], {
      cwd: dir,
      env: { ...process.env, FMSORT_DB_PATH: path.join(dir, 'data', 'fmsort.db') },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    assert.equal(res.exitCode, 0, res.stderr.toString() + res.stdout.toString());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('deleting an account removes its rows from every table and leaves others intact', () => {
  runScript('rows', `
    const ann = await register('Ann');
    const bo = await register('Bo');
    const cy = await register('Cy');
    const annId = ann.user.id, boId = bo.user.id, cyId = cy.user.id;
    const annMedia = await seed(annId, boId, 'ann');
    const boMedia = await seed(boId, cyId, 'bo');
    const annFile = USER_MEDIA_DIR + '/' + annMedia.url.split('/').pop();
    const boFile = USER_MEDIA_DIR + '/' + boMedia.url.split('/').pop();
    assert.ok(fs.existsSync(annFile) && fs.existsSync(boFile));

    // Every table the deletion targets has a row for Ann before
    for (const [table, column] of ACCOUNT_DELETE_TARGETS) {
      const n = db.query('SELECT COUNT(*) AS n FROM "' + table + '" WHERE "' + column + '" = ?').get(annId).n;
      // Two-sided tables are seeded on one side for Ann; the generic scan below covers both
      if (['follows', 'blocks', 'reports', 'sends', 'reactions', 'notifications'].includes(table)) continue;
      assert.ok(n > 0, table + '.' + column + ' was not seeded');
    }

    const beforeAnn = mentions(annId);
    assert.ok(Object.keys(beforeAnn).length >= 24, JSON.stringify(beforeAnn));
    const beforeBo = mentions(boId);
    const before = countRows();
    const res = await call('/api/auth/account', { method: 'DELETE', token: ann.token, body: { password: 'password-Ann' } });
    assert.equal(res.status, 200, JSON.stringify(res));
    assert.equal(res.success, true);
    assert.match(res.cookie, /fmsort_session=;.*Max-Age=0/);

    // Nothing anywhere still names Ann
    assert.deepEqual(mentions(annId), {});
    assert.equal(db.query("SELECT COUNT(*) AS n FROM users WHERE email = 'ann@test.local'").get().n, 0);
    assert.equal(db.query('SELECT actor FROM curator_override_history WHERE entity_key = ?').get('kann').actor, DELETED_ACCOUNT_ACTOR);
    assert.equal(fs.existsSync(annFile), false);
    assert.equal(fs.existsSync(boFile), true);

    // Bo keeps everything except what involved Ann
    const afterBo = mentions(boId);
    for (const t of ['nodes', 'tracks', 'spaces', 'user_settings', 'user_media', 'sessions', 'user_levels', 'heal_reports', 'activity_events']) {
      assert.equal(afterBo[t], beforeBo[t], t);
    }
    assert.equal(db.query('SELECT COUNT(*) AS n FROM follows WHERE follower_id = ? AND followee_id = ?').get(boId, cyId).n, 1);
    assert.equal(db.query('SELECT COUNT(*) AS n FROM sends WHERE sender_id = ?').get(boId).n, 1);
    assert.equal(db.query('SELECT COUNT(*) AS n FROM users').get().n, before.users - 1);
    assert.equal((await call('/api/auth/me', { token: bo.token })).authenticated, true);

    // Ann's token is dead and her sign-in is gone
    assert.equal((await call('/api/auth/me', { token: ann.token })).authenticated, false);
    assert.equal((await call('/api/auth/login', { method: 'POST', body: { email: 'ann@test.local', password: 'password-Ann' } })).status, 401);
    // The email can be used again
    assert.equal((await register('Ann')).status, 201);
  `);
});

test('account deletion needs the password and a signed-in account', () => {
  runScript('guards', `
    const ann = await register('Ann');
    const wrong = await call('/api/auth/account', { method: 'DELETE', token: ann.token, body: { password: 'nope-nope-nope' } });
    assert.equal(wrong.status, 403);
    assert.equal((await call('/api/auth/account', { method: 'DELETE', token: ann.token, body: {} })).status, 400);
    assert.equal(db.query('SELECT COUNT(*) AS n FROM users WHERE id = ?').get(ann.user.id).n, 1);
    assert.equal((await call('/api/auth/me', { token: ann.token })).authenticated, true);

    // Signed out (the anonymous Local Library user) is refused
    assert.equal((await call('/api/auth/account', { method: 'DELETE', body: { password: 'x' } })).status, 401);
    // Even if the route were reached without the write gate
    const url = new URL('http://localhost/api/auth/account');
    const req = new Request(url, { method: 'DELETE', body: JSON.stringify({ password: 'x' }) });
    const local = resolveRequestUser({ headers: req.headers, sessionStore: sqliteSessionStore, authRequired: false });
    const res = await handleAuthAndMediaRoute({ req, url, path: url.pathname, method: 'DELETE', user: local, authRequired: false, ip: '10.0.0.9' });
    assert.equal(res.status, 401);
    assert.equal(db.query('SELECT COUNT(*) AS n FROM users WHERE id = ?').get(local.userId).n, 1);
  `);
});

test('the last administrator cannot delete their account', () => {
  runScript('admin', `
    const ann = await register('Ann');
    const bo = await register('Bo');
    db.prepare("UPDATE users SET role = 'administrator' WHERE id = ?").run(ann.user.id);
    const refused = await call('/api/auth/account', { method: 'DELETE', token: ann.token, body: { password: 'password-Ann' } });
    assert.equal(refused.status, 409);
    assert.match(refused.error, /only administrator/);
    assert.equal(db.query('SELECT COUNT(*) AS n FROM users WHERE id = ?').get(ann.user.id).n, 1);

    // A user with no service role can always go
    assert.equal((await call('/api/auth/account', { method: 'DELETE', token: bo.token, body: { password: 'password-Bo' } })).status, 200);

    // Once there is another administrator, Ann can go too
    const cy = await register('Cy');
    db.prepare("UPDATE users SET role = 'administrator' WHERE id = ?").run(cy.user.id);
    assert.equal((await call('/api/auth/account', { method: 'DELETE', token: ann.token, body: { password: 'password-Ann' } })).status, 200);
    assert.equal((await call('/api/auth/account', { method: 'DELETE', token: cy.token, body: { password: 'password-Cy' } })).status, 409);
  `);
});
