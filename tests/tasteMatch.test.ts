import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MIN_SHARED, closeness, tasteKeys, tasteMatch, type TasteItem } from '../src/services/tasteScore.ts';

const track = (name: string, rating: number | null, extra: Partial<TasteItem> = {}): TasteItem => ({
  kind: 'track',
  id: `t-${name}`,
  name,
  artist: 'Band',
  album: 'LP',
  cover: '',
  rating,
  isPick: false,
  ...extra,
});
const artist = (name: string, rating: number): TasteItem => ({ kind: 'artist', id: `r-${name}`, name, artist: name, album: '', cover: '', rating, isPick: false });
const many = (n: number, rating: (i: number) => number) => Array.from({ length: n }, (_, i) => track(`Song ${i}`, rating(i)));

test('closeness and keys', () => {
  assert.equal(closeness(80, 80), 1);
  assert.equal(closeness(80, 55), 0.5);
  assert.equal(closeness(0, 100), 0);
  assert.deepEqual(tasteKeys({ kind: 'track', name: 'Song (Remastered 2011)', artist: 'The Band feat. X', isrc: 'gbabc', mbid: '—' }), ['isrc:GBABC', 't:song|band']);
  assert.deepEqual(tasteKeys({ kind: 'artist', name: 'The Band', artist: '' }), ['r:band']);
});

test('no score under the minimum shared, a score from it', () => {
  const few = tasteMatch(many(MIN_SHARED - 1, () => 80), many(MIN_SHARED - 1, () => 80));
  assert.equal(few.score, null);
  assert.equal(few.shared, MIN_SHARED - 1);
  const same = tasteMatch(many(12, i => 40 + i * 5), many(12, i => 40 + i * 5));
  assert.equal(same.score, 100);
  assert.equal(same.shared, 12);
  const opposite = tasteMatch(many(12, () => 100), many(12, () => 20));
  assert.equal(opposite.score, 0);
  assert.equal(opposite.disagreements.length, 10);
  const near = tasteMatch(many(12, () => 70), many(12, () => 60));
  assert.equal(near.score, 80);
});

test('matches by ISRC across names, and by loose name and artist', () => {
  const mine = [track('Original Title', 90, { isrc: 'US1' }), track('Other (Deluxe Edition)', 70)];
  const theirs = [track('Renamed', 90, { isrc: 'us1' }), track('Other', 70, { artist: 'band' })];
  const r = tasteMatch(mine, theirs);
  assert.equal(r.shared, 2);
});

test('Standouts and artists you both love weigh more', () => {
  // Ten tracks 40 apart (closeness 0.2) plus one item in full agreement
  const base = (r: number) => many(10, () => r);
  const plain = tasteMatch([...base(90), track('X', 80)], [...base(50), track('X', 80)]);
  const picks = tasteMatch([...base(90), track('X', 80, { isPick: true })], [...base(50), track('X', 80, { isPick: true })]);
  const artists = tasteMatch([...base(90), artist('Y', 85)], [...base(50), artist('Y', 85)]);
  assert.ok(picks.score! > plain.score!);
  assert.ok(artists.score! > plain.score!);
  assert.equal(picks.favourites[0]?.name, 'X');
});

test('lists: shared favourites, loves on one side only', () => {
  const mine = [...many(10, () => 85), track('Only mine', 95), track('Meh', 40)];
  const theirs = [...many(10, () => 85), track('Only theirs', null, { isPick: true })];
  const r = tasteMatch(mine, theirs);
  assert.equal(r.favourites.length, 10);
  assert.deepEqual(r.youLove.map(x => x.name), ['Only mine']);
  assert.deepEqual(r.theyLove.map(x => x.name), ['Only theirs']);
  assert.equal(r.theyLove[0]?.theirPick, true);
  assert.equal(r.theyLove[0]?.yours, null);
});

const PRELUDE = `
  import assert from 'node:assert/strict';
  import { db, initDb, createNode, createTrack, updateNode } from './server/db.ts';
  import { runMigrations } from './server/migrations/runner.ts';
  import { handleAuthAndMediaRoute } from './server/authRoutes.ts';
  import { resolveRequestUser, needsAccount } from './server/authContext.ts';
  import { sqliteSessionStore } from './server/stores/sqliteStores.ts';
  import { clearTasteCache } from './server/tasteMatch.ts';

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
  const rate = (userId, ratings) => {
    const crate = createNode({ parent_id: null, type: 'Folder', name: 'Crate' }, userId);
    ratings.forEach((r, i) => createTrack({ node_id: crate.id, t: 'Song ' + i, a: 'Band', al: 'LP', rating: r }, userId));
  };
`;

test('taste routes: privacy, blocks, follows and the people list', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fmsort-taste-'));
  const script = `${PRELUDE}
    const ann = await register('Ann', { username: 'ann' });
    const bo = await register('Bo', { username: 'bob' });
    const cy = await register('Cy', { username: 'cyd' });
    const di = await register('Di', { username: 'dio' });
    rate(ann.user.id, Array(15).fill(80));
    rate(bo.user.id, Array(15).fill(80));
    rate(cy.user.id, Array(15).fill(40));
    rate(di.user.id, Array(5).fill(80));

    // Signed out: no taste
    assert.equal((await call('/api/social/taste/bob')).status, 401);
    assert.equal((await call('/api/social/taste-people')).status, 401);

    const t = ann.token;
    const withBo = await call('/api/social/taste/bob', { token: t });
    assert.equal(withBo.available, true);
    assert.equal(withBo.score, 100);
    assert.equal(withBo.shared, 15);
    assert.equal((await call('/api/social/taste/dio', { token: t })).score, null);
    assert.equal((await call('/api/social/taste/ann', { token: t })).reason, 'self');
    assert.equal((await call('/api/social/taste/nobody', { token: t })).status, 404);

    // People with your taste: best first, not enough in common left out
    let people = (await call('/api/social/taste-people', { token: t })).people;
    assert.deepEqual(people.map(p => p.username), ['bob', 'cyd']);
    assert.equal(people[0].score, 100);

    // Ratings hidden: no score, and gone from the list straight away
    await call('/api/social/privacy', { method: 'PUT', token: bo.token, body: { ratings: 'self' } });
    clearTasteCache();
    assert.deepEqual(await call('/api/social/taste/bob', { token: t }).then(r => [r.available, r.reason, r.score]), [false, 'private', undefined]);
    people = (await call('/api/social/taste-people', { token: t })).people;
    assert.deepEqual(people.map(p => p.username), ['cyd']);
    // Friends-only ratings: visible once they are friends
    await call('/api/social/privacy', { method: 'PUT', token: bo.token, body: { ratings: 'friends' } });
    assert.equal((await call('/api/social/taste/bob', { token: t })).available, false);
    await call('/api/users/ann/follow', { method: 'PUT', token: bo.token });
    await call('/api/users/bob/follow', { method: 'PUT', token: t });
    assert.equal((await call('/api/social/taste/bob', { token: t })).score, 100);
    // Followed people are not suggested
    people = (await call('/api/social/taste-people', { token: t })).people;
    assert.ok(!people.some(p => p.username === 'bob'));

    // Blocks hide both ways
    await call('/api/users/ann/block', { method: 'PUT', token: cy.token });
    assert.equal((await call('/api/social/taste/cyd', { token: t })).available, false);
    people = (await call('/api/social/taste-people', { token: t })).people;
    assert.deepEqual(people, []);
    // A hidden profile hides ratings too
    await call('/api/users/ann/block', { method: 'DELETE', token: cy.token });
    await call('/api/social/privacy', { method: 'PUT', token: cy.token, body: { profile: 'self' } });
    clearTasteCache();
    assert.equal((await call('/api/social/taste/cyd', { token: t })).available, false);

    // The stored rows are refreshed from scratch
    const { refreshTasteScores } = await import('./server/tasteMatch.ts');
    await call('/api/social/privacy', { method: 'PUT', token: cy.token, body: { profile: 'public' } });
    assert.equal(refreshTasteScores(ann.user.id), 1);
    assert.equal(db.query('SELECT COUNT(*) AS c FROM taste_scores WHERE viewer_id = ?').get(ann.user.id).c, 1);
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

const runScript = (name: string, body: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `fmsort-${name}-`));
  try {
    const res = Bun.spawnSync(['bun', '-e', `${PRELUDE}\n${body}`], {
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

test('folders kept off a profile never count toward taste match', () => {
  runScript('taste-hidden', `
    const ann = await register('Ann', { username: 'ann' });
    const bo = await register('Bo', { username: 'bob' });
    rate(ann.user.id, Array(15).fill(80));
    // Bob: 12 matching ratings out in the open, 15 opposite ones inside a sub-folder of a hidden folder
    const open = createNode({ parent_id: null, type: 'Folder', name: 'Open' }, bo.user.id);
    for (let i = 0; i < 12; i++) createTrack({ node_id: open.id, t: 'Song ' + i, a: 'Band', al: 'LP', rating: 80 }, bo.user.id);
    const secret = createNode({ parent_id: null, type: 'Folder', name: 'Secret' }, bo.user.id);
    const inner = createNode({ parent_id: secret.id, type: 'Playlist', name: 'Inner' }, bo.user.id);
    for (let i = 12; i < 15; i++) createTrack({ node_id: inner.id, t: 'Song ' + i, a: 'Band', al: 'LP', rating: 0 }, bo.user.id);
    const t = ann.token;
    let r = await call('/api/social/taste/bob', { token: t });
    assert.equal(r.shared, 15);
    assert.ok(r.score < 100);
    assert.equal((await call('/api/social/taste-people', { token: t })).people[0].username, 'bob');
    // Hiding the folder: the pair and the stored list are worked out again without it
    const saved = await call('/api/social/profile-layout', { method: 'PUT', token: bo.token, body: { layout: { hiddenNodeIds: [secret.id] } } });
    assert.deepEqual(saved.layout.hiddenNodeIds, [secret.id]);
    r = await call('/api/social/taste/bob', { token: t });
    assert.equal(r.shared, 12);
    assert.equal(r.score, 100);
    assert.equal(db.query('SELECT COUNT(*) AS c FROM taste_scores WHERE other_id = ?').get(bo.user.id).c, 0);
    const people = (await call('/api/social/taste-people', { token: t })).people;
    assert.equal(people[0].score, 100);
    // Your own hidden folders are left out too
    const mine = createNode({ parent_id: null, type: 'Folder', name: 'Mine' }, ann.user.id);
    for (let i = 0; i < 12; i++) createTrack({ node_id: mine.id, t: 'Other ' + i, a: 'Band', al: 'LP', rating: 80 }, ann.user.id);
    await call('/api/social/profile-layout', { method: 'PUT', token: ann.token, body: { layout: { hiddenNodeIds: [mine.id] } } });
    assert.equal((await call('/api/social/taste/bob', { token: t })).shared, 12);
  `);
});

test('artist pages count what people you follow rated by the artist', () => {
  runScript('artist-works', `
    const ann = await register('Ann', { username: 'ann' });
    const bo = await register('Bo', { username: 'bob' });
    const cy = await register('Cy', { username: 'cyd' });
    await call('/api/users/bob/follow', { method: 'PUT', token: ann.token });
    await call('/api/users/cyd/follow', { method: 'PUT', token: ann.token });
    // Bob rated two albums and a track by Radiohead, not the artist itself
    const artist = createNode({ parent_id: null, type: 'Artist', name: 'Radiohead' }, bo.user.id);
    const a1 = createNode({ parent_id: artist.id, type: 'Album', name: 'OK Computer' }, bo.user.id);
    const a2 = createNode({ parent_id: artist.id, type: 'Album', name: 'Kid A' }, bo.user.id);
    updateNode(a1.id, { rating: 90 }, bo.user.id);
    updateNode(a2.id, { rating: 70 }, bo.user.id);
    createTrack({ node_id: a1.id, t: 'Airbag', a: 'Radiohead', al: 'OK Computer', rating: 100, is_pick: true }, bo.user.id);
    createTrack({ node_id: a1.id, t: 'Other band song', a: 'Someone Else', al: 'Mix', rating: 10 }, bo.user.id);
    // Cy rated the artist itself
    const cyArtist = createNode({ parent_id: null, type: 'Artist', name: 'Radiohead' }, cy.user.id);
    updateNode(cyArtist.id, { rating: 60 }, cy.user.id);
    const q = '/api/social/friend-ratings?kind=artist&name=Radiohead';
    let r = await call(q, { token: ann.token });
    assert.equal(r.count, 2);
    const bob = r.people.find(p => p.username === 'bob');
    assert.equal(bob.rating, 80);
    assert.equal(bob.fromTracks, true);
    assert.equal(bob.works.albums, 2);
    assert.equal(bob.works.tracks, 1);
    assert.equal(bob.works.standouts, 1);
    assert.equal(bob.works.avg, 80);
    assert.deepEqual(bob.works.items.map(i => i.name), ['Airbag', 'OK Computer', 'Kid A']);
    const cyd = r.people.find(p => p.username === 'cyd');
    assert.equal(cyd.rating, 60);
    assert.equal(cyd.fromTracks, false);
    // Hidden ratings and blocks still apply
    await call('/api/social/privacy', { method: 'PUT', token: bo.token, body: { ratings: 'self' } });
    r = await call(q, { token: ann.token });
    assert.deepEqual(r.people.map(p => p.username), ['cyd']);
    await call('/api/users/ann/block', { method: 'PUT', token: cy.token });
    r = await call(q, { token: ann.token });
    assert.equal(r.count, 0);
  `);
});
