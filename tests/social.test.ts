import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pickUsername, usernameFromPath, usernameProblem } from '../src/services/usernames.ts';

test('username rules', () => {
  assert.equal(usernameProblem('err'), '');
  assert.equal(usernameProblem('@Err'), '');
  assert.notEqual(usernameProblem('ab'), '');
  assert.notEqual(usernameProblem('admin'), '');
  assert.notEqual(usernameProblem('profile'), '');
  assert.notEqual(usernameProblem('a b'), '');
  assert.notEqual(usernameProblem('a__b'), '');
  assert.equal(usernameFromPath('/err'), 'err');
  assert.equal(usernameFromPath('/media'), '');
  assert.equal(usernameFromPath('/a/b'), '');
  assert.equal(usernameFromPath('/%E0%A4%A'), '');
  assert.equal(pickUsername(['Zoë Q', 'zqq'], n => n === 'zoe_q'), 'zqq');
  assert.equal(pickUsername(['Zoë Q'], n => n === 'zoe_q'), 'zoe_q_2');
});

const PRELUDE = `
  import assert from 'node:assert/strict';
  import { db, initDb } from './server/db.ts';
  import { runMigrations } from './server/migrations/runner.ts';
  import { handleAuthAndMediaRoute } from './server/authRoutes.ts';
  import { resolveRequestUser, needsAccount } from './server/authContext.ts';
  import { sqliteSessionStore } from './server/stores/sqliteStores.ts';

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
    const res = await handleAuthAndMediaRoute({ req, url, path: url.pathname, method, user, authRequired: false, ip: '10.0.0.1' });
    return res ? { status: res.status, ...(await res.json()) } : { status: 0 };
  };
  const register = (name, extra = {}) =>
    call('/api/auth/register', { method: 'POST', body: { email: name + '@test.local', password: 'password-' + name, displayName: name, ...extra } });
`;

test('usernames at registration, follows, friends and public profiles', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fmsort-social-'));
  const script = `${PRELUDE}
    const ann = await register('Ann');
    const ann2 = await register('Ann', { email: 'ann.two@test.local' });
    const bo = await register('Bo', { username: 'bobo' });
    assert.equal(ann.user.username, 'ann');
    assert.equal(ann.profile.handle, 'ann');
    assert.equal(bo.user.username, 'bobo');
    assert.equal((await register('Cy', { username: 'bobo' })).status, 409);
    assert.equal((await register('Dee', { username: 'admin' })).status, 400);
    assert.match(ann2.user.username, /^ann/);
    assert.notEqual(ann2.user.username, 'ann');

    // Following needs an account; reading does not
    assert.equal((await call('/api/users/bobo/follow', { method: 'PUT' })).status, 401);
    assert.equal((await call('/api/users/bobo')).profile.username, 'bobo');

    const t = ann.token, tb = bo.token;
    assert.equal((await call('/api/users/bobo/follow', { method: 'PUT', token: t })).relation.friends, false);
    assert.equal((await call('/api/users/ann/follow', { method: 'PUT', token: tb })).relation.friends, true);
    const prof = await call('/api/users/ann', { token: tb });
    // Followers are private: others get no count or list, the owner gets both
    assert.deepEqual(prof.profile.counts, { following: 1, friends: 1 });
    assert.equal((await call('/api/users/ann', { token: t })).profile.counts.followers, 1);
    assert.equal((await call('/api/users/ann/followers', { token: tb })).status, 403);
    assert.equal((await call('/api/users/ann/followers')).status, 403);
    assert.equal((await call('/api/users/ann/followers', { token: t })).people[0].username, 'bobo');
    assert.equal(prof.profile.relation.friends, true);
    assert.equal((await call('/api/users/ann/friends')).people[0].username, 'bobo');
    assert.equal((await call('/api/users/search?q=bob')).people[0].username, 'bobo');
    // Special characters: accents, case beyond A-Z and curly quotes never stop a match
    const zoe = await register('Zoë Ångström', { username: 'zoe_a', email: 'zoe@test.local' });
    assert.equal(zoe.user.username, 'zoe_a');
    for (const q of ['zoë', 'ZOË', 'zoe angstrom', 'Ångström', 'ANGSTROM', '@zoe_a']) {
      assert.equal((await call('/api/users/search?q=' + encodeURIComponent(q))).people[0]?.username, 'zoe_a', q);
    }
    assert.equal((await call('/api/users/ann/follow', { method: 'PUT', token: t })).status, 400);
    assert.equal((await call('/api/users/nobody_here')).status, 404);
    assert.ok(Array.isArray((await call('/api/users/ann/library')).tree));

    // Changing the username moves the profile; the handle follows; a taken name is refused
    assert.equal((await call('/api/auth/username', { method: 'PUT', token: tb, body: { username: 'ANN' } })).status, 409);
    assert.equal((await call('/api/auth/username', { method: 'PUT', token: tb, body: { username: 'beau' } })).username, 'beau');
    assert.equal((await call('/api/users/bobo')).status, 404);
    assert.equal((await call('/api/auth/me', { token: tb })).user.username, 'beau');
    assert.equal((await call('/api/auth/profile', { token: tb })).profile.handle, 'beau');
    // Editing the handle in the profile is a username change too
    assert.equal((await call('/api/auth/profile', { method: 'PATCH', token: tb, body: { handle: 'ann' } })).status, 409);
    assert.equal((await call('/api/auth/profile', { method: 'PATCH', token: tb, body: { handle: '@Beau_2' } })).profile.handle, 'beau_2');
    assert.equal((await call('/api/users/ann/friends')).people[0].username, 'beau_2');

    assert.equal((await call('/api/users/beau_2/follow', { method: 'DELETE', token: t })).relation.following, false);
    assert.equal((await call('/api/users/ann')).profile.counts.friends, 0);
    assert.equal((await call('/api/users/beau_2/follower', { method: 'DELETE', token: t })).relation.followedBy, false);
    assert.equal((await call('/api/users/ann', { token: t })).profile.counts.followers, 0);
    db.exec("UPDATE users SET status = 'suspended' WHERE username = 'beau_2'");
    assert.equal((await call('/api/users/beau_2')).status, 404);
  `;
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
});

test('privacy settings, blocks, reports and notifications', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fmsort-social-priv-'));
  const script = `${PRELUDE}
    const { createNode } = await import('./server/db.ts');
    const cat = await register('Cat', { username: 'cat' });
    const dan = await register('Dan', { username: 'dan' });
    const eve = await register('Eve', { username: 'eve' });
    const tc = cat.token, td = dan.token, te = eve.token;
    const catId = cat.user.id;
    createNode({ parent_id: null, type: 'Album', name: 'Secret Album', rating: 80, review_notes: 'my private note' }, catId);

    // Defaults: public profile, crates, ratings; notes only for the owner
    const priv = await call('/api/social/privacy', { token: tc });
    assert.deepEqual(priv.privacy, { profile: 'public', ratings: 'public', crates: 'public', notes: 'self', history: 'public', activity: 'public', shows: 'friends' });
    assert.equal((await call('/api/social/privacy')).status, 401);
    let lib = (await call('/api/users/cat/library')).tree.filter(n => n.name === 'Secret Album');
    assert.equal(lib.length, 1);
    assert.equal(lib[0].rating, 80);
    assert.equal(lib[0].review_notes, '');
    // The owner sees their own notes
    assert.equal((await call('/api/users/cat/library', { token: tc })).tree.find(n => n.name === 'Secret Album').review_notes, 'my private note');
    // The owner's profile carries their settings; others' doesn't
    assert.equal((await call('/api/users/cat', { token: tc })).profile.privacy.notes, 'self');
    assert.equal((await call('/api/users/cat')).profile.privacy, undefined);

    // Ratings to friends only: strangers lose scores, friends keep them
    await call('/api/social/privacy', { method: 'PUT', token: tc, body: { ratings: 'friends', crates: 'public' } });
    assert.equal((await call('/api/users/cat/library', { token: te })).tree.find(n => n.name === 'Secret Album').rating, null);
    await call('/api/users/dan/follow', { method: 'PUT', token: tc });
    await call('/api/users/cat/follow', { method: 'PUT', token: td });
    assert.equal((await call('/api/users/cat/library', { token: td })).tree.find(n => n.name === 'Secret Album').rating, 80);
    // Crates only me: the library is empty for others
    await call('/api/social/privacy', { method: 'PUT', token: tc, body: { crates: 'self' } });
    assert.equal((await call('/api/users/cat/library', { token: td })).tree.filter(n => n.name === 'Secret Album').length, 0);

    // Profile only me: a clean private page, nothing else served, not in search, can't be followed
    await call('/api/social/privacy', { method: 'PUT', token: tc, body: { profile: 'self' } });
    const p = (await call('/api/users/cat', { token: te })).profile;
    assert.equal(p.private, true);
    assert.equal(p.bio, undefined);
    assert.equal(p.counts, undefined);
    assert.equal((await call('/api/users/cat/library', { token: te })).status, 403);
    assert.equal((await call('/api/users/cat/friends', { token: te })).status, 403);
    assert.equal((await call('/api/users/search?q=cat', { token: te })).people.length, 0);
    assert.equal((await call('/api/users/cat/follow', { method: 'PUT', token: te })).status, 403);
    // Profile friends-only: friends see it, others get the private page but can follow
    await call('/api/social/privacy', { method: 'PUT', token: tc, body: { profile: 'friends' } });
    assert.equal((await call('/api/users/cat', { token: td })).profile.private, false);
    assert.equal((await call('/api/users/cat', { token: te })).profile.canFollow, true);
    await call('/api/social/privacy', { method: 'PUT', token: tc, body: { profile: 'public' } });

    // Notifications: dan followed cat back, so cat has a follow_back from dan; eve's follow arrives as "follow"
    let n = await call('/api/social/notifications', { token: tc });
    assert.equal(n.notifications[0].kind, 'follow_back');
    assert.equal(n.notifications[0].actor.username, 'dan');
    await call('/api/users/cat/follow', { method: 'PUT', token: te });
    n = await call('/api/social/notifications', { token: tc });
    assert.equal(n.notifications[0].kind, 'follow');
    assert.equal(n.unread, 2);
    // Unfollowing straight away takes the unread notification back
    await call('/api/users/cat/follow', { method: 'DELETE', token: te });
    assert.equal((await call('/api/social/notifications', { token: tc })).unread, 1);
    assert.equal((await call('/api/social/notifications/read', { method: 'POST', token: tc, body: {} })).unread, 0);
    assert.equal((await call('/api/social/notifications/unread', { token: tc })).unread, 0);

    // Blocking: follows both ways go, each is hidden from the other, no notifications
    assert.equal((await call('/api/users/dan/block', { method: 'PUT', token: tc })).blocked, true);
    assert.equal((await call('/api/users/cat', { token: tc })).profile.counts.friends, 0);
    assert.equal((await call('/api/users/cat', { token: td })).status, 404);
    assert.equal((await call('/api/users/dan', { token: tc })).status, 404);
    assert.equal((await call('/api/users/search?q=dan', { token: tc })).people.length, 0);
    assert.equal((await call('/api/users/cat/follow', { method: 'PUT', token: td })).status, 404);
    assert.equal((await call('/api/social/notifications', { token: tc })).notifications.length, 0);
    assert.equal((await call('/api/social/blocks', { token: tc })).blocked[0].username, 'dan');
    assert.equal((await call('/api/users/dan/block', { method: 'DELETE', token: tc })).blocked, false);
    assert.equal((await call('/api/users/dan', { token: tc })).profile.username, 'dan');

    // Reports: need a known reason and an account; stored, never shown back
    assert.equal((await call('/api/users/eve/report', { method: 'POST', token: tc, body: { reason: 'nope' } })).status, 400);
    assert.ok((await call('/api/users/eve/report', { method: 'POST', token: tc, body: { reason: 'spam', details: 'x' } })).id);
    assert.equal((await call('/api/users/eve/report', { method: 'POST', body: { reason: 'spam' } })).status, 401);
    assert.equal(db.query("SELECT COUNT(*) AS c FROM reports WHERE reason = 'spam'").get().c, 1);
  `;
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
});

test('long people lists: pages, totals, a name filter and lists without friends', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fmsort-social-lists-'));
  const script = `${PRELUDE}
    const me = await register('Hub', { username: 'hub' });
    const names = ['fay', 'gus', 'hal', 'ivy', 'joe', 'kit'];
    const others = [];
    for (const n of names) others.push(await register(n, { username: n, email: n + '@lists.local' }));
    const t = me.token;
    // Follows go straight into the table so the follow rate limit stays out of it
    const ins = db.prepare("INSERT INTO follows (follower_id, followee_id, created_at) VALUES (?, ?, datetime('now', ?))");
    others.forEach((o, i) => ins.run(me.user.id, o.user.id, '-' + i + ' minutes'));
    // fay, gus and hal follow back: friends. ivy, joe and kit are only followed.
    others.slice(0, 3).forEach(o => ins.run(o.user.id, me.user.id, '-1 minutes'));

    const page1 = await call('/api/users/hub/following?limit=4', { token: t });
    assert.equal(page1.total, 6);
    assert.equal(page1.people.length, 4);
    assert.equal(page1.more, true);
    const page2 = await call('/api/users/hub/following?limit=4&offset=4', { token: t });
    assert.equal(page2.people.length, 2);
    assert.equal(page2.more, false);
    assert.equal(new Set([...page1.people, ...page2.people].map(p => p.username)).size, 6);

    const notFriends = await call('/api/users/hub/following?except=friends', { token: t });
    assert.deepEqual(notFriends.people.map(p => p.username).sort(), ['ivy', 'joe', 'kit']);
    assert.equal(notFriends.total, 3);
    assert.equal((await call('/api/users/hub/friends', { token: t })).total, 3);
    assert.equal((await call('/api/users/hub/followers?except=friends', { token: t })).total, 0);

    const filtered = await call('/api/users/hub/following?q=' + encodeURIComponent('@IV'), { token: t });
    assert.deepEqual(filtered.people.map(p => p.username), ['ivy']);
    assert.equal(filtered.total, 1);
    // LIKE wildcards in the filter are literal
    assert.equal((await call('/api/users/hub/following?q=%25', { token: t })).total, 0);
  `;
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
});
