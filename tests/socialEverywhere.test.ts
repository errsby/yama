import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gapOnScale, inboxAllows, isReactionKey, normalizeInboxAudience, pickGaps } from '../src/services/socialEverywhere.ts';

test('gaps: only wide ones, widest first, on your scale', () => {
  const rows = [
    { who: 'a', theirs: 90, yours: 30 },
    { who: 'b', theirs: 60, yours: 50 },
    { who: 'c', theirs: 20, yours: 50 },
  ];
  assert.deepEqual(pickGaps(rows).map(r => r.who), ['a', 'c']);
  assert.equal(pickGaps(rows)[0]?.diff, 60);
  assert.equal(gapOnScale(60, '5stars'), '3★');
  assert.equal(gapOnScale(30, '5stars'), '1.5★');
  assert.equal(gapOnScale(35, '10pt'), '3.5');
  assert.equal(gapOnScale(-40, '100pt'), '40');
});

test('who can send you music', () => {
  const both = { recipientFollowsSender: true, senderFollowsRecipient: true };
  const theyFollow = { recipientFollowsSender: true, senderFollowsRecipient: false };
  const none = { recipientFollowsSender: false, senderFollowsRecipient: true };
  assert.equal(inboxAllows('friends', both), true);
  assert.equal(inboxAllows('friends', theyFollow), false);
  assert.equal(inboxAllows('following', theyFollow), true);
  assert.equal(inboxAllows('following', none), false);
  assert.equal(inboxAllows('nobody', both), false);
  assert.equal(normalizeInboxAudience('weird'), 'friends');
  assert.equal(isReactionKey('banger'), true);
  assert.equal(isReactionKey('lol'), false);
});

const PRELUDE = `
  import assert from 'node:assert/strict';
  import { db, initDb, createNode, createTrack, updateNode } from './server/db.ts';
  import { runMigrations } from './server/migrations/runner.ts';
  import { handleAuthAndMediaRoute } from './server/authRoutes.ts';
  import { resolveRequestUser, needsAccount } from './server/authContext.ts';
  import { sqliteSessionStore } from './server/stores/sqliteStores.ts';
  import { recordActivity } from './server/activity.ts';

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
  const follow = (who, token) => call('/api/users/' + who + '/follow', { method: 'PUT', token });
  const page = (token, scope) => call('/api/social/page', { method: 'POST', token, body: scope });
`;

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

test('page facts: Standouts, gaps, who to ask, recent; privacy and blocks', () => {
  runScript('social-page', `
    const ann = await register('Ann', { username: 'ann' });
    const bo = await register('Bo', { username: 'bob' });
    const cy = await register('Cy', { username: 'cyd' });
    await follow('bob', ann.token);
    await follow('cyd', ann.token);

    // Bob: loves OK Computer, Airbag is a Standout
    const bArtist = createNode({ parent_id: null, type: 'Artist', name: 'Radiohead' }, bo.user.id);
    const bAlbum = createNode({ parent_id: bArtist.id, type: 'Album', name: 'OK Computer' }, bo.user.id);
    updateNode(bAlbum.id, { rating: 90 }, bo.user.id);
    createTrack({ node_id: bAlbum.id, t: 'Airbag', a: 'Radiohead', al: 'OK Computer', isrc: 'GBAYE9700001', rating: 100, is_pick: true }, bo.user.id);
    createTrack({ node_id: bAlbum.id, t: 'Lucky', a: 'Radiohead', al: 'OK Computer', rating: 70 }, bo.user.id);
    recordActivity(bo.user.id, 'rated', 'album', bAlbum.id, { name: 'OK Computer', artist: 'Radiohead', cover: '', rating: 90 });
    // Cy: rated Kid A highly, and Airbag too (by name)
    const cAlbum = createNode({ parent_id: null, type: 'Album', name: 'Kid A' }, cy.user.id);
    updateNode(cAlbum.id, { rating: 85 }, cy.user.id);
    createTrack({ node_id: cAlbum.id, t: 'Idioteque', a: 'Radiohead', al: 'Kid A', rating: 85 }, cy.user.id);
    const cOk = createNode({ parent_id: null, type: 'Album', name: 'OK Computer (Remastered)' }, cy.user.id);
    createTrack({ node_id: cOk.id, t: 'Airbag', a: 'Radiohead', al: 'OK Computer', is_pick: true }, cy.user.id);

    // Ann's own copy of OK Computer, rated low: a wide gap with Bob
    const mine = createNode({ parent_id: null, type: 'Album', name: 'OK Computer' }, ann.user.id);
    updateNode(mine.id, { rating: 30 }, ann.user.id);
    const album = {
      kind: 'album', name: 'OK Computer', artist: 'Radiohead',
      tracks: [{ k: '1', t: 'Airbag', a: 'Radiohead', isrc: 'GBAYE9700001' }, { k: '2', t: 'Lucky', a: 'Radiohead' }],
    };
    let r = await page(ann.token, album);
    assert.equal(r.yours, 30);
    assert.equal(r.ratings.count >= 1, true);
    assert.equal(r.standouts['1'].count, 2);
    assert.equal(r.standouts['2'], undefined);
    assert.deepEqual(r.gaps.map(g => g.person.username), ['bob']);
    assert.equal(r.gaps[0].diff, 60);
    assert.equal(r.recent[0].person.username, 'bob');
    assert.equal(r.recent.some(f => f.kind === 'added'), true);
    // You rated it: no "who to ask"
    assert.deepEqual(r.ask, []);

    // Artist page, nothing rated by Ann: who to ask
    r = await page(ann.token, { kind: 'artist', name: 'Radiohead', tracks: [] });
    assert.equal(r.yours, null);
    const cyd = r.ask.find(a => a.person.username === 'cyd');
    assert.match(cyd.line, /rated one of their albums/);

    // Signed out: refused by the route
    assert.equal((await page(undefined, album)).status, 401);

    // Bob hides ratings: his Standout, gap and rating go; his activity line follows the ratings setting too
    await call('/api/social/privacy', { method: 'PUT', token: bo.token, body: { ratings: 'self' } });
    r = await page(ann.token, album);
    assert.equal(r.standouts['1'].count, 1);
    assert.deepEqual(r.gaps, []);
    assert.equal(r.recent.some(f => f.kind === 'rated'), false);
    await call('/api/social/privacy', { method: 'PUT', token: bo.token, body: { ratings: 'public' } });

    // Cy blocks Ann: everything of Cy's is gone
    await call('/api/users/ann/block', { method: 'PUT', token: cy.token });
    r = await page(ann.token, album);
    assert.equal(r.standouts['1'].count, 1);
    assert.equal(JSON.stringify(r).includes('cyd'), false);
  `);
});

test('reactions: one per person, privacy, blocks, notifications, feed', () => {
  runScript('social-react', `
    const ann = await register('Ann', { username: 'ann' });
    const bo = await register('Bo', { username: 'bob' });
    await follow('bob', ann.token);
    const album = createNode({ parent_id: null, type: 'Album', name: 'Kid A' }, bo.user.id);
    updateNode(album.id, { rating: 90 }, bo.user.id);
    recordActivity(bo.user.id, 'rated', 'album', album.id, { name: 'Kid A', artist: 'Radiohead', rating: 90 });
    const react = (token, reaction) =>
      call('/api/social/reactions', { method: 'PUT', token, body: { owner: 'bob', subjectType: 'album', subjectId: album.id, reaction } });

    let r = await react(ann.token, 'banger');
    assert.deepEqual(r.reactions, { counts: { banger: 1 }, total: 1, mine: 'banger' });
    r = await react(ann.token, 'chills');
    assert.deepEqual(r.reactions.counts, { chills: 1 });
    assert.equal((await react(ann.token, 'lol')).status, 400);
    // Can't react to your own rating, or to nothing
    assert.equal((await call('/api/social/reactions', { method: 'PUT', token: bo.token, body: { owner: 'bob', subjectType: 'album', subjectId: album.id, reaction: 'love' } })).status, 404);

    // Bob is told, once (a changed reaction replaces the notification)
    let notes = await call('/api/social/notifications', { token: bo.token });
    assert.equal(notes.notifications.filter(n => n.kind === 'reaction').length, 1);
    assert.equal(notes.notifications.find(n => n.kind === 'reaction').data.reaction, 'chills');

    // Shown on the page and in the feed
    const p = await page(ann.token, { kind: 'album', name: 'Kid A', artist: '' });
    assert.equal(p.ratings.people[0].reactions.mine, 'chills');
    const feed = await call('/api/social/activity', { token: ann.token });
    assert.equal(feed.items.find(i => i.kind === 'rated').reactions.total, 1);

    // Taking it back removes the unread notification
    r = await react(ann.token, null);
    assert.equal(r.reactions.total, 0);
    notes = await call('/api/social/notifications', { token: bo.token });
    assert.equal(notes.notifications.filter(n => n.kind === 'reaction').length, 0);

    // Hidden ratings can't be reacted to
    await call('/api/social/privacy', { method: 'PUT', token: bo.token, body: { ratings: 'self' } });
    assert.equal((await react(ann.token, 'love')).status, 404);
  `);
});

test('sending music: who can send, the Inbox, done, blocks', () => {
  runScript('social-send', `
    const ann = await register('Ann', { username: 'ann' });
    const bo = await register('Bo', { username: 'bob' });
    const cy = await register('Cy', { username: 'cyd' });
    const subject = { type: 'track', name: 'Airbag', artist: 'Radiohead', album: 'OK Computer', cover: 'javascript:alert(1)' };
    const send = (token, to, note = '') => call('/api/social/send', { method: 'POST', token, body: { to, subject, note } });

    // Not friends yet: refused
    assert.equal((await send(ann.token, ['bob'])).status, 400);
    await follow('bob', ann.token);
    await follow('ann', bo.token);
    assert.deepEqual((await call('/api/social/send-targets', { token: ann.token })).people.map(p => p.username), ['bob']);
    const sent = await send(ann.token, ['bob', 'cyd'], 'You need this '.repeat(20));
    assert.deepEqual(sent.sent, ['bob']);
    assert.deepEqual(sent.refused, ['cyd']);

    let box = await call('/api/social/inbox', { token: bo.token });
    assert.equal(box.open, 1);
    assert.equal(box.items[0].from.username, 'ann');
    assert.equal(box.items[0].subject.cover, '');
    assert.equal(box.items[0].note.length <= 140, true);
    const notes = await call('/api/social/notifications', { token: bo.token });
    assert.equal(notes.notifications[0].kind, 'send');

    // Done: out of the open list, in "all"
    await call('/api/social/inbox/' + box.items[0].id, { method: 'PATCH', token: bo.token, body: { done: true } });
    box = await call('/api/social/inbox', { token: bo.token });
    assert.equal(box.open, 0);
    assert.equal((await call('/api/social/inbox?show=all', { token: bo.token })).items.length, 1);
    // Someone else can't mark it
    assert.equal((await call('/api/social/inbox/' + box.items[0]?.id, { method: 'PATCH', token: cy.token, body: {} })).status, 404);

    // "People I follow": Cy can send to Ann once Ann follows Cy
    await call('/api/social/inbox-settings', { method: 'PUT', token: ann.token, body: { audience: 'following' } });
    await follow('cyd', ann.token);
    assert.deepEqual((await send(cy.token, ['ann'])).sent, ['ann']);
    // No one
    await call('/api/social/inbox-settings', { method: 'PUT', token: bo.token, body: { audience: 'nobody' } });
    assert.equal((await send(ann.token, ['bob'])).status, 400);
    // Blocks hide what was already sent
    await call('/api/users/cyd/block', { method: 'PUT', token: ann.token });
    assert.equal((await call('/api/social/inbox', { token: ann.token })).items.length, 0);
  `);
});

test('offline accounts take no part in anything social', () => {
  runScript('social-offline', `
    const ann = await register('Ann', { username: 'ann' });
    const bo = await register('Bo', { username: 'bob' });
    await follow('bob', ann.token);
    await follow('ann', bo.token);
    const album = createNode({ parent_id: null, type: 'Album', name: 'Kid A' }, bo.user.id);
    updateNode(album.id, { rating: 90 }, bo.user.id);
    recordActivity(bo.user.id, 'rated', 'album', album.id, { name: 'Kid A', artist: 'Radiohead', rating: 90 });
    const scope = { kind: 'album', name: 'Kid A', artist: '' };
    assert.equal((await page(ann.token, scope)).ratings.count, 1);

    // Bob goes offline: gone for everyone else, everywhere
    assert.equal((await call('/api/social/offline', { method: 'PUT', token: bo.token, body: { offline: true } })).offline, true);
    assert.equal((await call('/api/social/privacy', { token: bo.token })).offline, true);
    assert.equal((await call('/api/users/bob', { token: ann.token })).status, 404);
    assert.equal((await call('/api/users/search?q=bob', { token: ann.token })).people.length, 0);
    assert.equal((await page(ann.token, scope)).ratings.count, 0);
    assert.equal((await call('/api/social/activity', { token: ann.token })).items.some(i => i.actor.username === 'bob'), false);
    assert.equal((await call('/api/users/bob/follow', { method: 'PUT', token: ann.token })).status, 404);
    const send = await call('/api/social/send', { method: 'POST', token: ann.token, body: { to: ['bob'], subject: { type: 'album', name: 'Kid A' } } });
    assert.equal(send.status, 400);
    assert.equal((await call('/api/social/reactions', { method: 'PUT', token: ann.token, body: { owner: 'bob', subjectType: 'album', subjectId: album.id, reaction: 'love' } })).status, 404);
    // ...and Bob sees nothing social, and can't act
    assert.equal((await call('/api/social/activity', { token: bo.token })).items.length, 0);
    assert.equal((await page(bo.token, scope)).ratings, null);
    assert.equal((await call('/api/users/ann/follow', { method: 'PUT', token: bo.token })).status, 403);
    // Still his own profile
    assert.equal((await call('/api/users/bob', { token: bo.token })).profile.username, 'bob');

    // Back online: follows were kept
    await call('/api/social/offline', { method: 'PUT', token: bo.token, body: { offline: false } });
    assert.equal((await page(ann.token, scope)).ratings.count, 1);
  `);
});
