import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EMPTY_LAYOUT, moveItem, normalizeLayout, sameLayout, withoutHidden } from '../src/services/profileLayout.ts';

test('layouts are cleaned: unknown sections, duplicates and oversized lists are dropped', () => {
  const l = normalizeLayout({
    hiddenSections: ['about', 'nope', 'about', 'rated'],
    topArtists: ['Bjork', 'björk ', 'BJORK', 'Can', 'Faust', 'Neu!', 'Cluster', 'Harmonia', 7],
    topRated: [{ kind: 'track', id: '1' }, { kind: 'track', id: '1' }, { kind: 'bad', id: '2' }, { kind: 'node', id: 'n1' }],
    featuredCrates: Array.from({ length: 30 }, (_, i) => `c${i}`),
    hiddenNodeIds: ['a', '', 'b'],
  });
  assert.deepEqual(l.hiddenSections, ['about', 'rated']);
  assert.equal(l.topArtists.length, 5);
  assert.equal(l.topArtists[0], 'Bjork');
  assert.deepEqual(l.topRated, [{ kind: 'track', id: '1' }, { kind: 'node', id: 'n1' }]);
  assert.equal(l.featuredCrates.length, 10);
  assert.deepEqual(l.hiddenNodeIds, ['a', 'b']);
  assert.deepEqual(normalizeLayout(null), EMPTY_LAYOUT);
  assert.deepEqual(normalizeLayout('junk'), EMPTY_LAYOUT);
  assert.ok(sameLayout(normalizeLayout({ topArtists: ['A'] }), { ...EMPTY_LAYOUT, topArtists: ['A'] }));
});

test('hidden folders take everything inside them along', () => {
  const tree = [
    { id: 'f1', children: [{ id: 'f1a', children: [{ id: 'deep' }] }, { id: 'f1b' }] },
    { id: 'f2', children: [] },
  ];
  assert.equal(withoutHidden(tree, []), tree);
  const out = withoutHidden(tree, ['f1a', 'f2']);
  assert.deepEqual(out, [{ id: 'f1', children: [{ id: 'f1b' }] }]);
  assert.deepEqual(moveItem(['a', 'b', 'c'], 2, -1), ['a', 'c', 'b']);
  assert.deepEqual(moveItem(['a', 'b'], 0, -1), ['a', 'b']);
});

const PRELUDE = `
  import assert from 'node:assert/strict';
  import { db, initDb, createNode, createTrack } from './server/db.ts';
  import { runMigrations } from './server/migrations/runner.ts';
  import { handleAuthAndMediaRoute } from './server/authRoutes.ts';
  import { resolveRequestUser, needsAccount } from './server/authContext.ts';
  import { sqliteSessionStore } from './server/stores/sqliteStores.ts';
  import { fillTreeArt, requestArt, scanForMissingArt, setArtFinderForTests, settleArtJobsForTests } from './server/artHeal.ts';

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

const run = (name: string, body: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `fmsort-${name}-`));
  try {
    const res = Bun.spawnSync(['bun', '-e', `${PRELUDE}${body}`], {
      cwd: process.cwd(),
      env: { ...process.env, FMSORT_DB_PATH: path.join(dir, 'fmsort.db') },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    assert.equal(res.exitCode, 0, res.stderr.toString());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

test('profile layout: saved by the owner, hidden folders kept from everyone else', () => {
  run(
    'layout',
    `
    const ann = await register('Ann', { username: 'ann' });
    const bo = await register('Bo', { username: 'bob' });
    const shown = createNode({ parent_id: null, type: 'Folder', name: 'Shown' }, ann.user.id);
    const secret = createNode({ parent_id: null, type: 'Folder', name: 'Secret' }, ann.user.id);
    const inner = createNode({ parent_id: shown.id, type: 'Folder', name: 'Inner secret' }, ann.user.id);
    createTrack({ node_id: secret.id, t: 'Hidden song', a: 'X', al: 'Y' }, ann.user.id);

    // Signed out: nothing is saved
    assert.equal((await call('/api/social/profile-layout', { method: 'PUT', body: { layout: {} } })).status, 401);

    const saved = await call('/api/social/profile-layout', {
      method: 'PUT',
      token: ann.token,
      body: { layout: { hiddenNodeIds: [secret.id, inner.id], topArtists: ['Can'], hiddenSections: ['recent', 'bogus'] } },
    });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.layout.hiddenSections, ['recent']);

    // Someone else: the folders are gone, and which ones were hidden is not sent
    const seen = await call('/api/users/ann/library', { token: bo.token });
    const names = JSON.stringify(seen.tree);
    assert.ok(names.includes('Shown'));
    assert.ok(!names.includes('Secret') && !names.includes('Hidden song') && !names.includes('Inner secret'));
    const theirView = (await call('/api/users/ann', { token: bo.token })).profile;
    assert.deepEqual(theirView.layout.hiddenNodeIds, []);
    assert.deepEqual(theirView.layout.topArtists, ['Can']);
    // Signed out sees the same as anyone else
    assert.ok(!JSON.stringify((await call('/api/users/ann/library')).tree).includes('Secret'));

    // The owner still sees everything, and gets the list to edit
    const own = await call('/api/users/ann/library', { token: ann.token });
    assert.ok(JSON.stringify(own.tree).includes('Secret'));
    assert.equal((await call('/api/users/ann', { token: ann.token })).profile.layout.hiddenNodeIds.length, 2);
  `
  );
});

test('missing artwork: background jobs find it, the database keeps the URL, responses fill empty covers', () => {
  run(
    'art',
    `
    const ann = await register('Ann', { username: 'ann' });
    const PIC = 'https://cdn-images.dzcdn.net/images/artist/abc/1000x1000.jpg';
    const asked = [];
    setArtFinderForTests(async req => {
      asked.push(req.kind + ':' + req.artist + ':' + (req.album || ''));
      return req.artist === 'Nobody Knows' ? null : { url: PIC, source: 'deezer' };
    });
    const items = [{ kind: 'artist', artist: 'Can' }, { kind: 'artist', artist: 'Nobody Knows' }, { kind: 'album', artist: 'Can' }];

    // A view starts the jobs (no account needed): null while they run
    assert.deepEqual(requestArt(items).results, [null, null, '']);
    await settleArtJobsForTests();
    assert.deepEqual(requestArt(items).results, [PIC, '', '']);
    assert.equal(asked.length, 2);
    // Found artwork is kept in art_assets; the verdicts live in smart healing's job queue
    const rows = db.query("SELECT key, status, url FROM art_assets ORDER BY key").all();
    assert.deepEqual(rows.map(r => r.status), ['found']);
    assert.equal(rows[0].url, PIC);
    const jobs = db.query("SELECT key, status FROM heal_jobs WHERE kind = 'art' ORDER BY key").all();
    assert.deepEqual(jobs.map(j => j.key + '=' + j.status), ['art:artist:can=fixed', 'art:artist:nobody knows=none']);
    // Every change is in the heal log, with where it came from
    const logged = db.query("SELECT op, target_id, source, trigger FROM heal_log").all();
    assert.deepEqual(logged, [{ op: 'art', target_id: 'artist:can', source: 'deezer', trigger: 'render' }]);

    // A picture reported broken is looked up again
    assert.deepEqual(requestArt([{ kind: 'artist', artist: 'CAN', broken: PIC }]).results, [null]);
    await settleArtJobsForTests();
    assert.equal(asked.length, 3);

    // The scan queues what the library is missing, once
    const crate = createNode({ parent_id: null, type: 'Folder', name: 'Crate' }, ann.user.id);
    const lp = createNode({ parent_id: crate.id, type: 'Album', name: 'Tago Mago' }, ann.user.id);
    createTrack({ node_id: lp.id, t: 'Mushroom', a: 'Can', al: 'Tago Mago' }, ann.user.id);
    createTrack({ node_id: crate.id, t: 'Hallogallo', a: 'Neu!', al: 'Neu!' }, ann.user.id);
    const queued = scanForMissingArt(db, 50);
    assert.ok(queued >= 2, 'queued ' + queued);
    assert.equal(scanForMissingArt(db, 50), 0);
    await settleArtJobsForTests();

    // Responses fill empty covers: albums from the art, tracks from their album; the rows stay empty
    const tree = (await call('/api/users/ann/library')).tree;
    const album = tree[0].children.find(n => n.name === 'Tago Mago');
    assert.equal(album.cover_url, PIC);
    assert.equal(album.tracks[0].cover_url, PIC);
    assert.equal(db.query('SELECT cover_url FROM nodes WHERE id = ?').get(lp.id).cover_url || '', '');
    setArtFinderForTests(null);
  `
  );
});
